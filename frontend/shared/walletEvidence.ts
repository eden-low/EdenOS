import { parseRinggitToSen } from '../src/lib/format'

// A separate event label must identify the transaction. A logo, sign, merchant,
// balance, timestamp or an isolated "Successful" can never supply this anchor.
const kind = /^(?:transaction type|jenis transaksi|交易类[型别]|交易類[型別])\s*[:|]?\s*/iu
const transfer = /^(?:(?:(?:duit\s*now|bank|wallet|e-?wallet|tng)\s+)?(?:transfer|money transfer)(?:\s+to\s+(?:e-?wallet|wallet))?|(?:pindahan|pemindahan)(?:\s+(?:duit\s*now|ke\s+(?:dompet|e-?wallet)))?|[转轉](?:[入出](?:钱包|錢包)?|[账帳帐](?:至|到)?))$/iu
const refund = /^(?:refund(?:ed)?|bayaran balik|pemulangan wang|退款|退回款[项項])$/iu
// A rebate on a purchase is not itself a separate cash credit. Only a complete
// event heading or an explicitly labelled money line can establish that event.
const cashback = /^(?:(?:tng(?: e-?wallet)?|e-?wallet|wallet) )?(?:(?:cash[ -]?back|(?:cash )?rebate|(?:cash |wallet )?rewards?)(?: amount| credited| received)?|(?:jumlah )?(?:pulangan (?:wang )?tunai|rebat(?: tunai)?|ganjaran(?: tunai| dompet)?)|(?:(?:现金|現金)?回扣|返[现現]|(?:钱包|錢包)[奖獎][励勵])(?:金额|金額|入账|入賬)?)$/iu
const cashbackWord = /\b(?:cash[ -]?back|rebate|cash rewards?|wallet rewards?|pulangan (?:wang )?tunai|rebat|ganjaran tunai)\b|回扣|返[现現]|(?:钱包|錢包)[奖獎][励勵]/iu
const purchase = /\b(?:merchant payment|purchase|subtotal|discount|voucher|promotion|promo|earned|points?|grab\s*coins?|loyalty|order total|total paid|amount paid|sale receipt|payment to|grab(?:food|mart|car))\b|商户付款|商戶付款|购买|購買|优惠|優惠|折扣|小计|小計|实付|實付|已支付|[积積]分/iu
const reference = /\b(?:order|transaction|receipt) (?:id|number|no)\b|\b(?:no(?:mbor)?\.? (?:rujukan|pesanan|transaksi))\b|(?:订单|訂單|交易)(?:编|編)?[号號]/iu
const methodOnly = /^(?:payment method|kaedah pembayaran|付款方式|支付方式)\s*[:|]?\s*(?:(?:tng\s+)?(?:e-?wallet|wallet) balance|baki (?:e-?wallet|(?:e-?)?dompet)|(?:电子|電子)?(?:钱包|錢包)(?:余额|餘額))$/iu
const balance = /^(?:(?:(?:available|remaining|previous|current|wallet|e-?wallet|opening|closing) )*balance|baki(?: (?:e-?wallet|dompet|tersedia))?|(?:可用|剩余|剩餘|当前|當前|上次)?(?:电子|電子)?(?:钱包|錢包)?(?:余额|餘額|结余|結餘))$/iu
const fee = /^(?:(?:(?:processing|service|transfer|transaction) )?fees?|caj(?: pemprosesan| perkhidmatan)?|(?:交易|转账|轉帳)?(?:手续费|手續費|服务费|服務費))$/iu
const other = /\b(?:balance|baki|fees?|cashback|cash back|reference|ref|transaction id|points?|tax|discount|subtotal|rewards?|caj|duit syiling)\b|[余餘][额額]|手续费|手續費|返[现現]|回扣|折扣|[积積]分|税|稅|交易[编編][号號]|参考|參考/iu
const methodLines = (text: string) => text.normalize('NFKC')
  .replace(/(payment method|kaedah pembayaran|付款方式|支付方式)[ :|]*\n\s*/giu, '$1: ')
  .replace(/[ \t]+(?=(?:交易类型|交易類型|付款方式|支付方式|状态|狀態)(?:\s|:))/gu, '\n')
  .split(/[\n;]|[ \t|]+(?=(?:付款方式|支付方式|转账至|轉帳至|狀態|状态|status|payment method|kaedah pembayaran)(?:\s|:|\|))/iu)
  .map(line => line.trim().replace(/[ \t]+/gu, ' ').replace(/(?<=\p{Script=Han}) +(?=\p{Script=Han})/gu, ''))

export function withoutBalanceMethod(text: string) {
  return methodLines(text).filter(line => !methodOnly.test(line)).join('\n')
}

export function cashbackHeading(line: string) {
  return cashback.test(line.replace(kind, '').trim())
}

export function cashbackCue(text: string) {
  return cashbackWord.test(text) || methodLines(text).some(cashbackHeading)
}

export function hasPurchaseCue(text: string) {
  return purchase.test(text)
}

// Keep the sign in the money token. A currency-free count, an inverted sign or
// a second label/number must not be converted to a positive cashback credit.
export function splitCashbackLine(line: string) {
  const value = /(?:\+\s*)?(?:(?:RM|MYR)\s*(?:\+\s*)?\d[\d,.]*|\d[\d,.]*\s*(?:RM|MYR))$/iu.exec(line)
  if (!value || value[0].split('+').length > 2) return
  const heading = line.slice(0, value.index).replace(/[\s:|]+$/u, '')
  if (heading && !cashbackHeading(heading)) return
  return { labelled: !!heading, value: value[0] }
}

// Auxiliary quotes can veto but must never contribute a principal. Strip only
// complete calendar and clock tokens before checking for additional numbers.
export function misplacedMoney(date: string, status: string, transaction: string, rebate = false) {
  const remainder = date.normalize('NFKC')
    .replace(/(?:^|[^\d])(?:20\d\d[-/.年]\d{1,2}[-/.月]\d{1,2}日?|\d{1,2}[-/.]\d{1,2}[-/.](?:20)?\d\d)(?!\d)/gu, ' ')
    .replace(/\b\d{1,2}:\d\d(?::\d\d)?\b/gu, ' ')
  const typeOnly = methodLines(transaction).filter(line => !methodOnly.test(line) && !(rebate && cashbackHeading(line)))
  const text = [remainder, status, ...typeOnly].join('\n').normalize('NFKC')
  return reference.test(text) || other.test(text) || /\b(?:RM|MYR|USD|SGD)\s*[\d+−-]|[\d][.,]\d|[$€£¥]/iu.test(text) ||
    /\d/u.test(status + transaction)
}

export function nonPrincipalContext(text: string) {
  // An expense quote cannot be disambiguated by borrowing a fee or reference.
  return reference.test(text) || /\b(?:fees?|cashback|cash back|reference(?: number)?|caj)\b|手续费|手續費|返[现現]|参考号|參考號/iu.test(text)
}

export function walletContext(text: string, direction: 'transfer' | 'refund' | 'cashback', amount: number | null) {
  let anchor = false, conflict = false
  const rest: string[] = []
  for (const line of methodLines(text)) {
    if (methodOnly.test(line)) continue
    const description = line.replace(kind, '').trim()
    if (direction === 'cashback' && cashback.test(description)) {
      anchor = true
      continue
    }
    if (direction === 'transfer' ? transfer.test(description) : direction === 'refund' && refund.test(description)) anchor = true
    if (/\d/u.test(line)) {
      // Only a separately labelled, different fee/balance can be set aside.
      // Never subtract it or infer the principal from the ordering of numbers.
      const secondary = /^([^\d:|]+?)\s*[:|]?\s*(?:RM|MYR)?\s*((?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?)$/iu.exec(line)
      if (secondary && (balance.test(secondary[1]) || fee.test(secondary[1]))) {
        const n = parseRinggitToSen(secondary[2].replaceAll(',', ''))
        if ((n !== null || /^0(?:\.0{1,2})?$/u.test(secondary[2])) && n !== amount) continue
      }
      conflict = true
    }
    if (reference.test(line) || other.test(line) || cashbackWord.test(line)) conflict = true
    rest.push(line)
  }
  return { anchor, conflict, remaining: rest.join('\n') }
}

// The caller also checks one valid currency and an exact integer-hundredths
// match. Restrict the extra standalone path to a contiguous printed money token.
export function standaloneMoney(text: string, symbol: string) {
  const marker = text.replace(symbol, '#').replace(/\s*#\s*/gu, '#')
  return !text.includes('#') && /^(?:(?:[+−-]?\s*#|#[+−-]?\s*)\d[\d,.]*|[+−-]?\s*\d[\d,.]*#)$/u.test(marker)
}

export function successLabel(text: string, statusQuote = '') {
  if (/^(?:success(?:ful)?|completed|berjaya|成功|已成功|交易成功)$/iu.test(statusQuote.trim())) return true
  // Keep a two-line status label inside its original fragment. Never stitch
  // the end of a status quote to the first unrelated word of another field.
  const quote = statusQuote.normalize('NFKC').trim().replace(/\s*\n\s*/u, ' ')
  return [quote, ...methodLines(text)].some(line =>
    /^(?:(?:transaction )?status|状态|狀態|交易状态|交易狀態|status transaksi)\s*[:|]?\s*(?:success(?:ful)?|completed|berjaya|成功|已成功|交易成功)$/iu.test(line))
}
