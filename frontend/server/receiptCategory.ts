import { purchaseService } from '../shared/receiptDecision'
import { isExpenseCategory } from '../src/domain/expense'
import type { ExpenseCategory } from '../src/types/records'

const clues: Array<[ExpenseCategory, RegExp]> = [
  ['other', /\b(?:barber|barbershop|salon|haircut|hairdressing|hairdresser|hair trim|potong rambut)\b/i],
  ['shopping', /\b(?:clothing|headphones|electronics|shoes|apparel)\b|服装|服裝|耳机|耳機|电子产品|電子產品/i],
  ['health', /\b(?:pharmacy|chemist|clinic|hospital|medicine|medication|prescription|ubat|farmasi)\b|药房|藥房|诊所|診所/i],
  ['transport', /\b(?:petrol|fuel|gas station|service station|shell|petronas|petron|caltex|bhp|parking|toll)\b|停车费|停車費|加油站/i],
  ['food', /\b(?:restaurant|cafe|coffee shop|bakery|bistro|warung|mamak|grocer|grocery|groceries|supermarket|food court|meal|lunch|dinner|breakfast)\b|餐厅|餐廳|咖啡店|超市/i],
]

export function receiptCategory(merchant: string | null, purchaseContext: string | null, aiCategory: unknown): ExpenseCategory | null {
  const text = [merchant, purchaseContext].filter(Boolean).join(' ')
  const { service, platform } = purchaseService(text)
  if (service === 'GrabFood') return 'food'
  if (service === 'GrabCar') return 'transport'
  if (service === 'Apple Services') return null
  const matches = clues.filter(([, pattern]) => pattern.test(text)).map(([category]) => category)
  const unique = [...new Set(matches)]
  if (unique.length === 1) return unique[0]
  if (unique.length > 1) return null
  if (service === 'GrabMart') return 'food' // Groceries belong to Food in the current taxonomy.
  if (platform !== 'Unknown') return null
  return isExpenseCategory(aiCategory) ? aiCategory : null
}
