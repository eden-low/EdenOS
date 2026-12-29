import { currencyCodes, detectCurrency } from '../src/domain/currencyConversion'
import { parseRinggitToSen } from '../src/lib/format'

const directions = ['expense', 'income', 'transfer', 'refund', 'top-up', 'repayment', 'reversal', 'unknown'] as const
const statuses = ['paid', 'pending', 'failed', 'cancelled', 'unknown'] as const
const services = ['GrabFood', 'GrabCar', 'GrabMart', 'Apple Services', 'Merchant payment', 'Retail', 'Unknown'] as const
const platforms = ['Grab', 'TNG', 'ShopeePay', 'DuitNow', 'Apple', 'Unknown'] as const
const evidenceTypes = ['matched', 'review', 'missing', 'conflict', 'unsafe'] as const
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
  ['refund', /\b(?:refund(?:ed|s)?|money back|bayaran balik)\b|退款|退费|退費|退货|退貨/iu],
  ['repayment', /\b(?:repay(?:ment|ments|ing)?|loan payment|bill settlement|instal+ment payment)\b|还款|還款/iu],
  ['top-up', /\b(?:top[\s-]?up|reload|recharge|tambah nilai)\b|充值|储值|儲值/iu],
  ['transfer', /\b(?:transfer(?:red|s)?|sent to|received from|pindahan|remittance)\b|转账|轉帳|转入|轉入|转出|轉出/iu],
  ['income', /\b(?:income|salary|received|credited|cashback|payout|deposit)\b|收入|已收款|入账|入賬/iu],
]

export function paymentRisks(text: string) {
  const normalized = text.normalize('NFKC')
  const status: ReceiptDecision['status'] =
    /\b(?:cancel(?:led|ed)?|void(?:ed)?)\b|取消|作废|作廢/iu.test(normalized) ? 'cancelled' :
    /\b(?:fail(?:ed|ure)?|declined|unsuccessful|rejected|gagal)\b|失败|失敗|拒绝|拒絕/iu.test(normalized) ? 'failed' :
    /\b(?:pending|processing|unpaid|not (?:yet )?(?:paid|charged)|awaiting|outstanding|due|draft|pre[\s-]?auth(?:orization)?|belum bayar)\b|未(?:完成|成功|实际|實際)?(?:支付|付款|扣款|实付|實付)|(?:支付|付款)未(?:完成|成功|确认|確認)|待扣款|支付中|付款中|待付|未付|处理中|處理中|待支|待确认|待確認/iu.test(normalized) ? 'pending' :
    /\b(?:paid|charged|payment (?:successful|completed)|dibayar)\b|实付|實付|实际支付|實際支付|实际付款|實際付款|已支付|已付|支付成功|付款成功/iu.test(normalized) ? 'paid' : 'unknown'
  const hits = events.filter(([, pattern]) => pattern.test(normalized))
  // "Transfer received" still describes a transfer.
  const primary = hits.filter(([direction]) => direction !== 'income')
  return { status, direction: primary.length > 1 ? 'unknown' as const : (primary[0] ?? hits[0])?.[0] }
}

export function purchaseService(text: string): Pick<ReceiptDecision, 'platform' | 'service'> {
  const platform = /\bgrab(?:food|mart|car|pay)?\b/i.test(text) ? 'Grab' :
    /\b(?:tng|touch\s*['’]?\s*n\s*go)\b/i.test(text) ? 'TNG' :
    /\bshopee\s*pay\b/i.test(text) ? 'ShopeePay' : /\bduit\s*now\b/i.test(text) ? 'DuitNow' :
    /\bapple\s+services\b/i.test(text) ? 'Apple' : 'Unknown'
  const kinds = (['Food', 'Car', 'Mart'] as const).filter(name => new RegExp('grab\\s*' + name + '\\b', 'i').test(text))
  const service = kinds.length === 1 ? 'Grab' + kinds[0] as ReceiptDecision['service'] :
    platform === 'Apple' ? 'Apple Services' : /\bmerchant payment\b/i.test(text) ? 'Merchant payment' :
    /\b(?:retail|tax receipt|sale receipt)\b/i.test(text) ? 'Retail' : 'Unknown'
  return { platform, service }
}

const excluded = /\b(?:balance|baki|outstanding|remaining|prepaid|unit price|before discount|deposit|discount|diskaun|voucher|original|subtotal|sub total|change|grab\s*coins?|points?|rewards?|cash|tax|sst|gst|vat|savings?|promo|tendered|invoice due)\b|余额|餘額|结余|結餘|折扣|优惠|優惠|原价|原價|小计|小計|找零|积分|積分|应付|應付/iu
const finalLabel = /^(?:(?:grand |net |final )?total(?: (?:paid|amount(?: paid)?|charged|payment|sale))?|paid amount|(?:amount |payment |net )?(?:paid|charged)|jumlah(?: dibayar| bayar)?|(?:实际|實際)?(?:实付|實付|已支付|支付|已付|付款|合计|合計|总计|總計|总额|總額|总价|總價)(?:金额|金額)?)$/iu
const currencyPattern = new RegExp('(?<![A-Z])(?:' + currencyCodes.join('|') + '|RM|US\\$|S\\$|€|£)(?![A-Z])', 'gi')

export const platformHeading = /^(?:grab(?:food|car|pay|mart)?|shopee\s*pay|tng|touch\s*['’]?\s*n\s*go|duit\s*now)$/iu

export function assessReceipt(merchant: string | null, context: string, line: string, amount: number | null, uncertain: boolean) {
  const text = line.normalize('NFKC').trim()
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
  const exact = numbers.length === 1 && /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(number) &&
    amount !== null && parseRinggitToSen(digits) === amount
  const label = text.replace(currencyPattern, ' ').replace(/[\d.,]+/g, ' ').replace(/[:|：\s]+/g, ' ').trim()
  const final = finalLabel.test(label) || /^(?:total|paid) (?:实付|實付|合计|合計|总计|總計|总价|總價)(?:金额|金額)?$/iu.test(label) ||
    /^(?:实付|實付|合计|合計|总计|總計|总价|總價)(?:金额|金額)? (?:total|paid)$/iu.test(label)
  // Discounts and loyalty counters in separate context can explain a
  // difference, but cannot qualify a total for payment or supply its value.
  const contextExcluded = excluded.test(context)
  const reviewableContext = !contextExcluded || !excluded.test(context.replace(
    /\b(?:discount|subtotal|sub total|grab\s*coins?|points?|rewards?)\b|折扣|优惠|優惠|小计|小計|积分|積分/giu, ' '))
  const unsafe = excluded.test(merchant ?? '') || excluded.test(text) || /[-−–—+()]/u.test(text) ||
    /(?:[$€£¥]|\b(?:RM|MYR|USD|SGD)\s*\d)/iu.test(label)
  const direction = risk.direction ?? (final && numbers.length > 0 && merchant && !platformHeading.test(merchant) && !unsafe && !contextExcluded && !['pending', 'failed', 'cancelled'].includes(risk.status)
    ? 'expense' : 'unknown')
  // Delivery and a displayed order total are not proof of payment. Keep
  // a single corroborated number on the worksheet, never in a draft.
  const needsReview = contextExcluded || risk.status === 'unknown' &&
    (labels.platform !== 'Unknown' || /总价|總價|已配送|已送达|已送達|\bdelivered\b/iu.test(summary))
  const evidence = uncertain || inconsistentCurrency || numbers.length > 1 || symbols.length > 1 ? 'conflict' :
    !numbers.length || !amount || !currency ? 'missing' : !exact ? 'conflict' :
    unsafe || !final ? 'unsafe' : needsReview ? 'review' : 'matched'
  const status = risk.status
  const decision: ReceiptDecision = { ...labels, direction, status, evidence }
  if (amount && exact && currency && !unsafe && reviewableContext && !uncertain && (final || (risk.direction && risk.direction !== 'unknown'))) decision.reviewSen = amount
  return { decision, currency, digits, modelCurrencyPresent: symbols.length > 0,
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
