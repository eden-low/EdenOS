import { assessReceipt, paymentRisks } from '../../shared/receiptDecision'
import { cashbackHeading, splitCashbackLine, successLabel } from '../../shared/walletEvidence'
import { PaddleStageError, type PaddleFailureDiagnostic } from './paddleWorkerClient.mjs'
import { enhancementReasons, localErrorStage, preparedPaddle, type LocalErrorStage, type LocalFallback } from './localReceiptMode'
import { ocrAssetBase } from './ocrAssetBase'
import { combineLocalDateTime, toLocalTimeInput } from '../lib/date'
import type { ReceiptCandidate } from '../types/receipt'
import type { LocalEngine, OcrLine } from './geometry'
import { transactionContext } from './transaction'

import { hasBalanceSummary, hasCurrencyToken, isChargedAmount, moneyDisagrees, needsPaymentProof, paymentCandidates, paymentMoney, paymentStatus } from './paymentEvidence'
import { ambiguousPaymentInk } from './paymentInk'
import { receiptLayout, retailSettlement } from './retailEvidence'

const months = 'JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split(' ')

function dateFrom(lines: OcrLine[], terminal = false) {
  const possible = new Map<string, string | undefined>()
  for (const row of lines) {
    // A terminal's compact date has a fixed day field. Interpret a leading
    // OCR letter O as zero only in that field and only before a named month.
    const text = terminal ? row.text.replace(/^O(?=\d[A-Z]{3}(?:20)?\d{2}\b)/iu, '0') : row.text
    const iso = /\b(20\d{2})[-/.年]\s*(\d{1,2})[-/.月]\s*(\d{1,2})(?:日|\b)/u.exec(text)
    const local = /(?:^|\b)(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2}|\d{2})(?!\d)/u.exec(text)
    const named = /\b(\d{1,2})[\s-]*([A-Z]{3,9}|0CT)[\s-]*(20\d{2}|\d{2})(?!\d)/i.exec(text)
    const match = iso ?? local ?? named
    const month = named && (({ MEI: 'MAY', OGOS: 'AUG', OKT: 'OCT', '0CT': 'OCT', DIS: 'DEC' } as Record<string,string>)[named[2].toUpperCase()] ?? named[2].toUpperCase().slice(0, 3))
    const [year, m, d] = iso ? iso.slice(1) : local ? [local[3],local[2],local[1]] : named
      ? [named[3],String(months.indexOf(month || '')+1),named[1]] : []
    if (!match || !year || !m || !d) continue
    // Two-digit years are allowed only in an anchored date field, never within a reference or product line.
    if (year.length === 2 && text.slice(0,match.index).trim() &&
      !/^(?:date|tarikh|日期)\s*[:：]?\s*$/iu.test(text.slice(0,match.index).trim())) continue
    const date = [year.length === 2 ? '20' + year : year, m.padStart(2, '0'), d.padStart(2, '0')].join('-')
    if (!combineLocalDateTime(date, '12:00')) continue
    const clock = /^\s*(?:[,|/-]\s*)?(?:TIME\s*[:：]?\s*)?(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?\b/iu.exec(text.slice(match.index + match[0].length))
    const hour = clock ? +clock[1] : 24
    const period = clock?.[3]?.toLowerCase()
    const time = clock && +clock[2] < 60 && (period ? hour >= 1 && hour <= 12 : hour <= 23) ?
      String(period ? hour % 12 + (period === 'pm' ? 12 : 0) : hour).padStart(2, '0') + ':' + clock[2] : undefined
    possible.set(date, possible.get(date) ?? time)
  }
  return possible.size === 1 ? [...possible][0] : undefined
}

type WithheldReason = 'risk-blocked' | 'payment-proof-missing' | 'arithmetic-or-amount-conflict' |
  'engine-conflict' | 'no-money-digits' | 'amount-label-missing' | 'currency-missing' | 'amount-candidate-missing' |
  'low-confidence' | 'date-missing' | 'merchant-missing'

export interface ReceiptFieldDiagnostics {
  dateRecognized: boolean
  currencyDetected: boolean
  moneyDigits: boolean
  amountCandidateFound: boolean
  paymentEvidenceFound: boolean
  electronicDocument?: true
  posOperation?: 'sale' | 'void' | 'refund' | 'reversal' | 'declined'
  arithmetic: 'checked' | 'conflict' | 'not-checked'
  engineAgreement: 'not-checked' | 'agree' | 'conflict' | 'inconclusive'
  withheldReason?: WithheldReason
}

// A standalone wallet credit is never found by the purchase-total detector.
// Require the same strict evidence as the cloud worksheet, including a single
// printed currency amount and no competing reference, points or balance.
function localCashback(lines: OcrLine[]) {
  const headers = lines.filter(line => cashbackHeading(line.text))
  const dates = /^(?:(?:date|tarikh|日期)\s*[:：]?\s*)?(?:20\d\d[-/.]\d\d?[-/.]\d\d?|\d\d?[-/.]\d\d?[-/.]20\d\d)$/iu
  const values = lines.flatMap(line => {
    const split = splitCashbackLine(line.text)
    if (!split) return []
    const money = paymentMoney(split.value)
    return money ? [{ line, money }] : []
  })
  if (values.length !== 1) return []
  const { line, money } = values[0]
  const rest = lines.filter(row => row !== line && !dates.test(row.text)).map(row => row.text).join('\n')
  const { decision } = assessReceipt(null, rest, line.text, money.amount, false)
  const valid = decision.direction === 'cashback' && decision.reviewSen === money.amount
  return [{ result: valid ? money : null, confidence: Math.min(line.score, ...headers.map(h => h.score)),
    line, evidence: 'wallet cashback' }]
}

export function parseLocalReceipt(input: OcrLine[], engine: 'tess' | 'paddle') {
  const lines = input.map(line => ({ ...line, text: line.text.normalize('NFKC').replace(/\s+/gu, ' ').trim() })).filter(line => line.text)
  const context = transactionContext(lines)
  const layout = receiptLayout(lines)
  const threshold = engine === 'tess' ? .84 : .87
  const retail = layout ? retailSettlement(lines, layout, threshold) : undefined
  if (retail?.method) context.paymentMethod = retail.method
  const state = paymentStatus(lines, context)
  const cashback = context.direction === 'cashback'
  // Supplement layout-specific rules for explicit transaction headings only.
  // Footer policies, change/tender lines and loyalty balances are not transaction headings.
  const captions = lines.filter(line => !/refund policy|return policy|no refunds?|non.refundable|cash received|退货政策|退貨政策/iu.test(line.text))
    .map(line => line.text).filter(text => !/^(?:failed|失败|失敗)$/iu.test(text) && /^(?:(?:payment|order|transaction|status|duitnow|grab)\s*[:：]?\s*)?(?:reversal|reversed|refund(?:ed)?|transfer|top[ -]?up|repayment|income|salary|cancelled|canceled|pending|failed|not paid|unpaid)\b|^(?:支付|交易|订单|訂單)?(?:待支付|待付款|失败|失敗|已取消|取消|冲正|沖正|退款|转账|轉帳|充值|还款|還款|收入)/iu.test(text))
  for (const { text } of lines) {
    if (/^(?:(?:payment|transaction|order)(?: status)?\s*[:：]?\s*(?:not |in progress|processing|declined|unsuccessful|awaiting|unpaid|incomplete|rejected|cancel|pending|failed)|(?:支付|付款|交易|订单|訂單)(?:状态|狀態)?\s*[:：]?\s*(?:尚未|仍未|未|待|处理中|處理中|已取消|失败|失敗)|(?:尚未|仍未|未|等待)(?:付款|支付|扣款)|(?:[转轉][账帳帐]|汇款|匯款|退回款项|退回款項)|belum (?:di)?bayar|tidak berjaya)/iu.test(text)) captions.push(text)
  }
  const risk = paymentRisks(cashback ? lines.map(line => line.text).join('\n') : captions.join('\n'))
  const riskBlocked = risk.direction !== undefined && ['expense', 'unknown'].includes(context.direction)
  const posBlocked = layout?.kind === 'pos' && (['void','reversal','declined'].includes(layout.operation) ||
    lines.some(line => line.score >= .83 && /^response code\s*[:：]?\s*(?!00\b)\d{2}\b/iu.test(line.text)))
  const settlementStatus = posBlocked || risk.status === 'cancelled' || risk.status === 'failed' ? 'failed' :
    risk.status === 'pending' ? 'pending' : cashback && state.status === 'unknown' &&
      lines.some(line => line.score >= threshold && successLabel(line.text)) ? 'completed' : state.status
  const settlementUncertain = state.uncertain || riskBlocked
  const blocked = settlementStatus === 'failed' || settlementStatus === 'pending' || settlementUncertain
  const candidates = cashback ? localCashback(lines) : retail?.candidates ?? paymentCandidates(lines, context, settlementStatus)
  const winner = candidates.filter(item => item.result).sort((a, b) => b.confidence - a.confidence)[0]
  const value = winner?.result
  const values = candidates.flatMap(item => item.result ? [item.result] : [])
  const dispute = Boolean(retail?.conflict) || values.some((first, i) => values.slice(i + 1).some(second => moneyDisagrees(first, second)))
  const conflict = dispute || candidates.some(item => !item.result)
  const signConflict = value?.sign === 'minus' && context.direction === 'expense' && settlementStatus !== 'completed' ||
    value?.sign === 'plus' && (context.direction === 'expense' || context.transferSide === 'outgoing') ||
    value?.sign === 'minus' && (['refund', 'income', 'cashback'].includes(context.direction) || context.transferSide === 'incoming')
  const [date, receiptTime] = dateFrom(lines, layout?.kind === 'pos') ?? []
  const adjustment = (pattern: RegExp, deduction = false) => {
    const matches = lines.filter(line => line.score >= .74 && pattern.test(line.text)).map(line => {
      const text = line.text.replace(pattern, '').replace(/^[:：]\s*/u, '')
      return paymentMoney(deduction ? text.replace(/^[-−]\s*/u, '').replace(/^\(([^()]+)\)$/u, '$1') : text)
    })
    return matches.length === 1 && matches[0]?.currency === value?.currency ? matches[0]?.amount : undefined
  }
  const subtotal = adjustment(/^(?:SUBTOTAL|SUBJUMLAH|小计|小計)\s*/iu)
  const discount = adjustment(/^(?:DISCOUNT|DISKAUN|折扣)(?=$|[\s:：-])\s*/iu, true)
  const tax = adjustment(/^(?:TAX|SST|GST|VAT|CUKAI|税额|稅額)\s*/iu)
  const cash = adjustment(/^(?:CASH(?:\s+RECEIVED)?|TUNAI|现金|現金)\s*/iu)
  const change = adjustment(/^(?:CHANGE|BAKI|找零)\s*/iu)
  const arithmeticConflict = !retail && (cash !== undefined && change !== undefined && cash - change !== value?.amount ||
    subtotal !== undefined && discount !== undefined && tax !== undefined &&
    subtotal - discount !== value?.amount && subtotal - discount + tax !== value?.amount)
  const balanceOnly = !value && hasBalanceSummary(lines)
  const explicitPaymentEvidence = !balanceOnly && (retail?.paid || settlementStatus === 'completed' || candidates.some(item =>
    item.result && item.confidence >= threshold && isChargedAmount(item.evidence)))
  if (context.electronicPayment && context.direction === 'unknown' && !context.directionAmbiguous &&
      context.merchant && value && value.sign !== 'plus' && explicitPaymentEvidence && !blocked) {
    context.direction = 'expense'
  }
  const settlementNeedsReview = Boolean(retail?.hold || retail?.conflict) || balanceOnly || settlementUncertain || !explicitPaymentEvidence &&
    needsPaymentProof(lines, context, candidates.map(item => item.evidence))
  const hasMerchant = Boolean(context.merchant || context.counterparty || context.platform !== 'receipt' && context.service !== 'unknown')
  const moneyDigits = lines.some(line => /\d[.,]\s*\d{2}(?!\d)/u.test(line.text))
  const currencyDetected = Boolean(retail?.currencyDetected || value || lines.some(line => hasCurrencyToken(line.text)))
  const amountCandidateFound = Boolean(retail?.amountCandidateFound || value)
  const reliableAmount = Boolean(value && value.amount > 0 && winner.confidence >= threshold &&
    !conflict && !arithmeticConflict && !context.directionAmbiguous && !blocked && !settlementNeedsReview && !signConflict &&
    (!context.electronicPayment || context.direction !== 'unknown'))
  // A high-confidence order total is useful on the worksheet only. It does not prove payment.
  const amountToVerify = value && winner.confidence >= threshold && !blocked && !conflict && !arithmeticConflict &&
    !layout && !signConflict && value.sign === 'unknown' && value.amount > 0 && !context.directionAmbiguous &&
    context.direction === 'expense' && settlementNeedsReview && settlementStatus === 'unknown' &&
    /^(?:总价|總價|final amount|grand total|total|合计|合計)$/iu.test(winner.evidence) && !hasBalanceSummary(lines)
    ? { amount: value.amount, currency: value.currency } : undefined
  const trusted = Boolean(reliableAmount && hasMerchant && date)
  const reviewAmount = !date && reliableAmount && value && context.direction === 'expense' ?
    { amount: value.amount, currency: value.currency } : undefined
  const withheldReason: WithheldReason | undefined = trusted ? undefined : blocked || context.directionAmbiguous || signConflict ? 'risk-blocked' :
    conflict && amountCandidateFound || arithmeticConflict ? 'arithmetic-or-amount-conflict' :
    balanceOnly ? 'payment-proof-missing' : !moneyDigits ? 'no-money-digits' :
    !(retail?.amountLabelFound || candidates.length) ? 'amount-label-missing' :
    !currencyDetected ? 'currency-missing' : settlementNeedsReview ? 'payment-proof-missing' : !value ? 'amount-candidate-missing' :
    winner.confidence < threshold ? 'low-confidence' : !date ? 'date-missing' : 'merchant-missing'
  const diagnostics: ReceiptFieldDiagnostics = { dateRecognized: Boolean(date), currencyDetected, moneyDigits, amountCandidateFound,
    paymentEvidenceFound: Boolean(explicitPaymentEvidence), electronicDocument: context.electronicPayment,
    posOperation: layout?.kind === 'pos' ? layout.operation : undefined,
    arithmetic: retail?.arithmetic ?? (arithmeticConflict ? 'conflict' : 'not-checked'),
    engineAgreement: 'not-checked', withheldReason }
  const candidate: ReceiptCandidate = {
    title: context.merchant ?? '', category: context.category,
    ...(trusted && value?.currency === 'MYR' ? { amountSen: context.direction === 'expense' ? value.amount : undefined, currency: 'MYR' } :
      trusted && value ? { currency: value.currency, originalAmount: (value.amount / 100).toFixed(2) } :
        { amountIssue: conflict || arithmeticConflict || context.directionAmbiguous || blocked || settlementNeedsReview || signConflict ? 'ambiguous' : 'missing' }),
    occurredAt: date ? combineLocalDateTime(date, receiptTime ?? toLocalTimeInput(new Date())) ?? undefined : undefined,
  }
  return {
    engine, context, candidate, risk, amountToVerify, receiptDate: date, receiptTime, diagnostics, reviewAmount, confidence: winner?.confidence ?? 0, crossChecked: false,
    settlementStatus, settlementNeedsReview, settlementUncertain, explicitPaymentEvidence,
    paymentConflict: dispute || arithmeticConflict || signConflict,
    amountEvidence: value && winner.confidence >= threshold ? value : undefined,
    confirmedAmount: trusted && value ? { amount: value.amount, currency: value.currency } : undefined, amountNeedsReview: !trusted,
    needsEnhancement: !trusted || context.serviceAmbiguous || !(context.merchant || context.counterparty) || !date ||
      (context.direction === 'expense' && !context.category),
  }
}
export type LocalReceipt = ReturnType<typeof parseLocalReceipt> & { localFallback?: LocalFallback; localErrorStage?: LocalErrorStage; localErrorDiagnostic?: PaddleFailureDiagnostic; engineDisagreement?: boolean }
export type ReceiptRuntimeState = { paddlePaused: boolean }

export function shouldCrossCheck(receipt: LocalReceipt) {
  return receipt.amountNeedsReview || receipt.context.serviceAmbiguous || !(receipt.context.merchant || receipt.context.counterparty) ||
    receipt.context.direction === 'unknown'
}

function withoutAmount(read: LocalReceipt, reason?: WithheldReason): LocalReceipt {
  const diagnostics = reason ? {...read.diagnostics, withheldReason: reason,
    arithmetic: reason === 'arithmetic-or-amount-conflict' ? 'conflict' as const : read.diagnostics.arithmetic,
    engineAgreement: reason === 'engine-conflict' ? 'conflict' as const : read.diagnostics.engineAgreement} : read.diagnostics
  return { ...read, diagnostics, amountToVerify: undefined, reviewAmount: undefined, confirmedAmount: undefined, amountNeedsReview: true, candidate: {
    ...read.candidate, amountSen: undefined, currency: undefined, originalAmount: undefined, amountIssue: 'ambiguous',
  } }
}

export function combineLocalReads(first: LocalReceipt, second: LocalReceipt, policy: 'dynamic' | 'cross-check' = 'dynamic'): LocalReceipt {
  const blocked = [first, second].find(read => read.settlementStatus === 'failed') ??
    [first, second].find(read => read.settlementStatus === 'pending') ??
    [first, second].find(read => read.settlementUncertain)
  if (blocked) return withoutAmount({ ...blocked, crossChecked: first.engine !== second.engine || blocked.crossChecked })
  const crossAmountConflict = first.amountEvidence && second.amountEvidence && moneyDisagrees(first.amountEvidence, second.amountEvidence)
  const evidenceConflicts = first.paymentConflict || second.paymentConflict || crossAmountConflict
  const left = first.confirmedAmount, right = second.confirmedAmount
  const amountAgrees = !!left && !!right && left.amount === right.amount && left.currency === right.currency
  const amountDisagrees = !!left && !!right && !amountAgrees
  const amountSource = !amountDisagrees ? left ? first : right ? second : undefined : undefined
  const merchant = (receipt: LocalReceipt) => receipt.context.merchant?.normalize('NFKC').toLowerCase()
  const comparableMerchants = Boolean(merchant(first) && merchant(second))
  const matchingMerchant = comparableMerchants && merchant(first) === merchant(second)
  const dateFirst = first.receiptDate, dateSecond = second.receiptDate
  const dateDisagrees = !!dateFirst && !!dateSecond && dateFirst !== dateSecond
  const sameReceipt = !amountDisagrees && !dateDisagrees && (!comparableMerchants || matchingMerchant) &&
    (amountAgrees || !!dateFirst && dateFirst === dateSecond && matchingMerchant)
  const refinement = (generic: LocalReceipt, specific: LocalReceipt) => sameReceipt &&
    generic.context.serviceAmbiguous && !specific.context.serviceAmbiguous &&
    !['receipt', 'unknown'].includes(specific.context.platform) &&
    (generic.context.direction === 'unknown' || generic.context.direction === specific.context.direction)
  const protectedKind = (receipt: LocalReceipt) => !['expense', 'unknown'].includes(receipt.context.direction)
  const quality = (receipt: LocalReceipt) => Number(!!receipt.context.merchant) + Number(!!receipt.candidate.occurredAt)
  let chosen: LocalReceipt
  if (protectedKind(first) !== protectedKind(second)) chosen = protectedKind(first) ? first : second
  else if (refinement(first, second)) chosen = second
  else if (refinement(second, first)) chosen = first
  else chosen = amountSource ?? (quality(second) > quality(first) ? second : first)

  const directions = [first.context.direction, second.context.direction]
  const directionConflict = first.context.directionAmbiguous || second.context.directionAmbiguous ||
    directions.includes('cashback') && directions[0] !== directions[1] ||
    directions[0] !== directions[1] && !directions.includes('unknown') && protectedKind(first) === protectedKind(second)
  const serviceConflict = first.context.service !== second.context.service &&
    !refinement(first, second) && !refinement(second, first) &&
    protectedKind(first) === protectedKind(second) &&
    (first.context.serviceAmbiguous && second.context.serviceAmbiguous ||
      !first.context.serviceAmbiguous && !second.context.serviceAmbiguous ||
      (first.context.serviceAmbiguous ? second : first) === chosen)
  const categoryConflict = !!first.context.category && !!second.context.category &&
    first.context.category !== second.context.category && !refinement(first, second) && !refinement(second, first)
  if (directionConflict || serviceConflict || categoryConflict) {
    chosen = { ...chosen, context: {
      ...chosen.context,
      direction: directionConflict ? 'unknown' : chosen.context.direction,
      directionAmbiguous: directionConflict,
      service: directionConflict || serviceConflict ? 'unknown' : chosen.context.service,
      serviceAmbiguous: directionConflict || serviceConflict || chosen.context.serviceAmbiguous,
      category: undefined,
    }, candidate: { ...chosen.candidate, category: undefined } }
  }
  chosen = { ...chosen, crossChecked: first.engine !== second.engine || chosen.crossChecked,
    diagnostics: { ...chosen.diagnostics, engineAgreement: amountAgrees ? 'agree' : 'inconclusive' } }
  const unresolvedSale = [first, second].some(read => read.settlementNeedsReview)
  const provedSale = [first, second].some(read => read.explicitPaymentEvidence && read.confirmedAmount)
  if (unresolvedSale && !provedSale) {
    const reason = crossAmountConflict ? 'engine-conflict' : evidenceConflicts ? 'arithmetic-or-amount-conflict' :
      chosen.diagnostics.withheldReason ?? 'payment-proof-missing'
    const review = withoutAmount({ ...chosen, settlementNeedsReview: true }, reason)
    if (!evidenceConflicts && !directionConflict && !dateDisagrees && (!comparableMerchants || matchingMerchant) &&
      first.amountToVerify && second.amountToVerify && first.amountToVerify.amount === second.amountToVerify.amount &&
      first.amountToVerify.currency === second.amountToVerify.currency) review.amountToVerify = first.amountToVerify
    return review
  }

  // 分开选择服务与金额。保护退款/转账的判断不能跳过金额和货币冲突。
  if (evidenceConflicts || directionConflict || amountDisagrees || policy === 'cross-check' && !amountAgrees ||
    !sameReceipt && !chosen.confirmedAmount && amountSource) return withoutAmount({
        ...chosen, settlementNeedsReview: chosen.settlementNeedsReview ||
          [first, second].some(read => read.paymentConflict && read.settlementNeedsReview),
      },
      directionConflict || amountDisagrees || crossAmountConflict ? 'engine-conflict' :
        evidenceConflicts ? 'arithmetic-or-amount-conflict' : undefined)
  if (!chosen.confirmedAmount && amountSource && sameReceipt) return {
    ...chosen, confirmedAmount: amountSource.confirmedAmount, amountNeedsReview: false,
    candidate: { ...chosen.candidate, amountSen: chosen.context.direction === 'expense' ? amountSource.candidate.amountSen : undefined,
      currency: amountSource.candidate.currency,
      originalAmount: amountSource.candidate.originalAmount, amountIssue: undefined },
    settlementNeedsReview: amountSource.settlementNeedsReview, explicitPaymentEvidence: amountSource.explicitPaymentEvidence,
    amountEvidence: amountSource.amountEvidence, confidence: amountSource.confidence,
  }
  return chosen
}
export function reconcileReceiptReview(first: LocalReceipt, second: LocalReceipt): LocalReceipt {
  const normalize = (value?: string) => value?.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim()
  const counterparties = [first, second].map(read => normalize(read.context.counterparty || read.context.merchant))
  const disagreement = (a?: string, b?: string) => Boolean(a && b && a !== b)
  const directionConflict = first.context.direction !== 'unknown' && second.context.direction !== 'unknown' &&
     first.context.direction !== second.context.direction
  const transferConflict = disagreement(first.context.transferSide, second.context.transferSide)
  const pair = combineLocalReads(first, second)
  if (directionConflict || transferConflict || disagreement(counterparties[0], counterparties[1]) ||
      disagreement(first.receiptDate, second.receiptDate) ||
      (pair.amountNeedsReview && Boolean(first.confirmedAmount && second.confirmedAmount))) {
    return { ...withoutAmount(pair, 'engine-conflict'), engineDisagreement: true }
  }
  if (pair.context.serviceAmbiguous && !first.context.serviceAmbiguous && !second.context.serviceAmbiguous) {
    return { ...pair, engineDisagreement: true }
  }
  return pair
}

function abortable<T>(promise: Promise<T>, signal: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

async function scan(blob: Blob, signal: AbortSignal, engineName: 'tess' | 'paddle') {
  const work = (async () => {
    let engine: LocalEngine | undefined
    let closing: Promise<void> | undefined
    const release = () => {
      if (engine) closing ??= Promise.resolve(engine.close())
      return closing
    }
    const cancel = () => { void release()?.catch(() => undefined) }
    signal.addEventListener('abort', cancel, { once: true })
    try {
      signal.throwIfAborted()
      if (engineName === 'paddle') {
        const { openPaddle } = await import('./ocr-paddle')
        signal.throwIfAborted()
        engine = await openPaddle(signal, ocrAssetBase())
      } else {
        const { openTesseract } = await import('./ocr-tesseract')
        signal.throwIfAborted()
        engine = await openTesseract(signal)
      }
      signal.throwIfAborted()
      const lines = await engine.read(blob)
      signal.throwIfAborted()
      const read = parseLocalReceipt(lines, engineName)
      const needsVisualReview = engineName === 'tess' && read.context.platform === 'receipt' &&
        read.context.direction === 'expense' && read.settlementStatus === 'unknown' && read.confirmedAmount &&
        await ambiguousPaymentInk(blob, lines, signal)
      signal.throwIfAborted()
      const { context, ...result } = needsVisualReview ? withoutAmount({
        ...read, settlementUncertain: true, settlementNeedsReview: true, needsEnhancement: true,
      }, 'risk-blocked') : read
      // 商户来源文字框只供当次解析使用，审阅阶段仅接收字段结果。
      const { merchantLine: _source, ...publicContext } = context
      return { ...result, context: publicContext }
    } finally {
      signal.removeEventListener('abort', cancel)
      await release()
    }
  })()
  return abortable(work, signal)
}

export async function recognizeLocalReceipt(
  blob: Blob, signal: AbortSignal, mode: 'tess' | 'auto' | 'cross-check' | 'lightweight' | 'smart' | 'enhanced',
  runtime?: ReceiptRuntimeState,
): Promise<LocalReceipt> {
  const first = await scan(blob, signal, 'tess')
  if (mode === 'tess' || mode === 'lightweight') return first
  const enhanced = mode === 'enhanced'
  if (!enhanced && !(mode === 'cross-check' ? shouldCrossCheck(first) : enhancementReasons(first).length)) return first
  const fallback = (reason: LocalFallback): LocalReceipt => ({
    ...(mode === 'cross-check' ? withoutAmount(first) : first), localFallback: reason,
  })
  if (!enhanced && runtime?.paddlePaused) return fallback('paddle-paused')
  if (!await preparedPaddle(signal)) {
    signal.throwIfAborted()
    return fallback('assets-missing')
  }
  try {
    const stronger = await scan(blob, signal, 'paddle')
    if (runtime) runtime.paddlePaused = false
    return mode === 'cross-check' ? combineLocalReads(first, stronger, 'cross-check') : reconcileReceiptReview(first, stronger)
  } catch (error) {
    signal.throwIfAborted()
    // Smart avoids repeat failures in the current capture. Enhanced is the explicit retry.
    if (runtime) runtime.paddlePaused = true
    return { ...fallback('paddle-unavailable'), localErrorStage: localErrorStage(error),
      localErrorDiagnostic: error instanceof PaddleStageError ? error.failure : undefined }
  }
}
