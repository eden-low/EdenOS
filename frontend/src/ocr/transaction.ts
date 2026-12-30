import type { ExpenseCategory } from '../types/records'
import type { OcrLine } from './geometry'
import { receiptLayout } from './retailEvidence'
import { electronicPaymentLayout } from './paymentEvidence'
import { cashbackHeading, hasPurchaseCue, splitCashbackLine } from '../../shared/walletEvidence'

import type { Platform, Service, Direction } from './vocabulary'
export interface TransactionContext {
  platform: Platform
  service: Service
  direction: Direction
  directionAmbiguous: boolean
  serviceAmbiguous: boolean
  category?: ExpenseCategory
  merchant?: string
  merchantLine?: OcrLine
  counterparty?: string
  transferSide?: 'incoming' | 'outgoing'
  electronicPayment?: true
  paymentMethod?: 'wallet' | 'card' | 'cash' | 'bank' | 'duitnow' | 'pay-later'
}

const important = /^(?:ACTUAL\s+MERCHANT|MERCHANT(?:\s+NAME)?|RESTAURANT(?:\s+NAME)?|SOLD BY|SELLER|STORE(?:\s+NAME)?|SHOP(?:\s+NAME)?|OPERATOR|PARKING\s+OPERATOR|TOLL\s+OPERATOR|DRIVER|DELIVERED\s+BY|PAID TO|支付给|支付給|KEDAI(?=\s*[:：])|商家|商户|商戶|卖家|賣家)(?=$|[\s:：-])\s*(?:[:：-]\s*)?/iu
const transferParty = /^(?:RECIPIENT|PENERIMA|SENDER|PENGIRIM|(?:RECEIVED\s+)?FROM|(?:SENT\s+|TRANSFERRED\s+)?TO|PAID TO|DITERIMA DARI|DIHANTAR KEPADA|转账至|轉帳至|转出至|轉出至|来自|來自|收款人|付款人)(?=$|[\s:：-])\s*(?:[:：-]\s*)?/iu
const invalidMerchant = /(?:\b(?:bank\s+account|reference|receipt|success(?:ful)?|payment status|ewallet|available balance|transaction|order\s+(?:id|no)|total|subtotal|amount|phone|card\s+no|approved)\b|[#@\d]{3,})/iu
export function safeMerchant(text: string): string | undefined {
  const clean = text.normalize('NFKC').replace(/^\s*(?:[|+✓]\s*)+/u, '').replace(/\|\s*$/u, '').trim().replace(/\s+/gu, ' ')
  return /^\p{L}[\p{L}\p{M}\p{N} &.'’()/-]{1,79}$/u.test(clean) && !invalidMerchant.test(clean) ? clean : undefined
}
const platformOnly = /^(?:grab(?:food|car|express|mart|pay)?|touch\s*['’]?\s*n\s+go|tng|shopee(?:pay)?|duitnow|bank\s+transfer|spaylater)$/iu
const appleServices = /^apple(?:\s+services|\.com\/bill)$/iu
const incomingTransfer = /^(?:transfer (?:received|in)|received from|credited to you|pindahan masuk|diterima dari|转入|轉入|收到转账|收到轉帳)(?=$|[\s:：])/iu
const outgoingTransfer = /^(?:transfer (?:sent|out)|sent to|transferred to|pindahan keluar|dihantar kepada|转出|轉出)(?=$|[\s:：])/iu
const transferHeading = /^(?:DUIT\s*NOW\s+TRANSFER|TRANSFER (?:DETAILS|AMOUNT|SUCCESSFUL|COMPLETED)|(?:BUTIRAN|JUMLAH) PINDAHAN|转账(?:详情|金额)|轉帳(?:詳情|金額))(?=$|[\s:：])/iu
const namedServices: readonly [Service, RegExp, ExpenseCategory?][] = [
  ['grabfood', /\bgrab\s*food\b|food\s+delivery/iu, 'food'],
  ['grabcar', /\bgrab\s*car\b|\bride\s+(?:fare|summary)\b/iu, 'transport'],
  ['grabexpress', /\bgrab\s*express\b|courier\s+delivery/iu, 'transport'],
  ['grabmart', /\bgrab\s*mart\b|mart\s+delivery/iu],
  ['tng-parking', /\bparking\b|tempat letak kereta/iu, 'transport'],
  ['tng-toll', /\btoll\b|lebuh raya/iu, 'transport'],
]
const categoryFor: readonly [ExpenseCategory, RegExp][] = [
  ['health', /\b(?:pharmacy|farmasi|clinic)\b|药房|藥房/iu],
  ['transport', /\b(?:parking|toll|fuel|petrol|minyak|stesen|ron95|pump)\b|加油|油站/iu],
  ['food', /\b(?:cafe|coffee|kopi|bistro|restaurant|dapur|grocery|groceries|supermarket|market|pasar)\b|咖啡|茶餐|餐厅|餐廳|饭店|飯店|超市|百货|百貨/iu],
  ['shopping', /\b(?:shop|retail|store)\b/iu],
]

function labeledName(lines: OcrLine[], pattern: RegExp, requireAgreement = false) {
  const candidates: { value: string; line: OcrLine; confidence: number }[] = []
  for (const [index, line] of lines.entries()) {
    if (/^merchant\s+payment\b/iu.test(line.text)) continue
    const label = pattern.exec(line.text)
    if (!label || line.score < .72) continue
    const inline = line.text.slice(label[0].length).trim()
    const valueLine = inline ? line : lines[index + 1]
    const text = inline || valueLine?.text || ''
    const close = inline || !line.regions.length || !valueLine?.regions.length ||
      valueLine.regions[0].y - line.regions[0].y < .13
    const value = safeMerchant(text)
    if (value && close && valueLine?.score >= .72 && !platformOnly.test(value)) {
      candidates.push({ value, line: valueLine, confidence: (inline ? .2 : .1) + valueLine.score })
    }
  }
  candidates.sort((a, b) => b.confidence - a.confidence)
  const best = candidates[0]
  return {
    found: candidates.length > 0,
    name: best && !candidates.slice(1).some(item => item.value !== best.value &&
      (requireAgreement || item.confidence > best.confidence - .19)) ? best : undefined,
  }
}

function identifyMerchant(lines: OcrLine[], platform: Platform, layout: ReturnType<typeof receiptLayout>, electronic: boolean) {
  if (layout?.kind === 'retail') {
    const outlet = labeledName(lines.slice(0, layout.after), /^(?:branch|outlet)\s*[:：]\s*/iu).name
    if (outlet && /\b(?:market|supermarket|grocer(?:y|s)?|minimart|mart|retail|store|cafe|restaurant)\b|超市|便利店/iu.test(outlet.value)) return outlet
  }
  const labeled = labeledName(lines, important)
  if (labeled.found) return labeled.name
  if (electronic) {
    const heading = lines.find(line => line.score >= .76 && appleServices.test(line.text))
    return heading && { value: safeMerchant(heading.text), line: heading }
  }
  if (!['receipt', 'duitnow'].includes(platform) || lines.some(line => /^order draft\b/iu.test(line.text))) return undefined
  const upper = layout?.kind === 'pos' ? lines.slice(0, 7).filter(line =>
    !/\b(?:bank|berhad|host credit|host debit|terminal|merchant id|cardholder|jalan|lorong|street)\b|^(?:sale|void|refund|reversal|declined)$/iu.test(line.text)) :
    lines.slice(0, platform === 'receipt' ? 4 : 6)
  const heading = upper.find(line => line.score >= .76 && safeMerchant(line.text) && !platformOnly.test(line.text) &&
    !/^(?:order draft|tax invoice|invoice|payment complete|payment success|date|sale|retail supplies|dispensary|kitchen|draft|menu)/iu.test(line.text))
  return heading ? { value: safeMerchant(heading.text), line: heading } : undefined
}

export function transactionContext(lines: OcrLine[]): TransactionContext {
  const layout = receiptLayout(lines)
  const notices = /^(?:refund policy|return policy|not refundable|non.refundable|no refunds?|items sold|please retain|offer|promotion|promo|promosi|terms and conditions|e.invoic|request e.invoic|退货政策|退貨政策)/iu
  const usable = lines.filter(line => !notices.test(line.text))
  const text = usable.map(line => line.text).join('\n')
  const headings = usable.slice(0, 7).map(line => line.text).join('\n')
  const lateBrands = usable.slice(7).filter(line => line.score >= .76 && platformOnly.test(line.text))
  const electronicPayment = !layout && electronicPaymentLayout(usable,
    /\b(?:grab(?:food|car|mart|pay)?|shopee(?:pay)?|duitnow)\b/iu.test(headings) || lateBrands.length > 0)
  const earlyBrand = /\b(?:grab(?:\s*(?:food|car|express|mart|pay))?|touch\s*['’]?\s*n\s+go|tng|shopee(?:pay)?|spaylater|duit\s*now|bank\s+transfer)\b/iu.test(headings)
  const appText = electronicPayment && !earlyBrand && lateBrands.length === 1 ? headings + '\n' + lateBrands[0].text : headings
  const platform = layout ? 'receipt' : /\bgrab(?:\s*(?:food|car|express|mart|pay))?\b/i.test(appText) ? 'grab' :
    /\btouch\s*['’]?\s*n\s+go\b|\btng\b/i.test(appText) ? 'tng' :
    /\bshopee(?:pay)?\b|\bspaylater\b/i.test(appText) ? 'shopee' :
    /\bbank\s+transfer\b/i.test(headings) ? 'bank' :
    /^\s*duit\s*now\b/im.test(appText) ? 'duitnow' :
    electronicPayment || /\bwallet\b|\b(?:payment completed|transfer completed)\b/i.test(headings) ? 'unknown' : 'receipt'
  const regex = {
    topUp: /\b(?:top[\s-]?up|reload|recharge|tambah nilai)\b|充值/iu,
    repayment: /\b(?:repayment|repay(?:ment)?\s+(?:successful|completed)|bill settlement|bayaran balik ansuran)\b|还款|還款/iu,
    transfer: /\b(?:duitnow transfer|transfer (?:sent|received|completed|successful)|pindahan)\b|[转轉][账帳帐]|汇款|匯款/iu,
    incoming: /\b(?:funds received|payment received|credited to you)\b|收款/iu,
  }
  // 服务和方向以当笔文字为准。平台或已学习的分类不能把资金转移变成消费。
  const events: Exclude<Direction, 'expense' | 'unknown'>[] = []
  const rebate = usable.some(line => cashbackHeading(line.text) || splitCashbackLine(line.text)?.labelled)
  if (rebate) events.push('cashback')
  if (layout?.kind === 'pos' && layout.operation === 'reversal' ||
    usable.some(line => /^(?:reversal|reversed|冲正|沖正)(?=$|[\s:：])/iu.test(line.text))) events.push('reversal')
  if (regex.repayment.test(text)) events.push('repayment')
  if (layout?.kind === 'pos' && layout.operation === 'refund' ||
    usable.some(line => /^(?:(?:payment|grab)\s+)?(?:refund(?:ed)?|退款(?:金额|金額)?|退回款项|退回款項|bayaran balik)(?=$|[\s:：])/iu.test(line.text))) events.push('refund')
  if (regex.topUp.test(text)) events.push('top-up')
  const incoming = electronicPayment && usable.some(line => line.score >= .72 && incomingTransfer.test(line.text))
  const outgoing = electronicPayment && usable.some(line => line.score >= .72 && outgoingTransfer.test(line.text))
  const structuredTransfer = electronicPayment && usable.some(line => line.score >= .72 && transferHeading.test(line.text))
  if (layout ? usable.some(line => /^(?:duit\s*now\s+transfer|bank transfer|transfer (?:sent|received|completed|successful)|转账至|轉帳至)\b/iu.test(line.text)) :
    regex.transfer.test(text) || structuredTransfer || incoming || outgoing) events.push('transfer')
  if (regex.incoming.test(text) && !events.includes('transfer')) events.push('income')
  if (!events.length && platform === 'bank') events.push('transfer')
  const directionAmbiguous = events.length > 1 || incoming && outgoing || rebate && hasPurchaseCue(text)
  const event = directionAmbiguous ? undefined : events[0]
  let service: Service = 'unknown'
  let category: ExpenseCategory | undefined
  if (event) {
    service = platform === 'grab' && event === 'top-up' ? 'grab-top-up' :
      platform === 'grab' && event === 'refund' ? 'grab-refund' :
      platform === 'tng' && event === 'transfer' ? 'tng-transfer' :
      platform === 'shopee' && event === 'repayment' ? 'spaylater-repayment' : event === 'income' ? 'unknown' : event
  } else if (!directionAmbiguous) {
    const matches = namedServices.filter(([service, pattern]) => service.startsWith(platform) && pattern.test(text))
    if (matches.length === 1) [service, , category] = matches[0]
    else if (matches.length === 0 && platform === 'tng' && /\b(?:merchant payment|paid to|payment completed)\b|支付给|支付給/iu.test(text)) service = 'tng-payment'
    else if (platform === 'shopee' && /\b(?:order payment|order details|order completed)\b/iu.test(text)) { service = 'shopee-shopping'; if (!/\bshopee\s*pay\b/i.test(text)) category = 'shopping' }
    else if (platform === 'shopee' && /\bshopeepay\b/i.test(headings)) service = 'shopeepay'
    else if (platform === 'shopee' && /\b(?:order|shopping|seller|purchase)\b/i.test(text)) { service = 'shopee-shopping'; if (!/\bshopee\s*pay\b/i.test(text)) category = 'shopping' }
    else if (platform === 'duitnow' && /\bpayment\s+(?:successful|completed|confirmed)\b/iu.test(text)) service = 'duitnow-payment'
    else if (layout) service = 'retail'
    else if (platform === 'receipt' && /\b(?:total(?:\s+paid)?|amount\s+paid|final\s+amount|jumlah\s+bayar)\b|已支付|实付|實付|总价|總價|应付金额|实付金额|實付金額|合计|合計|总额|總額/iu.test(text) &&
      !/\border draft\b/iu.test(text)) service = 'retail'
  }
  // 收付款对手与商户分开。双方标签冲突时留空。
  const counterparty = event === 'transfer' ? labeledName(lines, transferParty, true).name?.value : undefined
  const merchant = event === 'transfer' || directionAmbiguous ? undefined : identifyMerchant(lines, platform, layout, electronicPayment)
  const unbrandedDigitalReceipt = !layout && platform === 'receipt' &&
    /\b(?:available balance|wallet balance|delivery|ride summary|payment completed)\b/iu.test(text)
  // 金额识别很清楚时，品牌横幅也可能整行漏读。保留资金流方向，但不要把平台单据当作普通零售。
  const serviceAmbiguous = service === 'unknown' || unbrandedDigitalReceipt || (Boolean(event) && platform === 'receipt')
  if (unbrandedDigitalReceipt && service === 'retail') service = 'unknown'
  const direction = event ?? (service !== 'unknown' && (platform !== 'receipt' || merchant) ? 'expense' : 'unknown')
  if (direction === 'expense' && !category && merchant?.value && layout?.kind !== 'pos') {
    category = layout?.kind === 'retail' && /\b(?:minimart|mini mart|convenience store)\b/iu.test(merchant.value) ? 'shopping' :
      categoryFor.find(([, pattern]) => pattern.test(merchant.value!))?.[0]
  }
  if (direction === 'expense' && (service === 'grabmart' || /\bshopee\s*pay\b/i.test(text))) {
    if (/\b(?:headphones|electronics|clothing|shoes|apparel)\b|耳机|耳機|服装|服裝|电子产品|電子產品/iu.test(text)) category = 'shopping'
    else if (/\b(?:groceries|grocery|fresh produce|bakery)\b|蔬菜|水果|牛奶|面包|麵包/iu.test(text)) category = 'food'
    else if (service === 'grabmart') category ??= 'food'
  }
  if (merchant?.value && appleServices.test(merchant.value)) category = undefined
  const paymentMethod = /\bspaylater\b/i.test(text) ? 'pay-later' :
    /\bduitnow\b/i.test(text) ? 'duitnow' :
    /\b(?:card|visa|mastercard)\b/i.test(text) ? 'card' :
    !rebate && /(?:\b(?:cash|tunai)\b|现金|現金)/iu.test(text) ? 'cash' :
    platform === 'bank' ? 'bank' :
    ['grab', 'shopee', 'tng'].includes(platform) ? 'wallet' : undefined
  return { platform, service, direction, directionAmbiguous, serviceAmbiguous, category,
    merchant: merchant?.value, merchantLine: merchant?.line, counterparty, paymentMethod,
    ...(electronicPayment ? { electronicPayment: true as const } : {}),
    ...(event === 'transfer' && incoming !== outgoing ? { transferSide: incoming ? 'incoming' as const : 'outgoing' as const } : {}) }
}
