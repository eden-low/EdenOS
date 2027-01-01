import type { ReceiptDiagnostics } from '../../shared/receiptDiagnostics'
import type { ReceiptDecision } from '../../shared/receiptDecision'
import type { ExpenseCategory } from './records'

export interface ReceiptExtractionResponse {
  diagnostics?: ReceiptDiagnostics
  validationProof?: string
  decision?: ReceiptDecision
  currency?: string
  originalAmount?: string
  merchant: string | null
  amountSen: number | null
  receiptDate: string | null
  category: ExpenseCategory | null
  amountIssue: 'missing' | 'ambiguous' | null
  fallbackUsed: boolean
}

export interface ReceiptCandidate {
  review?: import('../../shared/dailyReceipt').DailyReceipt
  diagnostics?: ReceiptDiagnostics & { clientAmountCleared?: boolean }
  validationProof?: string
  decision?: ReceiptDecision
  currency?: string
  originalAmount?: string
  title: string
  category?: ExpenseCategory
  amountSen?: number
  occurredAt?: string
  amountIssue?: 'missing' | 'ambiguous'
}
