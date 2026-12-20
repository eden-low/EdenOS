import { describe, expect, it } from 'vitest'
import type { OcrLine } from './geometry'
import { combineLocalReads, parseLocalReceipt } from './localReceipt'

const paper = (...texts: string[]): OcrLine[] => texts.map((text, index) => ({
  text, score: .97, regions: [{text, score: .97, x: .07, y: .035 + index * .045, w: .78, h: .022}],
}))
const basket = (...footer: string[]) => paper('Juniper Arc Trading Sdn Bhd', 'Branch: Juniper Arc Supermarket',
  'Tarikh 23/09/26 17:54', 'Promotion: Grab coupon', 'Barcode Qty Price Amount(RM)',
  '8098123451184 2 13.12 26.24', '9076123451184 1 5.19 5.19', ...footer,
  'Refund policy: per store terms', 'Sale items are not refundable')

describe('retail receipt evidence', () => {
  it.each(['Total Sales','Total Amount','Grand Total','Net Total','Total Payable','Total After Discount',
    'Amount Paid','Total Paid','Jumlah Keseluruhan','Jumlah Bayaran','Jumlah Dibayar','Jumlah Jualan'])(
    'recognizes %s with left labels and an independently corroborated tender', label => {
      const read = parseLocalReceipt(basket(label + ' RM31.43', 'MASTER 31.43', 'Change 0.00'), 'tess')
      expect(read).toMatchObject({
        receiptDate: '2026-09-23', receiptTime: '17:54', confirmedAmount: {amount: 3143,currency: 'MYR'},
        context: {platform: 'receipt',merchant: 'Juniper Arc Supermarket',direction: 'expense',category: 'food',paymentMethod: 'card'},
        diagnostics: {paymentEvidenceFound: true,withheldReason: undefined},
      })
    },
  )

  it('links a nearby right-hand amount and inherits a declared header currency', () => {
    const rows = basket('Total','31.43','Payment (Duit Now) 31.43','Change 0.00')
    // Move the right amount alongside the Total label, not into the item band.
    const total = rows.findIndex(row => row.text === 'Total')
    rows[total+1].regions[0].x = .76
    rows[total+1].regions[0].y = rows[total].regions[0].y + .013
    expect(parseLocalReceipt(rows,'tess')).toMatchObject({confirmedAmount:{amount:3143,currency:'MYR'},context:{direction:'expense',paymentMethod:'duitnow'}})
    rows.find(row => row.text.includes('Barcode'))!.text='Barcode Qty Price Amount'
    expect(parseLocalReceipt(rows,'tess')).toMatchObject({confirmedAmount:undefined,diagnostics:{withheldReason:'currency-missing'}})
  })

  it('associates rounded pre/post totals only when a separate payment verifies the later total', () => {
    const rounded = basket('Total 31.43','Rounding -0.03','Total 31.40','Payment (Duit Now) 31.40','Change 0.00')
    expect(parseLocalReceipt(rounded,'tess').confirmedAmount?.amount).toBe(3140)
    expect(parseLocalReceipt(basket('Total 31.43','Rounding -0.03','Total 31.40','Payment (Duit Now) 31.41'),'tess').confirmedAmount)
      .toBeUndefined()
    expect(parseLocalReceipt(basket('Total 31.43','Total 31.43','MASTER 31.43'),'tess').confirmedAmount?.amount).toBe(3143)
  })

  it('reconciles mixed cash/card and change while ignoring repeated identical tender text', () => {
    const mixed = parseLocalReceipt(basket('Grand Total RM31.43','Mixed payment','MASTERCARD 11.43','VISA 11.43',
      'Tunai 25.00','Baki 5.00'),'tess')
    expect(mixed.confirmedAmount?.amount).toBe(3143)
    expect(parseLocalReceipt(basket('Grand Total RM31.43','Cash RM50.00','Change RM17.00'),'tess').confirmedAmount).toBeUndefined()
  })

  it('reconciles a printed savings line against full item evidence and independent tender', () => {
    const read = parseLocalReceipt(basket('Total Item 2','Total Saving 1.43','Sub Total RM30.00','Rounding 0.02',
      'Total RM30.02','SPAYGLOBAL 30.02','Change 0.00'),'paddle')
    expect(read.confirmedAmount?.amount).toBe(3002)
    const first = parseLocalReceipt(basket('Total Item 2','Total Saving 1.43','Sub Total RM30.00','Rounding 0.02',
      'Total RM30.02','SPAYGLOBAL 30.02','Change 0.00'),'tess')
    expect(combineLocalReads(first,read).confirmedAmount?.amount).toBe(3002)
    expect(parseLocalReceipt(basket('Total Item 2','Total Saving 1.43','Sub Total RM30.00','Rounding 0.02',
      'Total RM30.02','Change 0.00'),'paddle').confirmedAmount).toBeUndefined()
  })

  it('does not reapply savings to net-priced items or stack a duplicate discount', () => {
    const net = parseLocalReceipt(basket('Total Item 2','Total Saving 1.43','Sub Total RM31.43',
      'Total RM31.43','SPAYGLOBAL 31.43'),'paddle')
    expect(net.confirmedAmount?.amount).toBe(3143)
    const duplicate = parseLocalReceipt(basket('Total Item 2','Total Saving 1.43','Total Item Discount 1.43',
      'Sub Total RM30.00','Total RM30.00','SPAYGLOBAL 30.00'),'paddle')
    expect(duplicate.confirmedAmount?.amount).toBe(3000)
    const twice = parseLocalReceipt(basket('Total Item 2','Total Saving 1.43','Total Item Discount 1.43',
      'Sub Total RM30.00','Total RM28.57','SPAYGLOBAL 28.57'),'paddle')
    expect(twice.confirmedAmount).toBeUndefined()
    const netThenDiscount = parseLocalReceipt(basket('Total Item 2','Total Saving 1.43','Total Item Discount 1.43',
      'Sub Total RM31.43','Total RM30.00','SPAYGLOBAL 30.00'),'paddle')
    expect(netThenDiscount.confirmedAmount).toBeUndefined()
    const conflict = parseLocalReceipt(basket('Total Item 2','Total Saving 1.43','Total Item Discount 2.00',
      'Sub Total RM30.00','Total RM30.00','SPAYGLOBAL 30.00'),'paddle')
    expect(conflict.confirmedAmount).toBeUndefined()
  })

  it('does not use promotional savings as settlement evidence', () => {
    const promo = parseLocalReceipt(basket('Total Item 2','Total Saving 0.45','Sub Total RM30.00',
      'Total RM30.00','SPAYGLOBAL 30.00'),'paddle')
    expect(promo).toMatchObject({confirmedAmount:undefined,diagnostics:{withheldReason:'arithmetic-or-amount-conflict'}})
    const early = parseLocalReceipt(basket('Total Item 2','Sub Total RM30.00','Total Saving 1.43',
      'Total RM30.00','SPAYGLOBAL 30.00'),'paddle')
    expect(early.confirmedAmount).toBeUndefined()
  })

  it('requires evidence of both tenders when a split is explicitly declared', () => {
    const missing = parseLocalReceipt(basket('Mixed payment: card and cash','Amount Paid RM31.43','MASTER 31.43'),'tess')
    expect(missing).toMatchObject({confirmedAmount:undefined,settlementNeedsReview:true})
    const opposed = parseLocalReceipt(basket('Mixed payment','Amount Paid RM31.43','MASTER 11.43',
      'CASH 25.00','Change 6.00'),'paddle')
    expect(opposed.confirmedAmount).toBeUndefined()
  })

  it('accepts an explicit Unicode minus only when the payment corroborates rounding', () => {
    const correct = parseLocalReceipt(basket('Total 31.43','Rounding −0.03','Total 31.40',
      'Payment (Duit Now) 31.40','Change 0.00'),'tess')
    expect(correct.confirmedAmount?.amount).toBe(3140)
    const wrong = parseLocalReceipt(basket('Total 31.43','Rounding +0.03','Total 31.40',
      'Payment (Duit Now) 31.40','Change 0.00'),'tess')
    expect(wrong.confirmedAmount).toBeUndefined()
  })

  it('excludes a masked tail, barcode and balance from confirmation', () => {
    const due = parseLocalReceipt(basket('Total Payable RM31.43','VISA **** 8123'),'tess')
    expect(due).toMatchObject({confirmedAmount:undefined,settlementNeedsReview:true})
    expect(parseLocalReceipt(basket('Wallet balance RM79.30'),'tess').confirmedAmount).toBeUndefined()
    const mismatch = parseLocalReceipt(basket('Grand Total RM31.43','VISA USD31.43'),'tess')
    expect(mismatch).toMatchObject({settlementNeedsReview:true, confirmedAmount:undefined})
    const same = parseLocalReceipt(basket('Grand Total RM31.43','VISA 31.43'),'paddle')
    expect(combineLocalReads(mismatch,same)).toMatchObject({settlementNeedsReview:true,confirmedAmount:undefined,
      diagnostics:{withheldReason:'arithmetic-or-amount-conflict'}})
    expect(parseLocalReceipt(basket(),'tess').confirmedAmount).toBeUndefined()
  })

  it('preserves a separate plausible amount when the date was not read', () => {
    const rows=basket('Grand Total RM31.43','MASTER 31.43').filter(row=>!row.text.startsWith('Tarikh'))
    const read=parseLocalReceipt(rows,'tess')
    expect(read).toMatchObject({reviewAmount:{amount:3143,currency:'MYR'},confirmedAmount:undefined,
      candidate:{occurredAt:undefined},diagnostics:{dateRecognized:false,withheldReason:'date-missing'}})
    const failed=parseLocalReceipt(rows.concat(paper('PAYMENT FAILED')),'paddle')
    expect(combineLocalReads(read,failed)).toMatchObject({confirmedAmount:undefined,reviewAmount:undefined})
  })

  it('keeps handwritten-free positions and heading signals scoped to merchant payment', () => {
    const result=parseLocalReceipt(paper('Fern Bistro','18/10/26 7:40 pm','Item Qty Amt (RM)',
      'Soup','1 x 3.21 3.21','Toast','1 x 2.19 2.19','Total 5.40','Payment (DuitNow) 5.40','Change 0.00'),'tess')
    expect(result).toMatchObject({receiptDate:'2026-10-18',receiptTime:'19:40',confirmedAmount:{amount:540,currency:'MYR'},
      context:{direction:'expense'}})
  })
})

describe('card terminal slip', () => {
  const pos = (operation:string,...tail:string[]) => paper('CLOUD CEDAR BANK', 'Merchant: Foxglove Optical',
    'HOST CREDIT',operation,'MASTERCARD','XXXX XXXX XXXX XXXX','TRACE INVALID','07OCT26 05:22PM',
    'RESPONSE CODE 00','TOTAL RM 95.70',...tail,'CUSTOMER COPY')

  it('uses the actual merchant and terminal evidence with the compact date, leaving the category unassigned', () => {
    const read=parseLocalReceipt(pos('SALE','CHIP ENTRY','PIN VERIFIED'),'tess')
    expect(read).toMatchObject({receiptDate:'2026-10-07',receiptTime:'17:22',confirmedAmount:{amount:9570,currency:'MYR'},
      context:{merchant:'Foxglove Optical',category:undefined,direction:'expense'},diagnostics:{posOperation:'sale',paymentEvidenceFound:true}})
    expect(JSON.stringify(read)).not.toMatch(/XXXX|TRACE INVALID/)
  })

  it.each(['VOID','REVERSAL','DECLINED'])('keeps %s in payment risk review', operation => {
    expect(parseLocalReceipt(pos(operation,'CHIP ENTRY','PIN VERIFIED'),'paddle')).toMatchObject({
      settlementStatus:'failed',confirmedAmount:undefined,diagnostics:{withheldReason:'risk-blocked'},
    })
  })

  it('does not let a response code alone corroborate the amount or turn a refund into an expense', () => {
    expect(parseLocalReceipt(pos('SALE'),'tess')).toMatchObject({settlementNeedsReview:true,confirmedAmount:undefined})
    expect(parseLocalReceipt(pos('REFUND','CHIP ENTRY','PIN VERIFIED'),'tess').context.direction).toBe('refund')
  })
})
