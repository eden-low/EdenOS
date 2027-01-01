import { standaloneMoney, withoutBalanceMethod } from './walletEvidence'

// 金额行与交易类型、支付状态可以分栏。这里只识别完整字段，商户名和负号都不是付款证明。
const typePrefix = /^(?:(?:transaction|payment) type|jenis (?:transaksi|pembayaran)|交易类[型别]|交易類[型別])[\s:|]*/iu
const paymentType = /^(?:(?:(?:tng|e-?wallet|wallet|duit\s*now|qr|online|card|merchant|retail|bill|shop|shopee\s*pay)\s+)*(?:payments?|purchase|sale)|(?:pembayaran|bayaran|belian|pembelian)(?: (?:kepada )?peniaga| qr| dalam talian)?|(?:商[户戶家]|商店|[扫掃][码碼]|[线線]上|[电電]子[钱錢]包)?(?:付款|支付|消[费費]|[购購][买買]))$/iu
const paid = /^(?:payment (?:successful|success|completed|confirmed)|(?:successfully )?paid|amount paid|(?:pembayaran|bayaran) (?:telah )?berjaya|(?:telah )?dibayar|已(?:付款|支付)|(?:付款|支付)成功|(?:[实實][际際])?[实實]付)$/iu
const statusPrefix = /^(?:(?:transaction|payment) status|status (?:transaksi|pembayaran)|(?:支付|付款|交易)?(?:状|狀)態|(?:支付|付款|交易)?状态|status)[\s:|]*/iu
const statusValue = /^(?:successful|success|completed|berjaya|成功|交易成功|已成功)$/iu
const paymentLabel = /^(?:merchant payment|payment amount|amount paid|paid(?: amount)?|payment successful|amount charged|transaction amount|ride fare|fare paid|total fare|jumlah (?:pembayaran|bayaran|dibayar)|(?:交易|消[费費]|付款|支付|[实實]付|[实實][际際]支付)金[额額]|已支付|已付款|支付成功|付款成功|[实實]付)$/iu
const orderTotal = /^(?:grand total|order total|total(?: amount)?|final amount|[总總][计計价價]|[合總总][计計額额]|[实實]付金[额額]|[订訂][单單][总總][价價額额]|jumlah(?: keseluruhan)?)$/iu
const genericValue = /^(?:amount|金额|金額|amaun|nilai|transaction amount|交易金[额額])$/iu
const paymentMethod = /^(?:payment method|kaedah pembayaran|付款方式|支付方式)[\s:|]*/iu
const methodValue = /^(?:(?:tng )?(?:e-?wallet|wallet) balance|baki (?:e-?wallet|(?:e-?)?dompet)|(?:电子|電子)?(?:钱包|錢包)(?:余额|餘額))$/iu
const splitFields = /[\n;]|[ \t|]+(?=(?:transaction type|jenis transaksi|payment method|kaedah pembayaran|status|交易类[型别]|交易類[型別]|付款方式|支付方式|狀態|状态|商家|merchant)(?:\s|[:|]))/iu
// Keep column breaks before Chinese field names while removing spacing inside labels.
const normalize = (s: string) => s.normalize('NFKC')
  .replace(/[ \t]+(?=(?:交易类型|交易類型|付款方式|支付方式|状态|狀態)(?:\s|:))/gu, '\n')
  .replace(/[ \t]+/gu, ' ')
  .replace(/(?<=\p{Script=Han}) +(?=\p{Script=Han})/gu, '').trim()

export function paymentFragments(input: string) {
  // 只在同一个引文字段内部连接跨行标签。无数字的余额付款方式可略过，余额数字不可略过。
  return normalize(input).replace(/(transaction type|jenis transaksi|交易类型|交易類型|payment method|kaedah pembayaran|付款方式|支付方式|status|状态|狀態)[ :|]*\n\s*/giu, '$1: ')
    .split(splitFields).map(s => s.replace(/[|:]/gu, ' ').replace(/\s+/gu, ' ').trim()).filter(Boolean)
}

// Accept a split quote only when each extra line is an identifiable field.
// Keep all other text attached to the amount so "balance\nRM…" stays excluded.
export function separatePaymentLines(input: string, merchant: string | null) {
  const parts = normalize(input).split(/[\n|;]+/u).map(s => s.trim()).filter(Boolean)
  const extra: string[] = []
  const money = parts.filter(line => {
    if (/\d/u.test(line)) return true
    const name = line.replace(/^(?:(?:merchant|peniaga)[\s:]+|商[家户戶][\s:]*)/iu, '')
    if (typePrefix.test(line) || statusPrefix.test(line) || paid.test(line) ||
        paymentMethod.test(line) && !withoutBalanceMethod(line) ||
        merchant && name !== line && name === normalize(merchant)) {
      extra.push(line)
      return false
    }
    return true
  })
  return { line: extra.length ? money.join(' ') : input, context: extra.join('\n') }
}

export function merchantEvidence(input: {
  eventText: string; status: string; token: string; symbol?: string; label: string
  final: boolean; service: string; merchant: boolean
}) {
  const { eventText, status, token, symbol, label, final, service, merchant } = input
  const fragments = paymentFragments(eventText)
  const states = paymentFragments(status)
  const quote = [...fragments, ...states]
  const type = fragments.some(s => paymentType.test(s.replace(typePrefix, '')))
  const explicitType = fragments.some(s => paymentType.test(s.replace(typePrefix, '')) && (typePrefix.test(s) ||
    /merchant|peniaga|商[户戶家]|purchase/iu.test(s)))
  const paidLabel = quote.some(s => paid.test(s.replace(statusPrefix, ''))) || paid.test(label)
  const statusSuccess = states.some(s => statusValue.test(s.replace(statusPrefix, ''))) ||
    fragments.some(s => statusPrefix.test(s) && statusValue.test(s.replace(statusPrefix, '')))
  const serviceOrder = ['GrabCar', 'GrabFood', 'GrabMart'].includes(service)
  const labelled = paymentLabel.test(label) && !genericValue.test(label)
  const splitTotal = fragments.some(s => orderTotal.test(s))
  const anchor = type || paidLabel || labelled
  const serviceTotal = serviceOrder && (final || splitTotal || /^(?:fare|total fare|ride fare|车费|車費)$/iu.test(label))
  const payment = anchor || serviceTotal
  const credit = /[+]/u.test(token)
  const debit = /[-−]/u.test(token)
  const bare = !!symbol && standaloneMoney(token, symbol)
  // For labelled amounts also verify the sign is adjacent to the monetary token.
  const signed = !!symbol && (labelled || final || genericValue.test(label) || serviceTotal) &&
    !token.includes('#') && /^(?:[^\d#−+-]*)(?:[−-]\s*#\s*|#\s*[−-]\s*)\d[\d,.]*\s*$/u.test(token.replace(symbol, '#'))
  const shape = bare || signed || (!credit && !debit && !/[()–—]/u.test(token) &&
    (labelled || genericValue.test(label) || serviceTotal))
  const corroborated = anchor || serviceTotal || splitTotal
  const principal = shape && corroborated && !credit && (!debit || anchor)
  const method = fragments.some(s => paymentMethod.test(s) && methodValue.test(s.replace(paymentMethod, '')))
  const paidStatus = paidLabel || (statusSuccess && (anchor || (serviceOrder && method)))
  return { principal, explicitType, payment, creditConflict: credit && corroborated, paidStatus,
    merchantPayment: principal && payment && merchant, method, splitTotal }
}
