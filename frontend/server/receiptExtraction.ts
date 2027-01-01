import { mayFallback, type ImageExecution, type ModelCallOptions } from './imageAiExecution'
import { assessReceipt, ordinaryExpense, platformHeading, type BlankIssue, type ReceiptDecision } from '../shared/receiptDecision'
import { combineLocalDateTime } from '../src/lib/date'
import type { ReceiptExtractionResponse } from '../src/types/receipt'
import type { ExpenseCategory } from '../src/types/records'
import { receiptCategory } from './receiptCategory'
import type { ValidationAmount } from '../shared/validationWindow'
import { staging } from './imageAiBuildFeatures'

export interface ReceiptExtractionInput {
  image: Uint8Array
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp'
}

export interface ReceiptExtractionProvider {
  extract(input: ReceiptExtractionInput, model: string, options?: ModelCallOptions): Promise<unknown>
}

export interface ValidatedReceiptExtraction {
  diagnostics?: ReceiptExtractionResponse['diagnostics']
  decision?: ReceiptDecision
  currency?: string
  originalAmount?: string
  merchant: string | null
  amountSen: number | null
  receiptDate: string | null
  category: ExpenseCategory | null
  amountIssue: 'missing' | 'ambiguous' | null
  usableAmount: boolean
  schemaValid: boolean
}

export type ReceiptExtractionResult = ReceiptExtractionResponse

// A local object identity, never a response flag, client claim or durable receipt field.
export function takeValidationAmount(response: unknown) { return staging?.takeAmount(response) }

const blankResults = new WeakMap<object, BlankIssue>()
export function blankIssueFor(result: unknown) {
  return typeof result === 'object' && result !== null ? blankResults.get(result) : undefined
}

const blank: ValidatedReceiptExtraction = {
  merchant: null, amountSen: null, receiptDate: null, category: null,
  amountIssue: 'missing', usableAmount: false, schemaValid: false,
}

const genericMerchant = /^(?:receipt|tax invoice|invoice|thank you|total|grand total|unknown|unavailable|unknown merchant|n\/?a|merchant|商户|商戶|未知)$/i

function validDate(value: string): boolean {
  return combineLocalDateTime(value, '12:00') !== null
}


// Only compare complete printed dates. Never invent one from an order number or a partial day.
function contradictsDate(date: string, evidence: string) {
  const value = evidence.normalize('NFKC')
  const iso = /(?:^|[^\d])(20\d\d)[-/.年](\d{1,2})[-/.月](\d{1,2})(?!\d)/u.exec(value)
  const local = /(?:^|[^\d])(\d{1,2})[-/.](\d{1,2})[-/.](20\d\d)(?!\d)/u.exec(value)
  const parts = iso ? iso.slice(1) : local && [local[3], local[2], local[1]]
  return parts && parts.map(v => v.padStart(2, '0')).join('-') !== date
}

export function validateReceiptExtraction(value: unknown, audit?: Pick<ValidationAmount, 'detail'>): ValidatedReceiptExtraction {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...blank }
  const fields = value as Record<string, unknown>
  let schemaValid = true

  let merchant: string | null = null
  if (fields.merchant === null) {
    // An unknown merchant is a valid partial result.
  } else if (typeof fields.merchant === 'string') {
    const trimmed = fields.merchant.trim()
    if (trimmed.length > 80) schemaValid = false
    else if (trimmed && !genericMerchant.test(trimmed)) merchant = trimmed
  } else schemaValid = false

  let dateIssue = false
  let receiptDate: string | null = null
  if (fields.receiptDate === null) {
    // The form supplies its normal local date default.
  } else if (typeof fields.receiptDate === 'string' && validDate(fields.receiptDate)) {
    if (typeof fields.dateEvidence === 'string' && fields.dateEvidence.length <= 120 &&
      contradictsDate(fields.receiptDate, fields.dateEvidence)) dateIssue = true
    else receiptDate = fields.receiptDate
  } else dateIssue = true

  const purchaseContext = fields.purchaseContext === null || fields.purchaseContext === undefined
    ? null : typeof fields.purchaseContext === 'string' && fields.purchaseContext.length <= 120
      ? fields.purchaseContext : null
  if (fields.purchaseContext !== null && fields.purchaseContext !== undefined && purchaseContext === null) schemaValid = false
  const quote = (value: unknown, limit: number) => {
    if (value === null || value === undefined) return ''
    if (typeof value === 'string' && value.length <= limit) return value.trim()
    schemaValid = false
    return ''
  }
  const transaction = quote(fields.transactionEvidence, 80)
  const status = quote(fields.statusEvidence, 48)
  const category = receiptCategory(merchant, [purchaseContext, transaction].filter(Boolean).join('\n'), fields.category)

  if (fields.dateEvidence !== null &&
      (typeof fields.dateEvidence !== 'string' || fields.dateEvidence.length > 120)) dateIssue = true
  if (fields.amountEvidence !== null &&
      (typeof fields.amountEvidence !== 'string' || fields.amountEvidence.length > 120)) schemaValid = false

  const ambiguous = fields.ambiguousAmount === true
  if (typeof fields.ambiguousAmount !== 'boolean') schemaValid = false
  let amountSen: number | null = null
  if (fields.amountSen === null) {
    // A missing amount stays empty for the user to fill in.
  } else if (typeof fields.amountSen === 'number' && Number.isSafeInteger(fields.amountSen) &&
      fields.amountSen > 0) {
    amountSen = fields.amountSen
  } else schemaValid = false

  const line = typeof fields.amountEvidence === 'string' && fields.amountEvidence.length <= 120 ? fields.amountEvidence : ''
  const date = quote(fields.dateEvidence, 120)
  const context = [purchaseContext, date].filter(Boolean).join('\n')
  const assessment = assessReceipt(merchant, context, line, amountSen, ambiguous || !schemaValid,
    { transaction, status, date, purchase: purchaseContext ?? '' })
  // Optional currency metadata may veto the printed unit, never supply a missing unit.
  if (fields.currency != null && assessment.currency && (typeof fields.currency !== 'string' ||
      fields.currency.trim().toUpperCase().replace(/^RM$/, 'MYR') !== assessment.currency)) {
    assessment.currency = null
    assessment.currencyConflict = true
    assessment.decision.evidence = 'conflict'
    delete assessment.decision.reviewSen
    assessment.manualConfirmationRequired = false
    assessment.detail = 'currency-conflict'
  }
  if (audit) audit.detail = !schemaValid ? 'schema-invalid' : assessment.detail
  if (dateIssue) {
    schemaValid = false
    if (assessment.decision.reviewSen) assessment.decision.evidence = 'review'
    assessment.manualConfirmationRequired = false
  }
  const { decision, currency, digits, modelCurrencyPresent, finalAmountEvidencePresent, directionConflict,
    currencyConflict, manualConfirmationRequired } = assessment
  const modelAmountPresent = fields.amountSen != null
  if (merchant && platformHeading.test(merchant)) merchant = null
  if (!ordinaryExpense(decision, amountSen)) amountSen = null
  const amountIssue = amountSen ? null : decision.evidence === 'missing' ? 'missing' : 'ambiguous'
  const originalAmount = amountSen && currency && currency !== 'MYR' ? digits : undefined
  const diagnostics: ReceiptExtractionResponse['diagnostics'] = {
    modelAmountPresent, modelCurrencyPresent, finalAmountEvidencePresent,
    paymentStatusDetected: decision.status, serverReviewAmountPresent: !!decision.reviewSen,
    directionConflict, currencyConflict, manualConfirmationRequired,
    amountRejectedReason: amountSen ? 'none' : currencyConflict ? 'currency-conflict' :
      !modelAmountPresent ? 'model-missing' : decision.evidence === 'missing' ? 'evidence-missing' :
      decision.evidence === 'conflict' ? 'evidence-conflict' : decision.evidence === 'unsafe' ? 'unsafe-line' :
      manualConfirmationRequired ? 'confirm-payment' : ['pending', 'failed', 'cancelled'].includes(decision.status)
        ? 'payment-state' : decision.direction !== 'expense' ? 'direction' : 'review-only',
  }
  const validated: ValidatedReceiptExtraction = { diagnostics, decision, ...(currency ? { currency } : {}), ...(originalAmount ? { originalAmount } : {}), merchant, amountSen, receiptDate,
    category: decision.direction === 'expense' || decision.direction === 'unknown' ? category : null, amountIssue,
    usableAmount: amountSen !== null && schemaValid, schemaValid }
  if (assessment.blankIssue && schemaValid && !ambiguous && !amountSen && !decision.reviewSen) {
    blankResults.set(validated, assessment.blankIssue)
  }
  return validated
}

export interface ReceiptModelConfig {
  primary: string
  fallback: string
}

export function receiptModelConfig(env: NodeJS.ProcessEnv): ReceiptModelConfig {
  return {
    primary: env.RECEIPT_GEMINI_PRIMARY_MODEL?.trim() || 'gemini-3.6-flash',
    fallback: env.RECEIPT_GEMINI_FALLBACK_MODEL?.trim() || 'gemini-2.5-flash',
  }
}

export const isRecoverableProviderError = mayFallback

function normalized(value: ValidatedReceiptExtraction, fallbackUsed: boolean): ReceiptExtractionResult {
  return { ...(value.currency ? { currency: value.currency } : {}), ...(value.originalAmount ? { originalAmount: value.originalAmount } : {}), merchant: value.merchant, amountSen: value.amountSen, receiptDate: value.receiptDate,
    category: value.category, amountIssue: value.amountIssue, fallbackUsed }
}

/** Hybrid 的云端尝试必须持有许可。失败后交给本机，禁止隐式切换到第二个模型。 */
export async function extractSingleReceipt(
  provider: ReceiptExtractionProvider, input: ReceiptExtractionInput, model: string, execution: ImageExecution,
): Promise<ReceiptExtractionResult> {
  const value = await execution.attempt(model, (options) => provider.extract(input, model, options))
  const audit: Pick<ValidationAmount, 'detail'> | undefined = execution.validationAmounts ? {} : undefined
  const result = validateReceiptExtraction(value, audit)
  // SDK 已返回但正文损坏时，按已知结束结算，不把截断内容预填或误判为供应商仍在执行。
  const diagnose = execution.validationAmounts === true && value !== null && typeof value === 'object' &&
    !Array.isArray(value) && Object.hasOwn(value, 'amountSen')
  if (!result.merchant && !result.amountSen && !result.receiptDate && !result.decision?.reviewSen &&
    !(diagnose && result.schemaValid)) {
    throw new ReceiptExtractionUnavailableError()
  }
  const response = { ...normalized(result, false), decision: result.decision, diagnostics: result.diagnostics }
  const blankIssue = blankIssueFor(result)
  if (blankIssue) blankResults.set(response, blankIssue)
  if (diagnose && 'amountSen' in value) staging?.recordAmount(response, value.amountSen, audit?.detail)
  return response
}

export async function extractReceipt(
  provider: ReceiptExtractionProvider,
  input: ReceiptExtractionInput,
  models: ReceiptModelConfig,
  execution?: ImageExecution,
): Promise<ReceiptExtractionResult> {
  const invoke = (model: string) => execution
    ? execution.attempt(model, (options) => provider.extract(input, model, options))
    : provider.extract(input, model)
  try {
    return normalized(validateReceiptExtraction(await invoke(models.primary)), false)
  } catch (error) {
    if (!isRecoverableProviderError(error)) throw error
    const details = error as { status?: unknown; code?: unknown }
    console.warn('Receipt extraction switching to fallback model', {
      status: typeof details.status === 'number' ? details.status : undefined,
      code: typeof details.code === 'string' && /^[A-Z_]{1,40}$/.test(details.code) ? details.code : undefined,
    })
  }

  try {
    return normalized(validateReceiptExtraction(await invoke(models.fallback)), true)
  } catch (error) {
    if (!isRecoverableProviderError(error)) throw error
    throw new ReceiptExtractionUnavailableError()
  }
}

export class ReceiptExtractionUnavailableError extends Error {}
