import { currencyCodes, detectCurrency } from '../src/domain/currencyConversion'
import { parseRinggitToSen } from '../src/lib/format'
import { cashbackCue, cashbackHeading, hasPurchaseCue, misplacedMoney, nonPrincipalContext, splitCashbackLine,
  standaloneMoney, successLabel, walletContext, withoutBalanceMethod } from './walletEvidence'

const directions = ['expense', 'income', 'transfer', 'refund', 'cashback', 'top-up', 'repayment', 'reversal', 'unknown'] as const
const statuses = ['paid', 'pending', 'failed', 'cancelled', 'unknown'] as const
const services = ['GrabFood', 'GrabCar', 'GrabMart', 'Apple Services', 'Merchant payment', 'Retail', 'Unknown'] as const
const platforms = ['Grab', 'TNG', 'ShopeePay', 'DuitNow', 'Apple', 'Unknown'] as const
const evidenceTypes = ['matched', 'review', 'missing', 'conflict', 'unsafe'] as const
export type BlankIssue = 'amount-withheld' | 'insufficient-evidence' | 'no-review'
export interface ReceiptDecision {
  direction: typeof directions[number]
  status: typeof statuses[number]
  evidence: typeof evidenceTypes[number]
  platform: typeof platforms[number]
  service: typeof services[number]
  reviewSen?: number
}

const events: [ReceiptDecision['direction'], RegExp][] = [
  ['reversal', /\b(?:revers(?:al|ed)|chargeback)\b|冲正|沖正|撤销|撤銷/iu],
  ['refund', /\b(?:refund(?:ed|s)?|money back|bayaran balik|pemulangan wang)\b|退款|退费|退費|退货|退貨|退回款项|退回款項|款項退回|款项退回/iu],
  ['repayment', /\b(?:repay(?:ment|ments|ing)?|loan payment|bill settlement|instal+ment payment)\b|还款|還款/iu],
  ['top-up', /\b(?:top[\s-]?up|reload|recharge|tambah nilai)\b|充值|储值|儲值/iu],
  ['transfer', /\b(?:transfer(?:red|s)?|sent to|received from|pindahan|pemindahan|remittance)\b|[转轉][账帳帐]|汇款|匯款|转入|轉入|转出|轉出/iu],
  ['income', /\b(?:income|salary|received|credited|payout|deposit)\b|收入|已收款|入账|入賬/iu],
]

export function paymentRisks(text: string) {
  const normalized = text.normalize('NFKC').replace(/[\t ]+/gu, ' ').replace(/(?<=\p{Script=Han}) +(?=\p{Script=Han})/gu, '')
  const status: ReceiptDecision['status'] =
    /\b(?:cancel(?:led|ed)?|void(?:ed)?|dibatalkan)\b|取消|作废|作廢/iu.test(normalized) ? 'cancelled' :
    /\b(?:fail(?:ed|ure)?|declined|unsuccessful|rejected|gagal|not (?:yet )?successful|tidak berjaya|not (?:a )?success)\b|失败|失敗|不成功|拒绝|拒絕/iu.test(normalized) ? 'failed' :
    /\b(?:pending|processing(?! fees?\b)|sedang diproses|menunggu|in progress|incomplete|unsettled|unpaid|not (?:yet )?(?:paid|charged|completed?|confirmed|settled|processed|debited|deducted)|payment required|awaiting|outstanding|due|draft|pre[\s-]?auth(?:orization)?|belum (?:di)?bayar|belum selesai)\b|未成功|未完成|未处理|未處理|未(?:完成|成功|实际|實際)?(?:支付|付款|扣款|实付|實付)|(?:支付|付款|交易)(?:尚|仍)?未(?:完成|成功|确认|確認|结算|結算)|等待(?:付款|支付)|待处理|待處理|暂未扣|暫未扣|待结算|待結算|待扣款|支付中|付款中|待付|未付|处理中|處理中|待支|待确认|待確認/iu.test(normalized) ? 'pending' :
    /\b(?:paid|charged|payment (?:successful|completed|confirmed)|dibayar)\b|实付|實付|实际支付|實際支付|实际付款|實際付款|已支付|已付|支付成功|付款成功/iu.test(normalized) ? 'paid' : 'unknown'
  const hits = events.filter(([, pattern]) => pattern.test(normalized))
  // "Transfer received" still describes a transfer.
  const primary = hits.filter(([direction]) => direction !== 'income')
  const direction = primary.length > 1 ? 'unknown' as const : primary[0]?.[0] ??
    (cashbackCue(normalized) ? 'cashback' as const : hits[0]?.[0])
  return { status, direction }
}

export function purchaseService(text: string): Pick<ReceiptDecision, 'platform' | 'service'> {
  const platform = /\bgrab(?:\s*(?:food|mart|car|pay))?\b/i.test(text) ? 'Grab' :
    /\b(?:tng|touch\s*['’]?\s*n\s*go)\b/i.test(text) ? 'TNG' :
    /\bshopee\s*pay\b/i.test(text) ? 'ShopeePay' : /\bduit\s*now\b/i.test(text) ? 'DuitNow' :
    /\bapple(?:\s+services|\.com\/bill)\b/i.test(text) ? 'Apple' : 'Unknown'
  const kinds = (['Food', 'Car', 'Mart'] as const).filter(name => new RegExp('grab\\s*' + name + '\\b', 'i').test(text))
  const service = kinds.length === 1 ? 'Grab' + kinds[0] as ReceiptDecision['service'] :
    platform === 'Apple' ? 'Apple Services' : /\bmerchant payment\b/i.test(text) ? 'Merchant payment' :
    /\b(?:retail|tax receipt|sale receipt)\b/i.test(text) ? 'Retail' : 'Unknown'
  return { platform, service }
}

const excluded = /\b(?:balance|baki|outstanding|remaining|prepaid|unit price|before discount|deposit|discount|diskaun|voucher|original|subtotal|sub total|change|grab\s*coins?|points?|rewards?|cash|tax|sst|gst|vat|savings?|promo|tendered|invoice due)\b|余额|餘額|结余|結餘|折扣|优惠|優惠|原价|原價|小计|小計|找零|积分|積分|应付|應付/iu
const finalLabel = /^(?:final amount(?: paid| charged)?|payment total|付款成功|支付成功|(?:grand |net |final )?total(?: (?:paid|amount(?: paid)?|charged|payment|sale))?|paid amount|(?:amount |payment |net )?(?:paid|charged)|jumlah(?: dibayar| bayar)?|(?:实际|實際)?(?:实付|實付|已支付|支付|已付|付款|合计|合計|总计|總計|总额|總額|总价|總價)(?:金额|金額)?)$/iu
const currencyPattern = new RegExp('(?<![A-Z])(?:' + currencyCodes.join('|') + '|RM|US\\$|S\\$|€|£)(?![A-Z])', 'gi')

export const platformHeading = /^(?:grab(?:\s*(?:food|car|pay|mart))?|shopee\s*pay|(?:tng|touch\s*['’]?\s*n\s*go)(?:\s*e[\s-]?wallet)?|duit\s*now)$/iu

// Explicit event labels and independently corroborated wallet amounts use separate gates.
const eventAmount = /^(?:(?:duit\s*now |bank )?(?:transfer(?:red)?|refund(?:ed)?|repayment|top[ -]?up|income|reversal)(?: amount)?|jumlah (?:pindahan|bayaran balik)|amount (?:transferred|refunded|credited|received|sent)|(?:[转轉][账帳帐]|退款|还款|還款|充值|收入|入账|入賬)(?:金额|金額)?)$/iu
const orderContext = /\b(?:order|delivery|delivered|booking|quote|quotation|invoice|checkout|cart|purchase summary|payment details?)\b|订单|訂單|送达|送達|已配送|预订|預訂|支付详情|支付詳情/iu
const mixedLabel = /^(?:(?:grand total|total(?: paid)?|paid|amount paid|final amount) (?:实付|實付|已支付|已付|合计|合計|总计|總計|总价|總價)(?:金额|金額)?|(?:实付|實付|已支付|已付|合计|合計|总计|總計|总价|總價)(?:金额|金額)? (?:grand total|total(?: paid)?|paid|amount paid|final amount))$/iu

function competingFinal(context: string, amount: number | null) {
  // 只做冲突否决，不以小计、优惠或上下文中的其他数字补足模型缺失的金额。
  const finals = /(?:\b(?:grand total|final amount|total(?: paid)?|amount paid|paid)\b|实付(?:金额)?|實付(?:金額)?|已支付|总价|總價|合计|合計)[ \t:：|]*(?:(?:RM|MYR|USD|SGD|EUR|GBP|THB|CNY|RMB|HKD|AUD|IDR)[ \t]*)?(\d[\d.,]*)(?![\d/:.年-])/giu
  for (const m of context.matchAll(finals)) {
    if (/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(m[1]) &&
      parseRinggitToSen(m[1].replaceAll(',', '')) !== amount) return true
  }
  return false
}

export function assessReceipt(merchant: string | null, context: string, line: string, amount: number | null, uncertain: boolean,
  quotes?: { transaction: string; status: string; purchase: string; date: string }) {
  const text = line.normalize('NFKC').replace(/(?<=\p{Script=Han}) +(?=\p{Script=Han})/gu, '').trim()
  context = context.normalize('NFKC')
  // Date, merchant and status fragments may disclose risks but never prove the event type.
  const eventText = (quotes ? [quotes.purchase, quotes.transaction] : [context]).join('\n').normalize('NFKC')
  const statusText = [quotes?.status, eventText].join('\n').normalize('NFKC')
  context = [context, quotes?.transaction, quotes?.status].filter(Boolean).join('\n').normalize('NFKC')
  const summary = [merchant, context, text].join('\n')
  const risk = paymentRisks(summary)
  if (risk.status === 'paid' && paymentRisks(context + '\n' + text).status !== 'paid') risk.status = 'unknown'
  const labels = purchaseService(summary)
  const symbols = text.match(currencyPattern) ?? []
  const unit = (symbol: string) => detectCurrency(symbol.toUpperCase() === 'RM' ? 'MYR' : symbol.toUpperCase())
  const printed = symbols.length === 1 ? unit(symbols[0]) : null
  const inconsistentCurrency = (context.match(currencyPattern) ?? []).some(symbol => unit(symbol) !== printed)
  const currency = inconsistentCurrency ? null : printed
  const numbers = text.match(/[\d.,]+/g) ?? []
  const number = numbers[0] ?? ''
  const digits = number.replaceAll(',', '')
  // A literal sen suffix is already in hundredths. It cannot supply MYR by
  // itself or upgrade a purchase to an expense without the usual evidence.
  const inSen = currency === 'MYR' && /^\d+$/u.test(number) && /\d\s*sen\b/iu.test(text)
  const exact = numbers.length === 1 && /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(number) &&
    amount !== null && (inSen ? Number(digits) : parseRinggitToSen(digits)) === amount
  const token = inSen ? text.replace(/(?<=\d)\s*sen\b/iu, '').trim() : text
  const label = text.replace(currencyPattern, ' ').replace(/[\d.,]+/g, ' ').replace(/[:|：\s]+/g, ' ').trim()
  const final = finalLabel.test(label) || mixedLabel.test(label)
  const flowLabel = label.replace(/^[+−-]\s*|\s*[+−-]$/u, '').trim()
  const rebate = splitCashbackLine(token)
  if (rebate?.labelled && !risk.direction) risk.direction = 'cashback'
  if (risk.direction && risk.direction !== 'cashback' && eventText.split('\n').some(cashbackHeading)) {
    risk.direction = 'unknown'
  }
  const wallet = risk.direction === 'transfer' || risk.direction === 'refund' || risk.direction === 'cashback'
    ? walletContext(eventText, risk.direction, amount) : null
  if (risk.direction === 'cashback' &&
      ((!wallet?.anchor && !rebate?.labelled) || final || hasPurchaseCue(summary) ||
        /\b(?:salary|income|deposit|payout)\b|工资|工資|收入/iu.test(eventText))) risk.direction = 'unknown'
  const credit = risk.direction === 'cashback' && !!rebate && currency === 'MYR'
  const independent = wallet?.anchor && symbols.length === 1 && standaloneMoney(token, symbols[0])
  const flowAmount = risk.direction === 'cashback' ? credit : independent ||
    risk.direction && risk.direction !== 'unknown' && eventAmount.test(flowLabel) &&
    (text.match(/[+−-]/gu)?.length ?? 0) <= 1 && !/[+−-]\s*$/u.test(text)
  const misplaced = (quotes && misplacedMoney(quotes.date, quotes.status, quotes.transaction, risk.direction === 'cashback')) ||
    (!wallet && nonPrincipalContext(context))
  const conflictingNumber = misplaced || wallet?.conflict || (!!amount && competingFinal(context, amount))
  const strongEvent = risk.direction !== 'unknown' && wallet && (wallet.anchor || credit || (flowAmount && eventAmount.test(flowLabel)))
  if (strongEvent && risk.status === 'unknown' && successLabel(statusText, quotes?.status)) risk.status = 'paid'
  // Discounts and loyalty counters in separate context can explain a
  // difference, but cannot qualify a total for payment or supply its value.
  const guardedContext = wallet ? wallet.remaining : risk.status === 'paid' ? withoutBalanceMethod(context) : context
  const contextExcluded = excluded.test(guardedContext)
  const reviewableContext = !contextExcluded || !excluded.test(guardedContext.replace(
    /\b(?:discount|subtotal|sub total|grab\s*coins?|points?|rewards?)\b|折扣|优惠|優惠|小计|小計|积分|積分/giu, ' '))
  const unsafe = excluded.test(merchant ?? '') || (!credit && excluded.test(text)) || (!flowAmount && /[-−–—+()]/u.test(text)) ||
    /(?:[$€£¥]|\b(?:RM|MYR|USD|SGD)\s*\d)/iu.test(label)
  const direction = risk.direction ?? (final && numbers.length > 0 && merchant && !platformHeading.test(merchant) && !unsafe && !contextExcluded && !['pending', 'failed', 'cancelled'].includes(risk.status)
    ? 'expense' : 'unknown')
  // Delivery and a displayed order total are not proof of payment. Keep
  // a single corroborated number on the worksheet, never in a draft.
  const needsReview = contextExcluded || risk.status === 'unknown' &&
    (labels.platform !== 'Unknown' || orderContext.test(summary) || /总价|總價|\bfinal amount\b/iu.test(text))
  const evidence = uncertain || conflictingNumber || risk.direction === 'unknown' || inconsistentCurrency || numbers.length > 1 || symbols.length > 1 ? 'conflict' :
    !numbers.length || !amount || !currency ? 'missing' : !exact ? 'conflict' :
    unsafe || !(final || flowAmount) ? 'unsafe' : needsReview || flowAmount ? 'review' : 'matched'
  // Expose the first failed test as an enum, never the text or printed values.
  const detail: import('./validationWindow').EvidenceDetail | undefined =
    uncertain ? 'model-ambiguous' : misplaced ? 'context-money' : wallet?.conflict ? 'wallet-conflict' :
    conflictingNumber ? 'competing-total' : risk.direction === 'unknown' ? 'direction-conflict' :
    inconsistentCurrency || symbols.length > 1 ? 'currency-conflict' : numbers.length > 1 ? 'multiple-numbers' :
    !numbers.length ? 'no-number' : !currency ? 'no-currency' : !amount ? undefined :
    !exact ? 'number-mismatch' : unsafe ? 'excluded-line' : !(final || flowAmount) ? 'missing-anchor' :
    !reviewableContext ? 'blocked-context' : undefined
  const status = risk.status
  const decision: ReceiptDecision = { ...labels, direction, status, evidence }
  if (amount && reviewableContext && (evidence === 'matched' || evidence === 'review')) decision.reviewSen = amount
  // A failed quality review needs proof of *absence*, not permission to use
  // an untrusted number. These predicates cannot contribute money or success.
  const safeBlank = !decision.reviewSen && !uncertain && !conflictingNumber && !inconsistentCurrency &&
    (!numbers.length || exact) && !excluded.test(text) && !nonPrincipalContext(text) && !excluded.test(merchant ?? '')
  const withheld = safeBlank && evidence === 'unsafe' && !!symbols[0] && exact && !contextExcluded &&
    !/[+−-].*[+−-]|[()]/u.test(text) && !/cashback|loyalty|rebate|返[现現]/iu.test(text)
  const blankIssue: BlankIssue | undefined = withheld ? 'amount-withheld' :
    safeBlank && amount && evidence === 'missing' ? 'insufficient-evidence' :
    safeBlank && exact && final && evidence === 'review' ? 'no-review' : undefined
  return { decision, currency, digits, blankIssue, detail, modelCurrencyPresent: symbols.length > 0,
    currencyConflict: inconsistentCurrency || symbols.length > 1,
    directionConflict: risk.direction === 'unknown',
    finalAmountEvidencePresent: final && exact && !unsafe,
    manualConfirmationRequired: needsReview && direction === 'expense' && status === 'unknown' &&
      evidence === 'review' && !risk.direction && !contextExcluded && !!decision.reviewSen }
}

// Only bounded enums and a numeric cross-check cross the server boundary.
export function readDecision(input: unknown): ReceiptDecision {
  const v = input as ReceiptDecision | undefined
  if (!v || !directions.includes(v.direction) || !statuses.includes(v.status) || !services.includes(v.service) ||
    !platforms.includes(v.platform) || !evidenceTypes.includes(v.evidence)) {
    return { direction: 'unknown', status: 'unknown', platform: 'Unknown', service: 'Unknown', evidence: 'missing' }
  }
  const { direction, status, platform, service, evidence, reviewSen } = v
  return { direction, status, platform, service, evidence,
    ...(Number.isSafeInteger(reviewSen) && reviewSen! > 0 ? { reviewSen } : {}) }
}

export function ordinaryExpense(decision: ReceiptDecision, amount?: number | null) {
  return decision.direction === 'expense' && (decision.status === 'paid' ||
    decision.status === 'unknown' && decision.platform === 'Unknown') &&
    decision.evidence === 'matched' && Boolean(amount && decision.reviewSen === amount)
}
