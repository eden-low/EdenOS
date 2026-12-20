import type { OcrLine } from './geometry'
import { paymentMoney, type PaymentMoney } from './paymentEvidence'

type RowRole = 'paid' | 'due' | 'total' | 'gross' | 'subtotal' | 'discount' | 'saving' | 'tax' | 'rounding' | 'change' | 'card' | 'cash' | 'wallet' | 'qr'
type PosOperation = 'sale' | 'void' | 'refund' | 'reversal' | 'declined'
type Layout = { kind: 'retail'; after: number } | { kind: 'pos'; after: number; operation: PosOperation }
type FooterRow = { role: RowRole; evidence: string; tail: string; score: number; line: OcrLine }
export type RetailAmount = { result: PaymentMoney; confidence: number; evidence: string; line: OcrLine }

const labels: ReadonlyArray<readonly [RowRole, RegExp]> = [
  ['paid', /^(?:amount paid|paid amount|total paid|jumlah dibayar|实付金额|實付金額|实际付款|實際付款)(?=$|[\s:：])/iu],
  ['due', /^(?:total payable|amount due|total due|net payable|应付金额|應付金額)(?=$|[\s:：])/iu],
  ['total', /^(?:grand total|total amount|net total|total after discount|jumlah keseluruhan|jumlah bayaran|jumlah bayar|合计|合計|总额|總額|total(?!\s+(?:sales|item|qty|savings?|discount|tax)))(?=$|[\s:：])/iu],
  ['subtotal', /^(?:sub\s*total|subjumlah)(?=$|[\s:：])/iu],
  ['gross', /^(?:total sales|jumlah jualan)(?=$|[\s:：])/iu],
  ['discount', /^(?:total item discount|total discount|discount|diskaun)(?=$|[\s:：])/iu],
  ['saving', /^(?:total savings?)(?=$|[\s:：])/iu],
  ['tax', /^(?:SST|GST|VAT|tax|cukai)(?:\s+(?:added|included))?(?=$|[\s:：])/iu],
  ['rounding', /^(?:rounding(?: adjustment)?|pembundaran)(?=$|[\s:：])/iu],
  ['change', /^(?:change|baki(?!\s+dompet)|找零)(?=$|[\s:：])/iu],
  ['card', /^(?:Mastercard|Master|Visa|Debit|Credit)(?:\s+card)?(?=$|[\s:：])/iu],
  ['cash', /^(?:cash(?: received| tendered)?|tunai|现金|現金)(?=$|[\s:：])/iu],
  ['wallet', /^(?:SPAYGLOBAL|TNG|EWALLET|E-WALLET)(?=$|[\s:：])/iu],
  ['qr', /^(?:payment\s*\(\s*duit\s*now\s*\)|duit\s*now\s+QR|QR payment)(?=$|[\s:：])/iu],
]

const moneyRows = new Set<RowRole>(['total', 'due', 'gross', 'subtotal', 'paid', 'card', 'cash', 'wallet', 'qr'])
const tenderRoles = ['card', 'cash', 'wallet', 'qr'] as const
const currencyToken = /^(?:RM|MYR|SGD|USD|EUR|GBP|THB|CNY|RMB|HKD|AUD|IDR)$/iu
const headerCurrency = /\b(?:amount|amt|currency|mata wang|jumlah)\s*[:(]\s*(RM|MYR|SGD|USD|EUR|GBP|THB|CNY|RMB|HKD|AUD|IDR)\s*\)?\b/iu
const bracketCurrency = /\(\s*(RM|MYR|SGD|USD|EUR|GBP|THB|CNY|RMB|HKD|AUD|IDR)\s*\)\s*$/iu
const decimals = /^[+\-−]?\s*(?:\d{1,3}(?:[.,]\d{3})+|\d{1,7})[.,]\s*\d{2}$/u
const barcodeRow = /^\d{7,14}\b/u
const itemArithmetic = /(?:^|\s)\d{1,3}\s*[x×]\s*\d{1,5}[.,]\d{2}/iu
const metadata = /^(?:host credit|host debit|batch|invoice|trace|response code|chip entry|pin verified|customer copy)(?=$|[\s:：])/iu

export function receiptLayout(lines: OcrLine[]): Layout | undefined {
  const operations = lines.flatMap(({text}) => {
    const word = /^(sale|void|refund|reversal|declined)\.?$/iu.exec(text)
    return word ? [word[1].toLowerCase() as PosOperation] : []
  })
  if (operations.length && lines.filter(line => metadata.test(line.text)).length >= 2) {
    return {kind: 'pos', after: 0, operation: operations.find(operation => operation !== 'sale') ?? 'sale'}
  }
  for (const [index, line] of lines.entries()) {
    if (!/\b(?:barcode|item|description|butiran|kod barang)\b/iu.test(line.text)) continue
    const heading = lines.slice(index, index + 3).map(row => row.text).join(' ')
    if (/\b(?:qty|quantity|kuantiti)\b/iu.test(heading) && (/\b(?:amount|amt|price|harga|jumlah)\b/iu.test(heading) || bracketCurrency.test(line.text))) {
      return {kind: 'retail', after: index + 1}
    }
  }
  const firstItem = lines.findIndex(line => itemArithmetic.test(line.text) && !/^(?:promo|discount|saving)\b/iu.test(line.text))
  if (firstItem >= 0 && lines.filter(line => itemArithmetic.test(line.text)).length >= 2) return {kind: 'retail', after: firstItem}
}

function linkedValue(label: OcrLine, value: OcrLine) {
  return label.regions.some(a => value.regions.some(b => {
    const delta = b.y - a.y
    return Math.abs(delta) <= .035 && b.x > a.x + .11 ||
      delta > 0 && delta <= .067 && Math.abs(a.x - b.x) <= .13
  }))
}

function footer(lines: OcrLine[], after: number): FooterRow[] {
  return lines.slice(after).flatMap((line, offset) => {
    for (const [role, pattern] of labels) {
      const prefix = pattern.exec(line.text)
      if (!prefix) continue
      const inline = line.text.slice(prefix[0].length).trim().replace(/^[:：]\s*/u, '')
      const next = lines[after + offset + 1]
      const connect = next && linkedValue(line, next) &&
        (paymentMoney(next.text) || decimals.test(next.text) || currencyToken.test(next.text))
      const useNext = Boolean(connect && (!inline || currencyToken.test(inline) && decimals.test(next.text) ||
        decimals.test(inline) && currencyToken.test(next.text)))
      return [{ role, tail: useNext ? [inline, next.text].filter(Boolean).join(' ') : inline,
        score: useNext ? Math.min(line.score, next.score) : line.score, line, evidence: prefix[0].toLowerCase() }]
    }
    return []
  })
}

function currencyFor(rows: FooterRow[], lines: OcrLine[], layout: Layout, threshold: number) {
  const currencies = new Set<string>()
  let independent = false
  for (const row of rows) {
    if (row.score < threshold || !moneyRows.has(row.role)) continue
    const parsed = paymentMoney(row.tail)
    if (parsed) { currencies.add(parsed.currency); independent = true }
  }
  for (const [index, line] of lines.entries()) {
    const known = line.score >= threshold ? headerCurrency.exec(line.text) : null
    const inTableHeader = layout.kind === 'retail' && index >= layout.after - 1 && index <= layout.after &&
      /\b(?:barcode|item|description|qty|kuantiti)\b/iu.test(line.text)
    const bracket = inTableHeader ? bracketCurrency.exec(line.text) : null
    const token = known?.[1] ?? bracket?.[1]
    const currency = token && paymentMoney(token + ' 0.00')
    if (currency) { currencies.add(currency.currency); independent ||= Boolean(known || line.score >= threshold) }
  }
  return { currencies, weakCurrency: currencies.size > 0 && !independent }
}

function amountOf(row: FooterRow, currency?: string) {
  return paymentMoney(row.tail) ?? (currency && decimals.test(row.tail) ? paymentMoney(currency + ' ' + row.tail) : null)
}

function signedMinor(value: PaymentMoney) {
  return value.sign === 'minus' ? -value.amount : value.amount
}

function itemTotals(lines: OcrLine[], currency: string, threshold: number) {
  const items = lines.filter(line => barcodeRow.test(line.text) || itemArithmetic.test(line.text))
  const declaredCount = lines.map(line => /^total items?\s*[:：]?\s*(\d{1,3})$/iu.exec(line.text)).find(Boolean)
  const completeRows = declaredCount ? +declaredCount[1] === items.length :
    items.length >= 3 && items.every(line => !barcodeRow.test(line.text))
  if (!completeRows || items.length < 2) return
  const totals = items.map(line => {
    const printed = /(?:^|\s)(\d{1,7}[.,]\d{2})$/u.exec(line.text)?.[1]
    if (!printed) return
    const lastWord = line.regions.at(-1)?.words?.at(-1)
    const score = lastWord?.text.trim() === printed ? lastWord.score : line.score
    if (score < threshold) return
    const extended = paymentMoney(currency + ' ' + printed)
    const unitRow = /(?:^|\s)(\d{1,3})(?:\s*[x×]\s*|\s+)(\d{1,5}[.,]\d{2})\s+(\d{1,7}[.,]\d{2})$/iu.exec(line.text)
    if (unitRow && line.score >= threshold) {
      const unit = paymentMoney(currency + ' ' + unitRow[2])
      if (unit && extended && +unitRow[1] * unit.amount !== extended.amount) return
    }
    return extended?.amount
  })
  if (totals.every(value => value !== undefined)) return totals.reduce((sum, value) => sum + value, 0)
}

function rowsHaveMixedPaymentLabel(lines: OcrLine[], after: number) {
  return lines.slice(after).some(line =>
    /^(?:mixed payment|split payment|multiple tenders)\b/iu.test(line.text))
}

export function retailSettlement(lines: OcrLine[], layout: Layout, threshold: number) {
  const rows = footer(lines, layout.after)
  const { currencies, weakCurrency } = currencyFor(rows, lines, layout, threshold)
  const currency = currencies.size === 1 ? [...currencies][0] : undefined
  const values = rows.flatMap(row => {
    const value = amountOf(row, currency)
    return value ? [{...row, value}] : []
  })
  const money = (role: RowRole) => values.filter(row => row.role === role && row.score >= threshold)
  const unique = (role: RowRole) => [...new Set(money(role).map(row => signedMinor(row.value)))]
  const tenderGroups = tenderRoles.map(role => ({role, amounts: unique(role)})).filter(group => group.amounts.length)
  const change = unique('change')
  const paidRows = money('paid')
  const tenderFail = tenderGroups.some(group => group.amounts.length > 1) || change.length > 1 ||
    (change[0] ?? 0) < 0 || (change[0] ?? 0) > (tenderGroups.find(group => group.role === 'cash')?.amounts[0] ?? 0)
  const tender = !tenderFail && tenderGroups.length ? tenderGroups.reduce((sum, group) => sum + group.amounts[0], 0) - (change[0] ?? 0) : undefined
  const unknownTender = rows.some(row => tenderRoles.some(role => role === row.role) && !money(row.role).length &&
    !(layout.kind === 'pos' && row.role === 'card' && !row.tail))
  const gross = unique('gross')
  const subtotal = unique('subtotal')
  const rounding = unique('rounding')
  const discount = unique('discount')
  const tax = money('tax').filter(row => !row.evidence.endsWith('included')).map(row => signedMinor(row.value))
  const allTotals = values.filter(row => ['total', 'due', 'paid'].includes(row.role) && row.score >= threshold)
  const first = allTotals[0]
  const last = allTotals.at(-1)
  const roundRow = money('rounding')[0]
  // Only collapse an explicit pre/post rounding pair if the receipt separately
  // verifies the final figure with a tender, currency, and an intervening adjustment.
  const roundingPair = allTotals.length === 2 && first.role === 'total' && last?.role === 'total' &&
    roundRow && rounding.length === 1 && Math.abs(rounding[0]) <= 10 && last.value.amount === first.value.amount + rounding[0] &&
    first.value.currency === last.value.currency && tender === last.value.amount &&
    lines.indexOf(first.line) < lines.indexOf(roundRow.line) && lines.indexOf(roundRow.line) < lines.indexOf(last.line)
  const official = roundingPair && last ? [last] : allTotals
  const fallback = !official.length && gross.length === 1 && tender === gross[0] ? money('gross') : []
  const proposed = official.length ? official : fallback
  const final = proposed[0]?.value
  const mixedIsDeclared = rowsHaveMixedPaymentLabel(lines, layout.after)
  const incompleteMixed = mixedIsDeclared && tenderGroups.length < 2
  const posApproved = layout.kind === 'pos' && layout.operation === 'sale' &&
    lines.some(line => /^(?:approved|transaction approved)\.?$/iu.test(line.text) && line.score >= .76) ||
    layout.kind === 'pos' && layout.operation === 'sale' &&
    lines.some(line => /^response code\s*[:：]?\s*00$/iu.test(line.text) && line.score >= .83) &&
    lines.some(line => /^(?:mastercard|master|visa)\.?$/iu.test(line.text) && line.score >= .8) &&
    lines.some(line => /^chip entry\b/iu.test(line.text) && line.score >= .76) &&
    lines.some(line => /^pin verified\b/iu.test(line.text) && line.score >= .76)
  const paid = Boolean(final && !unknownTender && !incompleteMixed && (paidRows.length || posApproved ||
    tender === final.amount && (tenderGroups.length === 1 || mixedIsDeclared)))
  const expectedCurrency = final?.currency
  const officialAmounts = new Set(official.map(row => signedMinor(row.value)))
  const canReconcile = (grossAmount: number, totalAmount: number) => {
    if (grossAmount === totalAmount) return true
    const round = rounding[0] ?? 0
    const discountAmount = Math.abs(discount[0] ?? 0)
    const taxAmount = tax[0] ?? 0
    return [0, -discountAmount, taxAmount, taxAmount - discountAmount].some(adjustment =>
      grossAmount + adjustment + round === totalAmount)
  }
  const items = currency ? itemTotals(lines, currency, threshold) : undefined
  const savings = unique('saving')
  // A savings notice only bridges a verified basket and printed subtotal.
  // Net-priced item rows already matching the subtotal use the ordinary path.
  const savingReconcilesBasket = items !== undefined && layout.kind === 'retail' && paid &&
    final && subtotal.length === 1 && savings.length === 1 && savings[0] > 0 &&
    subtotal[0] + (rounding[0] ?? 0) === final.amount &&
    discount.every(value => Math.abs(value) === savings[0]) && items - savings[0] === subtotal[0] &&
    money('saving').some(row => lines.indexOf(row.line) < lines.indexOf(money('subtotal')[0].line))
  const savingsMayBeCountedTwice = Boolean(final && items !== undefined && subtotal.length === 1 && subtotal[0] === items &&
    savings.length === 1 && savings[0] > 0 && discount.some(value => Math.abs(value) === savings[0]) &&
    items + (rounding[0] ?? 0) - savings[0] === final.amount)
  const conflict = savingsMayBeCountedTwice || currencies.size > 1 || officialAmounts.size > 1 || gross.length > 1 || subtotal.length > 1 ||
    discount.length > 1 || tax.length > 1 || rounding.length > 1 || Math.abs(rounding[0] ?? 0) > 10 || tenderFail ||
    Boolean(final && (tender !== undefined && tender !== final.amount ||
      gross.length && !canReconcile(gross[0], final.amount) ||
      subtotal.length && (rounding.length && subtotal[0] === final.amount ? rounding[0] !== 0 :
        !canReconcile(subtotal[0], final.amount)) ||
      items !== undefined && !canReconcile(items, final.amount) && !savingReconcilesBasket)) ||
    proposed.some(row => row.value.currency !== expectedCurrency || row.value.sign === 'minus')
  const hold = proposed.length === 0 || incompleteMixed || weakCurrency && !paid || unknownTender && !paidRows.length && !posApproved ||
    (layout.kind === 'pos' || gross.length > 0 && !official.length ||
      official.length > 0 && official.every(row => row.role === 'due')) && !paid
  const candidates: RetailAmount[] = proposed.map(row => ({
    result: row.value, confidence: row.score, evidence: row.evidence, line: row.line,
  }))
  return {
    candidates, paid, hold, conflict, currencyDetected: currencies.size > 0,
    amountCandidateFound: values.some(row => ['gross', 'total', 'due', 'paid'].includes(row.role)),
    amountLabelFound: rows.some(row => ['gross', 'total', 'due', 'paid'].includes(row.role)),
    arithmetic: conflict ? 'conflict' : items !== undefined || tender !== undefined || gross.length ? 'checked' : 'not-checked',
    method: (tenderGroups.length === 1 ? ({card:'card',cash:'cash',wallet:'wallet',qr:'duitnow'} as const)[tenderGroups[0].role] : undefined),
  } as const
}
