import { adjacentValue, type OcrLine } from './geometry'
import type { TransactionContext } from './transaction'
import { paymentBand } from './paymentInk'

export type PaymentStatus = 'unknown' | 'completed' | 'pending' | 'failed'
type Sign = 'plus' | 'minus' | 'unknown'
export type PaymentMoney = { amount: number; currency: string; sign: Sign }

const payableLabel = /^(?:FINAL\s+AMOUNT(?:\s+(?:CHARGED|PAID))?|AMOUNT\s+CHARGED|TOTAL\s+PRICE|GRAND\s+TOTAL|TOTAL\s+PAID|TOTAL\s+DUE|TOTAL|AMOUNT\s+PAID|PAID\s+AMOUNT|NET\s+PAYABLE|AMOUNT\s+DUE|TRANSFER\s+AMOUNT|REFUND\s+AMOUNT|REPAYMENT\s+AMOUNT|TOP[\s-]?UP\s+AMOUNT|JUMLAH\s+(?:DIBAYAR|BAYAR|BAYARAN|KESELURUHAN)|应付金额|應付金額|实际付款|實際付款|已支付(?:金额|金額)?|已付(?:款)?|实付(?:金额)?|實付(?:金額)?|实际支付|實際支付|退款(?:金额|金額)|[转轉][账帳帐](?:金额|金額)|合计|合計|总额|總額|总价|總價)(?=$|[\s:：]|\d)/iu
const currencyCode = /^(?:MYR|RM|SGD|USD|EUR|GBP|THB|CNY|RMB|HKD|AUD|IDR)$/i
const currencyToken = /(?:^|[^\p{L}])(?:MYR|RM|SGD|USD|EUR|GBP|THB|CNY|RMB|HKD|AUD|IDR)(?=$|[^\p{L}])/iu
const currencyFragment = /^(?:[+\-−]\s*)?(?:MYR|RM|SGD|USD|EUR|GBP|THB|CNY|RMB|HKD|AUD|IDR)(?:\s*[+\-−])?$/iu
const numericFragment = /^[+\-−]?\s*\d[\d.,· ]*\d$/u

export function paymentMoney(text: string): PaymentMoney | null {
  const formatted = text.replace(/[−]/gu, '-').replace(/(?<=\d)[·]\s*(?=\d{2}(?:\s|$))/gu, '.')
    .replace(/(?<=\d)([.,])\s+(?=\d{2}(?:\s|$))/gu, '$1')
  const match = /^\s*[:：]?\s*([+-])?\s*([A-Z]{2,3})?\s*([+-])?\s*(\d{1,3}(?:[.,]\d{3})+[.,]\d{2}|\d{1,7}[.,]\d{2})\s*([A-Z]{2,3})?\s*$/i.exec(formatted)
  if (!match || (match[1] && match[3]) || (match[2] && match[5])) return null
  // A grouped amount must use a consistent thousands separator distinct from the decimal mark.
  const separators = match[4].match(/[.,]/g) ?? []
  if (separators.length > 1 && (separators[0] === separators.at(-1) ||
    separators.slice(0, -1).some(mark => mark !== separators[0]))) return null
  const unit = (match[2] || match[5] || '').toUpperCase()
  if (!currencyCode.test(unit)) return null
  const currency = unit === 'RM' ? 'MYR' : unit === 'RMB' ? 'CNY' : unit
  const amount = Number(match[4].replace(/[.,]/g, ''))
  const marker = match[1] || match[3]
  return Number.isSafeInteger(amount) ? { amount, currency, sign: marker === '+' ? 'plus' : marker === '-' ? 'minus' : 'unknown' } : null
}

export function moneyDisagrees(left: PaymentMoney, right: PaymentMoney) {
  return left.amount !== right.amount || left.currency !== right.currency ||
    left.sign !== 'unknown' && right.sign !== 'unknown' && left.sign !== right.sign
}

const compactHan = (text: string) => text.replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu, '')
const statusLabel = /^(?:(?:(PAYMENT|TRANSFER|TRANSACTION|REFUND|ORDER)\s+)?STATUS|(?:(?:交易|支付|付款|转账|轉帳|退款|订单|訂單)?(?:状态|狀態))(?:\s*STATUS)?)(?=$|\s)/iu
const scopeLabel = /^(PAYMENT|TRANSFER|TRANSACTION|REFUND|ORDER|CHARGE|PEMBAYARAN|BAYARAN|PINDAHAN)(?=$|\s)/iu
const statusValue: Record<Exclude<PaymentStatus, 'unknown'>, RegExp> = {
  failed: /^(?:FAILED|DECLINED|CANCELLED|CANCELED|UNSUCCESSFUL|REVERSED|GAGAL|DIBATALKAN|(?:(?:付款|支付|交易)?(?:失败|失敗)|已取消)(?:\s+(?:FAILED|DECLINED|CANCELLED|CANCELED|UNSUCCESSFUL))?)$/iu,
  pending: /^(?:PENDING|PROCESSING|IN PROGRESS|UNPAID|NOT PAID|AWAITING PAYMENT|BELUM SELESAI|BELUM DIBAYAR|(?:待处理|待處理|处理中|處理中|退款中|等待付款|未付款|尚未支付)(?:\s+(?:PENDING|PROCESSING|UNPAID))?)$/iu,
  completed: /^(?:PAID|COMPLETE(?:D)?|SUCCESS(?:FUL)?|CREDITED|BERJAYA|(?:成功|已付款|已支付)(?:\s+SUCCESS(?:FUL)?)?)$/iu,
}
const standaloneHold = /^(?:CANCELLED|CANCELED|DIBATALKAN|UNPAID|NOT PAID|AWAITING PAYMENT|BELUM DIBAYAR|(?:付款|支付|交易)(?:失败|失敗)|未付款|尚未支付|已取消|待处理|待處理|处理中|處理中|退款中|等待付款)$/iu
const standalonePaid = /^(?:已付款|已支付|(?:付款|支付|交易)成功)$/u
const walletCaption = /^(?:(?:(?:ORDER\s+)?PAYMENT|TRANSFER)\s+DETAILS|DUITNOW\s+TRANSFER|MERCHANT\s+PAYMENT|支付详情|支付詳情|转账至|轉帳至)(?=$|[\s:：])/iu
const electronicOrder = /^(?:DELIVERED|已配送|已送达|已送達|ONLINE ORDER|ORDER (?:SUMMARY|DETAILS|DRAFT|PLACED|CREATED|SUCCESSFUL|SUCCESS|CONFIRMATION|CONFIRMED|COMPLETE(?:D)?)|(?:TAX\s+)?QUOTATION|PRO[ -]?FORMA(?: INVOICE)?|ESTIMATE|付款详情|订单(?:详情|成功|确认|完成|(?:已)?创建(?:成功)?|已下单)|訂單(?:詳情|成功|確認|完成|(?:已)?建立(?:成功)?|已下單))(?=$|[\s:：])/iu
const quoteAmount = /^(?:FINAL AMOUNT|TOTAL DUE|AMOUNT DUE|NET PAYABLE|TOTAL PRICE|应付金额|應付金額|总价|總價)$/iu
const chargedAmount = /^(?:FINAL AMOUNT CHARGED|FINAL AMOUNT PAID|AMOUNT CHARGED|TOTAL PAID|AMOUNT PAID|PAID AMOUNT|JUMLAH DIBAYAR|实际付款|實際付款|已支付(?:金额|金額)?|已付(?:款)?|实付(?:金额)?|實付(?:金額)?|实际支付|實際支付|signed wallet amount)$/iu
const additionalCharge = /^(?:TOTAL CHARGED|CHARGED TO (?:CARD|VISA|MASTERCARD)|CHARGED AMOUNT|CARD CHARGED|JUMLAH TELAH DIBAYAR|TELAH DIBAYAR|实付(?!金额)|實付(?!金額)|实际支付|實際支付)(?=$|[\s:：]|[+\-−\d])/iu
const additionalAmount = /^(?:PAYMENT TOTAL|TRANSFERRED AMOUNT|AMOUNT TRANSFERRED|JUMLAH PINDAHAN|转账金额|轉帳金額|付款金额|付款金額|支付金额|支付金額)(?=$|[\s:：]|[+\-−\d])/iu
const structuredHeading = /^(?:(?:ORDER\s+)?PAYMENT\s+(?:DETAILS?|RECEIPT)|(?:TRANSFER|TRANSACTION|PURCHASE|SUBSCRIPTION)\s+DETAILS?|(?:MERCHANT|QR)\s+PAYMENT|DUIT\s*NOW\s+TRANSFER|BUTIRAN\s+(?:PEMBAYARAN|PINDAHAN|TRANSAKSI)|(?:支付|付款|交易|转账|轉帳)(?:详情|詳情)|APPLE SERVICES)(?=$|[\s:：])/iu
const quoteHeading = /^(?:(?:TAX\s+)?QUOTATION|PRO[ -]?FORMA(?: INVOICE)?|ESTIMATE|FARE ESTIMATE|PRICE QUOTE)(?=$|[\s:：])/iu

export function hasCurrencyToken(text: string) {
  return currencyToken.test(text)
}

function explicitMoneyLabel(text: string) {
  return additionalCharge.exec(text) ?? additionalAmount.exec(text) ?? payableLabel.exec(text)
}

export function electronicPaymentLayout(lines: OcrLine[], identifiedApp = false) {
  // A document heading selects the stricter payment path; it does not establish payment.
  return lines.some(line => line.score >= .72 && structuredHeading.test(statusText(line.text))) ||
    identifiedApp && lines.some(line => {
      if (line.score < .84) return false
      const label = explicitMoneyLabel(line.text)
      return Boolean(label && (isChargedAmount(label[0]) || additionalAmount.test(label[0])))
    })
}

function statusText(text: string) {
  return compactHan(text.trim()).replace(/[|：:—–·]+/gu, ' ').trim().replace(/[.!。！]+$/u, '').trim().replace(/\s+/gu, ' ')
}

function statusOf(text: string, paymentDocument: boolean): PaymentStatus {
  if (standalonePaid.test(text)) return 'completed'
  if (text.toUpperCase() === 'ORDER DRAFT') return 'pending'
  const label = statusLabel.exec(text)
  const scoped = label ?? scopeLabel.exec(text)
  const prefix = scoped?.[1]?.toUpperCase()
  const value = scoped ? text.slice(scoped[0].length).trim() : text
  const known = Boolean(scoped || paymentDocument || standaloneHold.test(value))
  if (known && statusValue.failed.test(value)) return 'failed'
  if (known && statusValue.pending.test(value)) return 'pending'
  const paidContext = prefix ? prefix !== 'ORDER' : paymentDocument || /^(?:支付|付款|转账|轉帳|退款)(?:状态|狀態)/u.test(text)
  return paidContext && statusValue.completed.test(value) ? 'completed' : 'unknown'
}

function adjacentStatus(label: OcrLine, value: OcrLine) {
  return label.regions.some(a => value.regions.some(b => {
    const gap = b.y - a.y
    const verticalLimit = Math.min(.16, Math.max(.09, 3 * Math.max(a.h, b.h)))
    return Math.abs(gap) <= .025 || gap >= 0 && gap <= verticalLimit && Math.abs(a.x - b.x) <= .12
  }))
}

export function paymentStatus(lines: OcrLine[], context: TransactionContext) {
  const flags = new Set<PaymentStatus>()
  const band = context.platform === 'receipt' ? paymentBand(lines) : undefined
  let weakHold = false
  const paymentDocument = (context.electronicPayment || ['tng', 'shopee'].includes(context.platform)) && lines.some(line => {
    if (line.score >= .72 && walletCaption.test(compactHan(line.text))) return true
    const label = context.electronicPayment ? explicitMoneyLabel(line.text) : payableLabel.exec(line.text)
    return line.score >= .84 && label && isChargedAmount(label[0]) && paymentMoney(line.text.slice(label[0].length))
  })
  const record = (status: PaymentStatus, score: number) => {
    if (score >= .72) flags.add(status)
    else if (status === 'failed' || status === 'pending') weakHold = true
  }
  for (const [index, line] of lines.entries()) {
    const text = statusText(line.text)
    const positionalFailure = band?.between.length === 1 && band.between[0] === line && /^(?:失败|失敗)$/u.test(text)
    record(positionalFailure ? 'failed' : context.electronicPayment && quoteHeading.test(text) ?
      'pending' : statusOf(text, paymentDocument), line.score)
    const label = statusLabel.exec(text) ?? scopeLabel.exec(text)
    const next = lines[index + 1]
    if (label?.[0] === text && next && adjacentStatus(line, next)) {
      record(statusOf(text + ' ' + statusText(next.text), paymentDocument), Math.min(line.score, next.score))
    }
  }
  const status: PaymentStatus = flags.has('failed') ? 'failed' : flags.has('pending') ? 'pending' :
    flags.has('completed') && !weakHold ? 'completed' : 'unknown'
  return { status, uncertain: weakHold && status === 'unknown' }
}

export function needsPaymentProof(lines: OcrLine[], context: TransactionContext, amountLabels: string[]) {
  if (!['expense', 'unknown'].includes(context.direction)) return false
  return context.platform !== 'receipt' || amountLabels.some(label => quoteAmount.test(label)) ||
    lines.some(line => electronicOrder.test(compactHan(line.text)) || walletCaption.test(compactHan(line.text)))
}

export function hasBalanceSummary(lines: OcrLine[]) {
  return lines.some(line => /^(?:(?:wallet|available|account)\s+balance|balance(?:\s+(?:after|before)\b)?|(?:钱包|錢包|可用)?(?:余额|餘額)|baki dompet)(?=$|[\s:：])/iu.test(compactHan(line.text)))
}

export function isChargedAmount(evidence: string) {
  return chargedAmount.test(evidence) || additionalCharge.exec(evidence)?.[0] === evidence
}

const otherMoney = /(?:\b(?:balance|cash|change|tax|fee|discount|points|reference|subtotal|top[ -]?up)\b|余额|餘額|积分|積分|手续费|手續費|折扣)/iu
const nonPrincipal = /(?:\b(?:estimate|quotation|voucher|subscription price|monthly price|order total|next bill|amount due|total due|refund amount)\b|应付|應付|预估|預估)/iu

type AmountCandidate = { result: PaymentMoney | null; confidence: number; evidence: string; line: OcrLine }

/** At most two adjacent fragments, with exactly one explicit currency and one decimal value. */
function readElectronicValue(lines: OcrLine[], index: number, rest: string) {
  let last = lines[index]
  let joined = rest
  let confidence = last.score
  for (let step = 1; step <= 2 && (!joined || currencyFragment.test(joined) || numericFragment.test(joined)); step++) {
    const next = lines[index + step]
    if (!next || !adjacentValue(last, next)) break
    const text = next.text
    if (!joined && paymentMoney(text)) return { result: paymentMoney(text), confidence: Math.min(confidence, next.score), line: next }
    if (!currencyFragment.test(text) && !numericFragment.test(text)) break
    joined = [joined, text].filter(Boolean).join(' ')
    confidence = Math.min(confidence, next.score)
    last = next
  }
  return { result: paymentMoney(joined), confidence, line: last }
}

function headerAmounts(lines: OcrLine[]): AmountCandidate[] {
  const heights = lines.flatMap(line => line.regions.map(region => region.h)).sort((a, b) => a - b)
  const typical = heights[Math.floor(heights.length / 2)] ?? 0
  const height = (line: OcrLine) => Math.max(0, ...line.regions.map(region => region.h))
  const top = (line: OcrLine) => Math.min(1, ...line.regions.map(region => region.y))
  return lines.flatMap((line, index) => {
    const y = top(line)
    if (y > .39 || !paymentMoney(line.text) && !currencyFragment.test(line.text) && !numericFragment.test(line.text)) return []
    const value = readElectronicValue(lines, index, line.text)
    if (!value.result || Math.max(height(line), height(value.line)) < Math.max(.024, typical * 1.35)) return []
    const namedOther = lines.slice(0, index).some(above =>
      top(above) <= y && y - top(above) <= .10 && (otherMoney.test(above.text) || nonPrincipal.test(above.text) ||
        explicitMoneyLabel(above.text)))
    return namedOther ? [] : [{ ...value, evidence: 'electronic header amount' }]
  })
}

function signedWalletAmounts(lines: OcrLine[], context: TransactionContext, status: PaymentStatus): AmountCandidate[] {
  const wallet = status === 'completed' && !context.directionAmbiguous &&
    ['tng-payment', 'tng-transfer', 'shopeepay', 'shopee-shopping'].includes(context.service) &&
    Boolean(context.merchant || context.counterparty) &&
    lines.some(line => line.score >= .84 && walletCaption.test(compactHan(line.text)) && line.regions.some(region => region.y < .25))
  if (!wallet) return []
  return lines.flatMap(line => {
    const y = Math.min(1, ...line.regions.map(region => region.y))
    if (y < .11 || y >= .43) return []
    const result = paymentMoney(line.text)
    if (!result || result.sign === 'unknown') return []
    const immediatelyAbove = lines.some(near => otherMoney.test(compactHan(near.text)) && near.regions.some(region =>
      region.y < y && y - region.y <= .09))
    return immediatelyAbove ? [] : [{ result, confidence: line.score, evidence: 'signed wallet amount', line }]
  })
}

export function paymentCandidates(lines: OcrLine[], context: TransactionContext, status: PaymentStatus) {
  // Normalize a single printed row only. Never join unrelated columns by proximity alone.
  lines = lines.map(line => {
    const text = line.text
      .replace(/[实實]付金[额額]/gu, '实付金额')
      .replace(/^(?:TOTAL PAID|AMOUNT PAID|FINAL AMOUNT|TOTAL)\s*(?:[|:：]\s*)?(实付(?:金额)?|實付(?:金額)?|已支付)(?=\s|[:：|])/iu, '$1')
      .replace(/^(?:实付(?:金额)?|實付(?:金額)?|已支付)\s*[|:：]?\s*(TOTAL PAID|AMOUNT PAID|TOTAL)(?=\s|[:：|])/iu, 'AMOUNT PAID')
      .replace(/^(?:合计|合計|实付金额|實付金額)\s+TOTAL(?=\s|:)/iu, 'TOTAL')
      .replace(/^TOTAL\s+(?:合计|合計|实付金额|實付金額)(?=\s|:)/iu, 'TOTAL')
      .replace(/^(TOTAL|GRAND TOTAL|FINAL AMOUNT|AMOUNT PAID|TOTAL PAID|合计|合計|总价|總價|实付(?:金额)?|實付(?:金額)?|已支付)\s*\|\s*/iu, '$1 ')
    const split = /^(.+?)\s*\|\s*(TOTAL|GRAND TOTAL|FINAL AMOUNT|AMOUNT PAID|TOTAL PAID|合计|合計|总价|總價|实付(?:金额)?|實付(?:金額)?|已支付)$/iu.exec(text)
    if (split && paymentMoney(split[1])) return { ...line, text: split[2] + ' ' + split[1] }
    return text === line.text ? line : { ...line, text }
  })
  // Standalone status captions are not competing totals. Keep them as
  // amount labels only if an adjacent line actually contains a value.
  const statusOnly = (line: OcrLine, index: number) => {
    if (!standalonePaid.test(line.text)) return false
    const next = lines[index + 1]
    return !next || !adjacentValue(line, next) || !(paymentMoney(next.text) || currencyFragment.test(next.text) || numericFragment.test(next.text))
  }
  const wallet = signedWalletAmounts(lines, context, status)
  if (context.electronicPayment) {
    const labeled = lines.flatMap((line, index) => {
      const label = explicitMoneyLabel(line.text)
      if (!label || statusOnly(line, index)) return []
      const rest = line.text.slice(label[0].length).trim().replace(/^[:：]\s*/u, '')
      return [{ ...readElectronicValue(lines, index, rest), evidence: label[0].toLowerCase() }]
    })
    if (labeled.length || wallet.length) return [...labeled, ...wallet]
    if (status === 'completed' && !context.directionAmbiguous && (context.merchant || context.counterparty) &&
      lines.some(line => structuredHeading.test(line.text))) return headerAmounts(lines)
    return []
  }
  const labeled = lines.flatMap((line, index) => {
    const label = payableLabel.exec(line.text)
    if (!label || statusOnly(line, index)) return []
    const rest = line.text.slice(label[0].length).trim().replace(/^[:：]\s*/u, '')
    const next = rest ? undefined : lines[index + 1]
    return [{ result: paymentMoney(next?.text ?? rest), confidence: Math.min(line.score, next?.score ?? 1),
      evidence: label[0].toLowerCase(), line: next ?? line }]
  })
  // Preserve the legacy ordering for equal-confidence paper and signed-wallet candidates.
  return [...labeled, ...wallet].sort((first, second) => lines.indexOf(first.line) - lines.indexOf(second.line))
}
