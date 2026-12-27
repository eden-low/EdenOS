import { mayFallback, type ImageExecution, type ModelCallOptions } from './imageAiExecution'
import { detectCurrency, amountFromEvidence } from '../src/domain/currencyConversion'
import { combineLocalDateTime } from '../src/lib/date'
import { parseRinggitToSen } from '../src/lib/format'
import type { ReceiptExtractionResponse } from '../src/types/receipt'
import type { ExpenseCategory } from '../src/types/records'
import { receiptCategory } from './receiptCategory'

export interface ReceiptExtractionInput {
  image: Uint8Array
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp'
}

export interface ReceiptExtractionProvider {
  extract(input: ReceiptExtractionInput, model: string, options?: ModelCallOptions): Promise<unknown>
}

export interface ValidatedReceiptExtraction {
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

const blank: ValidatedReceiptExtraction = {
  merchant: null, amountSen: null, receiptDate: null, category: null,
  amountIssue: 'missing', usableAmount: false, schemaValid: false,
}

const genericMerchant = /^(?:receipt|tax invoice|invoice|thank you|total|grand total)$/i
const evidenceAmount = /(?:RM\s*)?(\d[\d,]*(?:\.\d{1,2})?)/gi

function validDate(value: string): boolean {
  return combineLocalDateTime(value, '12:00') !== null
}

function evidenceMatches(evidence: string, amountSen: number): boolean {
  if (/\b(?:subtotal|tax|sst|change|cash|discount)\b/i.test(evidence)) return false
  const matches = [...evidence.matchAll(evidenceAmount)]
    .map((match) => parseRinggitToSen(match[1].replaceAll(',', '')))
    .filter((amount): amount is number => amount !== null)
  return matches.length === 0 || (matches.length === 1 && matches[0] === amountSen)
}

export function validateReceiptExtraction(value: unknown): ValidatedReceiptExtraction {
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

  let receiptDate: string | null = null
  if (fields.receiptDate === null) {
    // The form supplies its normal local date default.
  } else if (typeof fields.receiptDate === 'string' && validDate(fields.receiptDate)) {
    receiptDate = fields.receiptDate
  } else schemaValid = false

  const purchaseContext = fields.purchaseContext === null || fields.purchaseContext === undefined
    ? null : typeof fields.purchaseContext === 'string' && fields.purchaseContext.length <= 120
      ? fields.purchaseContext : null
  if (fields.purchaseContext !== null && fields.purchaseContext !== undefined && purchaseContext === null) schemaValid = false
  const category = receiptCategory(merchant, purchaseContext, fields.category)

  if (fields.dateEvidence !== null &&
      (typeof fields.dateEvidence !== 'string' || fields.dateEvidence.length > 120)) schemaValid = false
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

  let amountIssue: 'missing' | 'ambiguous' | null = ambiguous ? 'ambiguous' : 'missing'
  if (amountSen !== null && !ambiguous) {
    if (typeof fields.amountEvidence === 'string' &&
        !evidenceMatches(fields.amountEvidence, amountSen)) {
      amountSen = null
      amountIssue = 'ambiguous'
      schemaValid = false
    } else amountIssue = null
  } else amountSen = null

  const currency = typeof fields.amountEvidence === 'string' ? detectCurrency(fields.amountEvidence) : null
  const originalAmount = currency && currency !== 'MYR' && !ambiguous && typeof fields.amountEvidence === 'string'
    ? amountFromEvidence(fields.amountEvidence) : undefined
  return { ...(currency ? { currency } : {}), ...(originalAmount ? { originalAmount } : {}), merchant, amountSen, receiptDate, category, amountIssue,
    usableAmount: amountSen !== null && schemaValid, schemaValid }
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
  const result = validateReceiptExtraction(value)
  // SDK 已返回但正文损坏时，按已知结束结算，不把截断内容预填或误判为供应商仍在执行。
  if (!result.schemaValid || (!result.merchant && !result.amountSen && !result.receiptDate)) {
    throw new ReceiptExtractionUnavailableError()
  }
  return normalized(result, false)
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
