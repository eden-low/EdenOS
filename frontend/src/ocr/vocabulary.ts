export const platforms = ['unknown', 'receipt', 'grab', 'tng', 'shopee', 'duitnow', 'bank'] as const
export const services = ['unknown', 'retail', 'grabfood', 'grabcar', 'grabexpress', 'grabmart', 'grab-top-up', 'grab-refund', 'tng-parking', 'tng-toll', 'tng-payment', 'tng-transfer', 'duitnow-payment', 'shopee-shopping', 'shopeepay', 'spaylater-repayment', 'transfer', 'refund', 'top-up', 'repayment', 'cashback', 'reversal'] as const
export const directions = ['unknown', 'expense', 'income', 'transfer', 'top-up', 'refund', 'repayment', 'cashback', 'reversal'] as const
export type Platform = typeof platforms[number]
export type Service = typeof services[number]
export type Direction = typeof directions[number]
