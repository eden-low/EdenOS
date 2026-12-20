import { describe, expect, it } from 'vitest'
import type { OcrLine } from './geometry'
import { parseLocalReceipt, reconcileReceiptReview } from './localReceipt'

function rows(...text: string[]): OcrLine[] {
  return text.map((value, index) => ({
    text: value, score: .97, regions: [{ text: value, score: .97, x: .12, y: .05 + index * .058, w: .50, h: .032 }],
  }))
}
const date = 'Date 2026-08-15'
const read = (...text: string[]) => parseLocalReceipt(rows(...text), 'tess')

describe('electronic payment evidence', () => {
  it('uses unbranded payment structure and joins adjacent currency, amount and status rows', () => {
    const source = ['Payment details', 'Merchant: Alder Kitchen', date, 'Payment Status', 'SUCCESSFUL', 'Total charged', 'RM', '19.24']
    const result = read(...source)
    expect(result.context).toMatchObject({ platform: 'unknown', direction: 'expense', merchant: 'Alder Kitchen' })
    expect(result.diagnostics).toMatchObject({ electronicDocument: true, paymentEvidenceFound: true, dateRecognized: true })
    expect(result.settlementStatus).toBe('completed')
    expect(result.confirmedAmount).toEqual({ currency: 'MYR', amount: 1924 })
  })

  it('does not consider a logo-free payment structure proof of actual payment', () => {
    const result = read('Payment details', 'Merchant: Alder Kitchen', date, 'Total RM 19.50', 'Order created')
    expect(result.context.platform).toBe('unknown')
    expect(result.diagnostics).toMatchObject({ electronicDocument: true, currencyDetected: true, amountCandidateFound: true,
      paymentEvidenceFound: false, withheldReason: 'payment-proof-missing' })
    expect(result.confirmedAmount).toBeUndefined()
    expect(result.reviewAmount).toBeUndefined()
  })

  it('uses a late standalone brand only with a corroborated electronic structure', () => {
    const late = read('Payment details', 'Restaurant: Pine Cafe', date, 'Food subtotal RM 14.50', 'Voucher -RM 2.00',
      'Platform fee RM 1.00', 'Delivery fee RM 2.00', 'Payment complete', 'GrabFood', 'Total charged RM 15.50')
    expect(late.context).toMatchObject({ platform: 'grab', service: 'grabfood' })
    expect(late.confirmedAmount?.amount).toBe(1550)
    const paper = read('BIRCH CAFE', date, 'Food', 'Drink', 'Soup', 'Tea', 'Coffee', 'Total RM 15.50', 'GrabFood')
    expect(paper.context.platform).toBe('receipt')
    const early = read('Shopee', 'Payment details', 'Merchant: Finch Shop', date, 'Tea', 'Green', 'Loose leaf', 'Payment complete',
      'GrabFood', 'Total charged RM 24.50')
    expect(early.context.platform).toBe('shopee')
  })

  it('keeps currency unknown when currency and numbers are distant or from different rows', () => {
    const source = rows('GrabMart', 'Payment details', 'Merchant: Cedar Market', date, 'Payment complete', 'Total charged', 'RM', '16.61')
    source[7].regions[0].y = .96
    const result = parseLocalReceipt(source, 'paddle')
    expect(result.diagnostics).toMatchObject({ moneyDigits: true, currencyDetected: true, amountCandidateFound: false })
    expect(result.confirmedAmount).toBeUndefined()
  })

  it('supports explicit Malay and Chinese labels without assuming MYR', () => {
    const malay = read('GrabMart', 'BUTIRAN PEMBAYARAN', 'Merchant: Birch Market', date, 'Pembayaran berjaya', 'Jumlah telah dibayar SGD 37.45')
    expect(malay.confirmedAmount).toEqual({ currency: 'SGD', amount: 3745 })
    const chinese = read('GrabFood', '支付详情', '商家: 梧桐茶室', date, '付款成功', '实付', '31.18', 'RM')
    expect(chinese.confirmedAmount).toEqual({ currency: 'MYR', amount: 3118 })
    expect(read('GrabFood', '支付详情', '商家: 梧桐茶室', date, '付款成功', '实付 31.18').confirmedAmount).toBeUndefined()
  })

  it('joins a recognized app’s existing charged labels even when no payment heading is present', () => {
    for (const [brand, label] of [['GrabCar', 'Total paid'], ['GrabMart', 'Jumlah dibayar'], ['Shopee', 'Amount paid']]) {
      const source = read(brand, 'Merchant: Alder Studio', date, 'Subtotal RM 74.34', label, 'RM', '70.34')
      expect(source.confirmedAmount).toEqual({currency: 'MYR', amount: 7034})
      expect(source.diagnostics.electronicDocument).toBe(true)
    }
    expect(read('GrabFood', date, 'Order summary', 'Total price', 'RM', '70.34').confirmedAmount).toBeUndefined()
  })

  it('separates a digital subscription price from an evidenced charge', () => {
    const quote = read('Apple Services', 'Subscription details', date, 'Monthly price RM 18.30', 'Total RM 18.30')
    expect(quote.confirmedAmount).toBeUndefined()
    expect(read('Subscription details', date, 'Monthly price RM 18.30', 'Total RM 18.30').confirmedAmount).toBeUndefined()
    const charged = read('Apple Services', 'Payment details', date, 'Subscription price RM 18.30', 'Charged to card RM 16.30', 'Charge completed')
    expect(charged.context).toMatchObject({ merchant: 'Apple Services', direction: 'expense' })
    expect(charged.confirmedAmount?.amount).toBe(1630)
    expect(charged.context.category).toBeUndefined()
  })

  it('requires payment proof for order total labels and leaves stronger disagreements unresolved', () => {
    expect(read('Shopee', 'Order summary', 'Seller: Arrow Store', date, 'Payment total RM 31.02').confirmedAmount).toBeUndefined()
    expect(read('Shopee', 'Order summary', 'Seller: Arrow Store', date, 'Order created', 'Successful',
      'Payment total RM 31.02').confirmedAmount).toBeUndefined()
    expect(read('GrabCar', 'Payment details', date, 'Fare estimate', 'Payment successful',
      'Total charged RM 31.02').confirmedAmount).toBeUndefined()
    expect(read('Shopee', 'Order payment', 'Seller: Arrow Store', date, 'Total charged RM 31.02',
      'Amount paid SGD 31.02').confirmedAmount).toBeUndefined()
    const paid = read('Shopee', 'Payment details', 'Seller: Arrow Store', date, 'Order total RM 51.00', 'Shipping RM 4.00',
      'Voucher -RM 7.00', 'Actual payment', 'Payment total RM 48.00', 'Payment complete')
    expect(paid.confirmedAmount?.amount).toBe(4800)
  })

  it('keeps merchant QR separate from personal transfers and preserves the actual counterparty and side', () => {
    const sent = read('DuitNow Transfer', 'Transfer complete', 'Sent to: Birch Hall', date, 'Transferred amount -MYR 72.00')
    const received = read('DuitNow Transfer', 'Transfer complete', 'Received from: Birch Hall', date, 'Transferred amount +MYR 72.00')
    expect(sent.context).toMatchObject({ direction: 'transfer', counterparty: 'Birch Hall', transferSide: 'outgoing' })
    expect(received.context).toMatchObject({ direction: 'transfer', counterparty: 'Birch Hall', transferSide: 'incoming' })
    expect(sent.confirmedAmount?.amount).toBe(7200)
    expect(received.confirmedAmount?.amount).toBe(7200)
    expect(reconcileReceiptReview(sent, received).confirmedAmount).toBeUndefined()
    expect(read('DuitNow Transfer', 'Received from: Birch Hall', date, 'Transferred amount -MYR 72.00').confirmedAmount).toBeUndefined()
    const qr = read('DuitNow', 'Merchant payment', 'Merchant: Cedar Cafe', date, 'Payment successful', 'Paid amount RM 45.00')
    expect(qr.context).toMatchObject({ direction: 'expense', service: 'duitnow-payment', merchant: 'Cedar Cafe' })
  })

  it.each(['Failed','Cancelled','Reversed','Pending','Awaiting Payment','未付款','处理中','Pembayaran gagal'] as const)(
    'continues to hold blocked or unsupported status %s without implying success', status => {
      const other = read('Payment details','Merchant: Cedar Books',date,'Payment status',status,'Payment total RM 34.00')
      expect(other.confirmedAmount).toBeUndefined()
    })

  it('holds low-confidence negative evidence even when another engine reads payment success', () => {
    const failed = rows('Payment details','Merchant: Cedar Books',date,'Payment Status','FAILED','Total charged RM 34.00')
    failed[4].score = .64
    const different = parseLocalReceipt(failed,'tess')
    const good = parseLocalReceipt(rows('Payment details','Merchant: Cedar Books',date,'Payment successful','Total charged RM 34.00'),'paddle')
    expect(different.settlementUncertain).toBe(true)
    expect(good.confirmedAmount?.amount).toBe(3400)
    expect(reconcileReceiptReview(different,good).confirmedAmount).toBeUndefined()
  })
})
