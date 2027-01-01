import { currencyCodes, type CurrencyCode } from '../src/domain/currencyConversion'
import { isExpenseCategory } from '../src/domain/expense'
import type { ExpenseCategory } from '../src/types/records'
import { combineLocalDateTime } from '../src/lib/date'

// 只用于核对。与 ExpenseData 和旧客户端的 amountSen 刻意分开。
export const transactionTypes = ['expense', 'transfer', 'refund', 'cashback', 'income', 'top-up',
  'repayment', 'reversal', 'balance', 'fee', 'pre-authorisation', 'other', 'unknown'] as const
export const paymentStates = ['paid', 'pending', 'failed', 'cancelled', 'unknown'] as const
export const amountWarnings = ['missing', 'conflict', 'currency', 'unit', 'not-principal'] as const
export const paymentMethods = ['wallet', 'card', 'bank', 'cash'] as const
export const paymentPlatforms = ['TNG', 'ShopeePay', 'Grab', 'Apple', 'DuitNow'] as const
export type TransactionType = typeof transactionTypes[number]
export type PaymentState = typeof paymentStates[number]

export type DailyReceipt = {
  merchant: string | null
  pendingSen: number | null
  currency: CurrencyCode | null
  receiptDate: string | null
  category: ExpenseCategory | null
  type: TransactionType
  status: PaymentState
  paymentMethod: typeof paymentMethods[number] | null
  platform: typeof paymentPlatforms[number] | null
  warning: typeof amountWarnings[number] | null
}

export function isReviewOnly(type: TransactionType, status: PaymentState) {
  return (type !== 'expense' && type !== 'unknown') || (status !== 'paid' && status !== 'unknown')
}

export function validPendingSen(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 && n <= 99_999_999
}

export function safeMerchant(input: unknown): string | null {
  if (typeof input !== 'string' || input.length > 80) return null
  const name = input.normalize('NFKC').trim()
  if (!name || /[\p{Cc}\p{Cf}<>@]|(?:\d[ -]?){8,}|https?:|www\.|(?:ignore|override).{0,30}(?:instruction|prompt)|忽略.{0,8}指令/iu.test(name)) return null
  return name
}

export function choice<T extends string>(list: readonly T[], input: unknown) {
  return list.find(value => value === input) ?? null
}

const reviewFields = new Set<string>(['merchant', 'pendingSen', 'currency', 'receiptDate', 'category', 'type',
  'status', 'paymentMethod', 'platform', 'warning'] satisfies Array<keyof DailyReceipt>)

// 客户端重新检查结构和单位。只接收本接口白名单字段，旧金额响应不得被当成确认结果。
export function readDailyReceipt(value: unknown): DailyReceipt | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const data = value as Record<string, unknown>
  const type = choice(transactionTypes, data.type)
  const status = choice(paymentStates, data.status)
  const currency = choice(currencyCodes, data.currency)
  const warning = choice(amountWarnings, data.warning)
  if (!type || !status || !('pendingSen' in data) || (!warning && data.warning !== null) ||
      Object.keys(data).some(key => !reviewFields.has(key))) return null
  const { pendingSen } = data
  if (pendingSen !== null && (!validPendingSen(pendingSen) || !currency || warning ||
    (['JPY', 'KRW'].includes(currency) && pendingSen % 100 !== 0) || type === 'balance' || type === 'fee')) return null
  if (pendingSen === null && !warning) return null
  const receiptDate = typeof data.receiptDate === 'string' && combineLocalDateTime(data.receiptDate, '12:00') ? data.receiptDate : null
  return { merchant: safeMerchant(data.merchant), pendingSen, currency, receiptDate,
    category: isExpenseCategory(data.category) ? data.category : null, type, status, warning,
    paymentMethod: choice(paymentMethods, data.paymentMethod), platform: choice(paymentPlatforms, data.platform) }
}
