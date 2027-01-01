import { safeMerchant, choice, paymentMethods, paymentPlatforms, transactionTypes, paymentStates,
  type DailyReceipt, validPendingSen, isReviewOnly } from '../shared/dailyReceipt'
import { paymentRisks, platformHeading } from '../shared/receiptDecision'
import { currencyCodes, type CurrencyCode } from '../src/domain/currencyConversion'
import { combineLocalDateTime } from '../src/lib/date'
import { receiptCategory } from './receiptCategory'

const currencyPattern = new RegExp('(?<![a-z])(?:' + currencyCodes.join('|') + '|RM|US\\$|S\\$|€|£)(?![a-z])', 'gi')
function currencyOf(value: string) {
  const code = value.toUpperCase()
  const aliases: Record<string, CurrencyCode> = { RM: 'MYR', 'US$': 'USD', 'S$': 'SGD', '€': 'EUR', '£': 'GBP' }
  return choice(currencyCodes, code) ?? (Object.hasOwn(aliases, code) ? aliases[code] : null)
}

const excluded = /\b(?:balances?|baki|subtotal|sub total|tax|gst|sst|vat|discount|diskaun|promo|voucher|cash tendered|change|points?|coins?|fees?|processing charge|savings|original price|before discount|reference|order id|transaction id)\b|余额|餘額|结余|結餘|小[计計]|折扣|优惠|優惠|原价|原價|找零|积分|積分|手[续續][费費]|税|稅|[编編][号號]/iu
const method = /(?:payment method|paid (?:from|via|with)|kaedah pembayaran|支付方式|付款方式)\s*[:：]?\s*(?:(?:e[- ]?)?wallet balance|baki dompet|(?:电子|電子)?[钱錢]包(?:余额|餘額))(?![ \t]*[:：]?[ \t]*(?:RM|MYR|\d))/giu
const balanceOnly = /^(?:(?:previous|available|wallet|remaining|new|opening|closing|account)\s+)*(?:balance|baki|(?:电子|電子)?[钱錢]包(?:余额|餘額)|余额|餘額|结余|結餘)(?:\b|[\s:：]|$)/iu
const feeOnly = /^(?:(?:processing|service|delivery|transfer|transaction)\s+)?(?:fees?\b|手[续續][费費])/iu
const preauth = /\bpre[ -]?auth(?:ori[sz](?:ation|ed))?\b|[预預]授[权權]/iu
const badStatus = new Set(['pending', 'failed', 'cancelled'])
function fragment(value: unknown, limit: number) {
  return typeof value === 'string' && value.length <= limit ? value.normalize('NFKC').trim() : ''
}

// 一个金额片段只用于否决明显冲突。没有标签或引用时，独立的数字和币种仍可交给用户核对。
function checkAmount(raw: Record<string, unknown>, type: DailyReceipt['type'], context: string) {
  const rawQuote = raw.amountText ?? raw.amountEvidence
  const text = fragment(rawQuote, 160)
  const quote = text.replace(method, '').trim()
  const explicit = fragment(raw.currency, 5)
  const code = currencyOf(explicit)
  const amounts = [quote, context.replace(method, '')].join('\n')
  const units = new Set((amounts.match(currencyPattern) ?? []).map(currencyOf))
  if (code) units.add(code)
  const currency = units.size === 1 ? [...units][0] : null
  const reject = (warning: DailyReceipt['warning']) => ({ pendingSen: null, currency, warning })
  if (raw.currency != null && !code || units.size > 1 || /[$¥₹₩₱฿]|(?<![a-z])(?:BND|VND|PHP|PKR|BDT|AED|SAR|ZAR|RMB|BRL|RUB)\s*\d/iu.test(amounts.replace(currencyPattern, ''))) {
    return { ...reject('currency'), currency: null }
  }
  if ((raw.ambiguousAmount != null && raw.ambiguousAmount !== false) ||
      (rawQuote != null && !text && rawQuote !== '')) {
    return reject('conflict')
  }
  if (raw.amountSen == null) return reject('missing')
  const sen = typeof raw.amountSen === 'number' ? Math.abs(raw.amountSen) : null
  if (!validPendingSen(sen)) return reject('unit')
  if (!currency) return reject('currency')
  if ((currency === 'JPY' || currency === 'KRW') && sen % 100 !== 0) return reject('unit')
  if (/\bsen\b/i.test(quote) && (currency !== 'MYR' || quote.match(currencyPattern))) return reject('unit')
  if (type === 'balance' || type === 'fee' || excluded.test(quote) ||
      /(?:\b(?:balance|subtotal|discount|fee|points?|tax)\b|余额|餘額|积分|積分|小计|小計|优惠|優惠)\s*[:：]?\s*(?:RM|MYR)?\s*\d/iu.test(context.replace(method, ''))) return reject('not-principal')
  const numbers: string[] = quote.replace(currencyPattern, ' ').match(/\d+(?:[.,]\d+)*/g) ?? []
  const otherTotals = context.matchAll(/(?:total(?: paid)?|amount (?:paid|charged)|[实實]付|[总總][价價])\s*[:：]?\s*(?:RM|MYR)?\s*([\d.,]+)/giu)
  for (const other of otherTotals) numbers.push(other[1])
  const matched = numbers.every(number => {
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(number)) return false
    const [whole, fraction = ''] = number.replaceAll(',', '').split('.')
    return /\bsen\b/i.test(quote) ? currency === 'MYR' && !fraction && Number(whole) === sen
      : Number(whole + fraction.padEnd(2, '0')) === sen
  })
  if (!matched || /(?:^|[^\d])[.,]\d|\d\s*(?:k|million|billion|m)\b|\de[+-]?\d|\d\s*%/i.test(quote)) return reject('conflict')
  return { currency, pendingSen: sen, warning: null }
}

export function normalizeDailyReceipt(value: unknown): DailyReceipt {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(value, 'amountSen')) {
    throw Error('Invalid receipt response')
  }
  const fields = value as Record<string, unknown>
  const name = safeMerchant(fields.merchant)
  const merchant = name && !platformHeading.test(name) && !/^(?:receipt|invoice|tax invoice|total|thank you)$/i.test(name) ? name : null
  const context = fragment(fields.service ?? fields.purchaseContext, 96)
  const detail = fragment(fields.transactionEvidence, 80)
  const statusText = fragment(fields.statusEvidence, 48)
  const text = [name, context, detail, statusText, fragment(fields.amountText ?? fields.amountEvidence, 160)].join('\n')
  const reported = choice(transactionTypes, fields.type) ?? 'unknown'
  const risk = paymentRisks(text)
  const principal = fragment(fields.amountText ?? fields.amountEvidence, 160).replace(method, '').trim()
  const label = context.replace(method, '').trim()
  const type = preauth.test(text) ? 'pre-authorisation' :
    balanceOnly.test(principal) || balanceOnly.test(label) ? 'balance' :
    feeOnly.test(principal) || feeOnly.test(label) ? 'fee' :
    reported !== 'expense' && reported !== 'unknown' ? reported : risk.direction === 'unknown' ? 'other' :
      risk.direction ?? reported
  const modelStatus = choice(paymentStates, fields.status) ?? 'unknown'
  const status = badStatus.has(risk.status) ? risk.status : modelStatus === 'unknown' ? risk.status : modelStatus
  const platform = choice(paymentPlatforms, fields.platform)
  const category = isReviewOnly(type, status) ? null :
    receiptCategory(merchant, [platform, context].filter(Boolean).join(' '), fields.category)
  const date = fields.receiptDate
  const receiptDate = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && combineLocalDateTime(date, '12:00') ? date : null
  return { ...checkAmount(fields, type, context), merchant, receiptDate, type, status,
    paymentMethod: choice(paymentMethods, fields.paymentMethod), platform, category }
}
