import { describe, expect, it } from 'vitest'
import type { OcrLine } from './geometry'
import { combineLocalReads, parseLocalReceipt, shouldCrossCheck } from './localReceipt'
import { transactionContext } from './transaction'

const lines = (...text: string[]): OcrLine[] => text.map((line, i) => ({
  text: line, score: .97, regions: [{ text: line, score: .97, x: .1, y: .05 + i * .08, w: .72, h: .04 }],
}))
const cases = [
  ['GrabFood', 'FOOD DELIVERY', 'Restaurant: Clover Bistro', 'grabfood', 'expense', 'food'],
  ['GrabCar', 'RIDE SUMMARY', 'Driver: Juniper Transit', 'grabcar', 'expense', 'transport'],
  ['GrabExpress', 'COURIER DELIVERY', 'Delivered by: Kestrel Courier', 'grabexpress', 'expense', 'transport'],
  ['GrabMart', 'MART DELIVERY', 'Store: Mutiara Market', 'grabmart', 'expense', 'food'],
  ['Grab Wallet', 'TOP UP COMPLETE', 'Merchant: Juniper Fund', 'grab-top-up', 'top-up', undefined],
  ['Grab', 'REFUND CREDITED', 'Merchant: Fern Cafe', 'grab-refund', 'refund', undefined],
  ["Touch 'n Go", 'PARKING RECEIPT', 'Operator: Juniper Parking', 'tng-parking', 'expense', 'transport'],
  ['TNG', 'TOLL PAYMENT', 'Toll operator: Coastal Highway', 'tng-toll', 'expense', 'transport'],
  ['TNG', 'MERCHANT PAYMENT', 'Merchant: Larch Cafe', 'tng-payment', 'expense', 'food'],
  ['TNG', 'DUITNOW TRANSFER RECEIVED', 'Penerima: Bay Team', 'tng-transfer', 'transfer', undefined],
  ['Shopee', 'ORDER COMPLETED', 'Seller: Willow Goods', 'shopee-shopping', 'expense', 'shopping'],
  ['ShopeePay', 'PAYMENT COMPLETED', 'Merchant: Iris Cafe', 'shopeepay', 'expense', 'food'],
  ['SPayLater', 'REPAYMENT COMPLETED', 'Merchant: Willow Retail', 'spaylater-repayment', 'repayment', undefined],
] as const

describe('local receipt interpretation', () => {
  it.each(cases)('differentiates %s / %s and reads the actual current merchant', (platform, signal, merchant, service, direction, category) => {
    const result = transactionContext(lines(platform, signal, merchant, 'Date 2026-11-03', 'TOTAL RM 91.00', 'Available balance RM 999.00'))
    expect(result).toMatchObject({ service, direction, category })
    expect(direction === 'transfer' ? result.counterparty : result.merchant).toBe(merchant.split(': ')[1])
  })

  it('leaves the merchant empty when separately labeled businesses disagree', () => {
    expect(transactionContext(lines('GrabMart', 'Store: Fern Market', 'Merchant: Iris Trading')).merchant).toBeUndefined()
  })

  it('recognizes a merchant value just below its label and uses only explicit payable evidence', () => {
    const result = parseLocalReceipt(lines('ShopeePay', 'PAYMENT COMPLETED', 'Merchant', 'Kestrel Cafe',
      'DATE / TARIKH 2026-12-01', 'PAID AMOUNT SGD 83.14', 'AVAILABLE BALANCE SGD 912.00'), 'paddle')
    expect(result.candidate).toMatchObject({ currency: 'SGD', originalAmount: '83.14', title: 'Kestrel Cafe' })
    expect(result.candidate.amountSen).toBeUndefined()
  })

  it('never substitutes an ambiguous currency, an account balance, or a contradictory cash reconciliation', () => {
    for (const amounts of [['AVAILABLE BALANCE RM 911.00'], ['TOTAL 18.00'], ['TOTAL RM 19.00', 'CASH RM 22.00', 'CHANGE RM 2.00'],
      ['TOTAL RM 19.00', 'AMOUNT PAID USD 19.00']]) {
      const result = parseLocalReceipt(lines('Juniper Cafe', '2026-12-02', ...amounts), 'tess')
      expect(result.amountNeedsReview).toBe(true)
      expect(result.candidate.amountSen).toBeUndefined()
    }
  })

  it('retains the protected transfer context when a second engine misses that label', () => {
    const transfer = parseLocalReceipt(lines('TNG', 'DUITNOW TRANSFER SENT', 'Penerima: Fern People', '2026-12-02', 'TRANSFER AMOUNT RM 19.00'), 'tess')
    const purchase = parseLocalReceipt(lines('TNG', 'MERCHANT PAYMENT', 'Merchant: Fern Cafe', '2026-12-02', 'TOTAL RM 19.00'), 'paddle')
    expect(combineLocalReads(transfer, purchase).context.direction).toBe('transfer')
  })

  it('checks service evidence independently of a high-confidence payable line', () => {
    const primary = parseLocalReceipt(lines('FOOD DELIVERY', 'Merchant: Floret Kitchen', '2026-07-05', 'AMOUNT PAID RM 22.50', 'Wallet balance RM 80.20'), 'tess')
    const secondary = parseLocalReceipt(lines('GrabFood', 'FOOD DELIVERY', 'Merchant: Floret Kitchen', '2026-07-05', 'AMOUNT PAID RM 22.50'), 'paddle')
    expect(primary.confidence).toBe(.97)
    expect(primary.context).toMatchObject({ service: 'unknown', direction: 'unknown' })
    expect(primary.needsEnhancement).toBe(true)
    expect(shouldCrossCheck(primary)).toBe(true)
    expect(combineLocalReads(primary, secondary).context.service).toBe('grabfood')
  })

  it('refines a generic protected flow only when both engines identify the same transaction', () => {
    const generic = parseLocalReceipt(lines('Refund credited', 'Merchant: Linden Books', '2026-08-09', 'REFUND AMOUNT RM 36.80'), 'tess')
    const branded = parseLocalReceipt(lines('Grab', 'Refund credited', 'Merchant: Linden Books', '2026-08-09', 'REFUND AMOUNT RM 36.80'), 'paddle')
    expect(combineLocalReads(generic, branded).context).toMatchObject({ direction: 'refund', service: 'grab-refund' })
    const discrepant = parseLocalReceipt(lines('Grab', 'Refund credited', 'Merchant: Linden Books', '2026-08-09', 'REFUND AMOUNT RM 63.80'), 'paddle')
    const combined = combineLocalReads(generic, discrepant)
    expect(combined.context.direction).toBe('refund')
    expect(combined.context.service).not.toBe('grab-refund')
    expect(combined.confirmedAmount).toBeUndefined()
  })

  it('blocks amount disagreement even when one engine identifies a protected flow', () => {
    const transfer = parseLocalReceipt(lines('BANK TRANSFER', 'TO Larch', '2026-08-09', 'TRANSFER AMOUNT RM 36.80'), 'tess')
    const purchase = parseLocalReceipt(lines('Larch Cafe', '2026-08-09', 'TOTAL SGD 36.80'), 'paddle')
    const combined = combineLocalReads(transfer, purchase)
    expect(combined.context.direction).toBe('transfer')
    expect(combined.candidate).toMatchObject({ amountIssue: 'ambiguous' })
    expect(combined.candidate.currency).toBeUndefined()
    expect(combined.confirmedAmount).toBeUndefined()
  })

  it('withholds expense classification when two specific services disagree', () => {
    const car = parseLocalReceipt(lines('GrabCar', 'Merchant: Blue Bird', '2026-08-09', 'AMOUNT PAID RM 36.80'), 'tess')
    const food = parseLocalReceipt(lines('GrabFood', 'Merchant: Blue Bird', '2026-08-09', 'AMOUNT PAID RM 36.80'), 'paddle')
    const combined = combineLocalReads(car, food)
    expect(combined.context).toMatchObject({ service: 'unknown', direction: 'expense' })
    expect(combined.candidate.category).toBeUndefined()
    expect(combined.candidate).toMatchObject({ amountSen: 3680, currency: 'MYR' })
  })

  it('demands a second explicit amount only in the cross-check policy', () => {
    const receipt = parseLocalReceipt(lines('Quill Cafe', '2026-08-09', 'TOTAL RM 36.80'), 'tess')
    const partial = parseLocalReceipt(lines('Quill Cafe', '2026-08-09', 'TOTAL 36.80'), 'paddle')
    expect(shouldCrossCheck(receipt)).toBe(false)
    expect(combineLocalReads(receipt, partial).candidate.amountSen).toBe(3680)
    expect(combineLocalReads(receipt, partial, 'cross-check').candidate.amountSen).toBeUndefined()
  })

  it('keeps a nearby transfer recipient separate from the merchant and ignores a larger balance', () => {
    const transfer = parseLocalReceipt(lines('TNG', 'DUITNOW TRANSFER SENT', 'RECIPIENT', 'Spruce Studio',
      '2026-10-08', 'TRANSFER AMOUNT SGD 27.85', 'AVAILABLE BALANCE SGD 926.10'), 'tess')
    expect(transfer.context).toMatchObject({ direction: 'transfer', counterparty: 'Spruce Studio' })
    expect(transfer.context.merchant).toBeUndefined()
    expect(transfer.candidate).toMatchObject({ title: '', currency: 'SGD', originalAmount: '27.85' })
    expect(transfer.candidate.amountSen).toBeUndefined()
    expect(transactionContext(lines('BANK TRANSFER', 'From: Amaranth House', 'To: Juniper Hall')).counterparty).toBeUndefined()
  })

  it('rejects conflicting payable totals and discount or cash reconciliations', () => {
    const source = lines('Jasper Cafe', '2026-08-17', 'SUBTOTAL RM 50.00', 'DISCOUNT: -RM 4.00',
      'TAX RM 2.00', 'TOTAL RM 48.00', 'CASH RECEIVED RM 100.00', 'CHANGE RM 52.00')
    const result = parseLocalReceipt(source, 'tess')
    expect(result.context.direction).toBe('expense')
    expect(result.confirmedAmount).toEqual({ amount: 4800, currency: 'MYR' })
    for (const changed of [
      [...source, ...lines('TOTAL PAID RM 50.00')],
      source.map(line => ({ ...line, text: line.text.replace('CHANGE RM 52.00', 'CHANGE RM 53.00') })),
      source.map(line => ({ ...line, text: line.text.replace('DISCOUNT: -RM 4.00', 'DISCOUNT: -RM 5.00') })),
    ]) {
      expect(parseLocalReceipt(changed, 'tess').confirmedAmount).toBeUndefined()
    }
  })

  it('leaves direction and amount unset when the image contains opposing settlement statuses', () => {
    const disputed = parseLocalReceipt(lines('TNG', 'REFUND CREDITED', 'TRANSFER SENT',
      '2026-10-08', 'AMOUNT PAID RM 27.85'), 'tess')
    const refund = parseLocalReceipt(lines('TNG', 'REFUND CREDITED', '2026-10-08', 'REFUND AMOUNT RM 27.85'), 'paddle')
    expect(disputed.context).toMatchObject({ direction: 'unknown', directionAmbiguous: true })
    expect(disputed.confirmedAmount).toBeUndefined()
    expect(combineLocalReads(disputed, refund).context.direction).toBe('unknown')
    expect(combineLocalReads(disputed, refund).confirmedAmount).toBeUndefined()
  })

  it('recovers a payable amount only when another local engine reads the missing date', () => {
    const light = parseLocalReceipt(lines('TNG', 'PARKING REFERENCE', 'Parking operator: Alder Square',
      'PAID AMOUNT RM 27.85', 'BALANCE RM 927.80'), 'tess')
    const strong = parseLocalReceipt(lines('TNG', '2026-09-02', 'PARKING REFERENCE', 'Parking operator: Alder Square',
      'PAID AMOUNT RM 27.85', 'BALANCE RM 927.80'), 'paddle')
    expect(light.confirmedAmount).toBeUndefined()
    expect(combineLocalReads(light, strong)).toMatchObject({
      crossChecked: true, receiptDate: '2026-09-02', confirmedAmount: { amount: 2785, currency: 'MYR' },
    })
  })
})


describe('payment evidence and settlement safeguards', () => {
  const grabFare = (label: string) =>
    lines('GrabCar', 'Fare details', 'Driver: Harbor Transit', 'Date 2026-11-08', 'Metered fare RM 41.60',
      'Discount -RM 6.40', label, 'Wallet balance RM 129.88', 'Payment completed')

  it.each(['Final amount charged', 'Total price', '总价', '實付金額'])('accepts the explicit %s amount without using other figures', label => {
    const read = parseLocalReceipt(grabFare(label + ': RM 35.20'), 'tess')
    expect(read.confirmedAmount).toEqual({amount: 3520, currency: 'MYR'})
    expect(read.settlementStatus).toBe('completed')
    expect(parseLocalReceipt(grabFare(label), 'tess').confirmedAmount).toBeUndefined()
  })

  const wallet = (amount: string, status = 'Status: Successful') =>
    lines('TNG', 'Payment details', amount, status, 'Paid to: Loam Studio',
      'Date 2026-08-14', 'Available balance RM 182.18')

  it.each(['-RM 63.81', '− RM63.81', 'RM -63.81'])('reads the signed main amount %s with an independent wallet caption and status', amount => {
    expect(parseLocalReceipt(wallet(amount), 'paddle').confirmedAmount).toEqual({amount: 6381, currency: 'MYR'})
  })

  it('does not substitute unsigned rows, malformed currency, a bare balance, or a reference', () => {
    for (const amount of ['RM 63.81', '-RIV 63.81', 'Wallet balance -RM 63.81', 'Wallet reference -RM 63.81']) {
      expect(parseLocalReceipt(wallet(amount), 'paddle').confirmedAmount).toBeUndefined()
    }
    expect(parseLocalReceipt(lines('TNG', 'Payment details', 'Wallet balance', '-RM 63.81',
      'Status: Successful', 'Paid to: Loam Studio', 'Date 2026-08-14'), 'paddle').confirmedAmount).toBeUndefined()
    expect(parseLocalReceipt(lines('TNG', 'Payment details', 'Reference', '-RM 63.81',
      'Status: Successful', 'Paid to: Loam Studio', 'Date 2026-08-14'), 'paddle').confirmedAmount).toBeUndefined()
  })

  it('uses bilingual wallet status and gives a labeled failure precedence over a success banner', () => {
    const completed = wallet('-RM 63.81', '成功 Successful')
    expect(parseLocalReceipt(completed, 'paddle').confirmedAmount?.amount).toBe(6381)
    expect(parseLocalReceipt([...completed, ...lines('状态 Status: 失败 Failed')], 'paddle'))
      .toMatchObject({settlementStatus: 'failed', confirmedAmount: undefined})
  })

  it('keeps a supported transfer and counterparty distinct from an expense', () => {
    const read = parseLocalReceipt(lines('TNG', 'DuitNow Transfer', '- MYR 81.23', '成功',
      '转账至: Harbor Group', 'Date 2026-07-03'), 'paddle')
    expect(read.context).toMatchObject({direction: 'transfer', service: 'tng-transfer', counterparty: 'Harbor Group'})
    expect(read.confirmedAmount).toEqual({amount: 8123, currency: 'MYR'})
  })

  it.each(['Status: Pending', 'Payment failed', 'Payment pending', 'Payment status: Declined'])(
    'withholds %s even when the other reader found a completed amount', status => {
      const unpaid = parseLocalReceipt([...wallet('- RM 63.81', status), ...lines('AMOUNT PAID RM 63.81')], 'tess')
      const complete = parseLocalReceipt(wallet('-RM 63.81'), 'paddle')
      expect(unpaid.confirmedAmount).toBeUndefined()
      expect(combineLocalReads(unpaid, complete).confirmedAmount).toBeUndefined()
    },
  )

  it('adds no sign to an unsigned label and rejects actual sign, currency, or value conflicts', () => {
    const signed = parseLocalReceipt(wallet('-RM 63.81'), 'paddle')
    const receipt = (amount: string) => parseLocalReceipt([...wallet('Other details'), ...lines('AMOUNT PAID ' + amount)], 'tess')
    expect(combineLocalReads(receipt('RM 63.81'), signed).confirmedAmount?.amount).toBe(6381)
    for (const amount of ['+RM 63.81', 'SGD 63.81', 'RM 63.18']) {
      expect(combineLocalReads(receipt(amount), signed).confirmedAmount).toBeUndefined()
    }
    const split = wallet('-RM 63.81')
    split.splice(3, 0, {...split[2], text: '+RM 63.81'})
    expect(parseLocalReceipt(split, 'paddle').confirmedAmount).toBeUndefined()
  })

  it('keeps order-qualified ShopeePay distinct from a generic wallet payment', () => {
    const read = (caption: string) => parseLocalReceipt(lines('ShopeePay', caption, '-RM 18.42', 'Status: Successful',
      'Seller: River Bookshop', 'Date 2026-07-03'), 'paddle')
    expect(read('Order payment details').context).toMatchObject({service: 'shopee-shopping', category: undefined})
    expect(read('Payment details').context.service).toBe('shopeepay')
  })
})


describe('multilingual settlement and unproven payment safety', () => {
  const receipt = (...extra: string[]) => lines('Merchant: Fern Kitchen', '2026-10-27', ...extra, 'TOTAL RM 63.17')
  it.each([
    ['PAYMENT UNSUCCESSFUL', 'failed'], ['Payment Canceled.', 'failed'], ['Payment Cancelled', 'failed'],
    ['ORDER CANCELLED', 'failed'], ['Payment Reversed', 'failed'], ['Unpaid', 'pending'],
    ['Refund Pending', 'pending'], ['Transfer Pending', 'pending'], ['Awaiting Payment', 'pending'],
    ['Transaction unsuccessful', 'failed'], ['Pembayaran gagal', 'failed'],
    ['Pembayaran belum selesai', 'pending'], ['Dibatalkan', 'failed'],
    ['付款失败', 'failed'], ['支付失败', 'failed'], ['交易失败', 'failed'], ['未付款', 'pending'],
    ['尚未支付', 'pending'], ['已取消', 'failed'], ['待处理', 'pending'], ['处理中', 'pending'], ['退款中', 'pending'],
    ['状态 Status: 失败 Failed', 'failed'], ['Status | Unsuccessful.', 'failed'], ['PAYMENT — REVERSED', 'failed'],
  ] as const)('withholds %s on both engines and when the other engine finds a paid amount', (text, status) => {
    for (const engine of ['tess', 'paddle'] as const) {
      const negative = parseLocalReceipt(receipt(text), engine)
      const positive = parseLocalReceipt(receipt('Payment Completed'), engine === 'tess' ? 'paddle' : 'tess')
      expect(positive.confirmedAmount?.amount).toBe(6317)
      expect(negative).toMatchObject({settlementStatus: status, confirmedAmount: undefined})
      expect(negative.candidate.amountSen).toBeUndefined()
      expect(combineLocalReads(positive, negative)).toMatchObject({settlementStatus: status, confirmedAmount: undefined})
      expect(combineLocalReads(negative, positive)).toMatchObject({settlementStatus: status, confirmedAmount: undefined})
    }
  })

  it('binds a split status only to a nearby exact value and handles low-confidence reads conservatively', () => {
    const vertical = receipt('Payment status:', 'Unsuccessful.')
    const complete = parseLocalReceipt(receipt('Payment Completed'), 'paddle')
    expect(parseLocalReceipt(vertical, 'tess').settlementStatus).toBe('failed')
    const faint = vertical.map(line => line.text === 'Unsuccessful.' ? {...line, score: .67} : line)
    const uncertain = parseLocalReceipt(faint, 'tess')
    expect(uncertain).toMatchObject({settlementStatus: 'unknown', settlementUncertain: true,
      settlementNeedsReview: true, confirmedAmount: undefined})
    expect(combineLocalReads(complete, uncertain)).toMatchObject({settlementUncertain: true, confirmedAmount: undefined})
    const unlinked = vertical.map(line => line.text === 'Unsuccessful.' ?
      {...line, regions: line.regions.map(region => ({...region,y:.85}))} : line)
    expect(parseLocalReceipt(unlinked, 'tess').confirmedAmount?.amount).toBe(6317)
    const weakInline = receipt('Payment Failed', 'Payment Completed').map(line =>
      line.text === 'Payment Failed' ? {...line, score: .56} : line)
    expect(parseLocalReceipt(weakInline, 'tess')).toMatchObject({settlementUncertain: true, confirmedAmount: undefined})
    const noStatus = receipt('Payment').filter(line => !line.text.startsWith('TOTAL')).concat(lines('TOTAL RM 63.17'))
    expect(parseLocalReceipt(noStatus, 'tess').confirmedAmount?.amount).toBe(6317)
  })

  it('accepts a conventional paper total and scoped positive evidence while holding electronic quotes and amounts due', () => {
    expect(parseLocalReceipt(receipt('Tax Invoice'), 'tess')).toMatchObject({settlementStatus: 'unknown',
      settlementNeedsReview: false, confirmedAmount: {amount: 6317}})
    for (const text of ['AMOUNT DUE RM 63.17', 'TOTAL PRICE RM 63.17', 'Order confirmed', '订单创建成功', '訂單已建立']) {
      expect(parseLocalReceipt(receipt(text), 'tess')).toMatchObject({settlementNeedsReview: true, confirmedAmount: undefined})
    }
    const food = (status: string, label = 'Total price') => lines('GrabFood', 'Restaurant: Fern Kitchen',
      '2026-10-27', 'Order Summary', status, label + ' RM 63.17')
    for (const label of ['Total Price', 'Total Due', 'Grand Total', 'Amount Due']) {
      for (const status of ['Order placed successfully', 'Order completed', 'ORDER STATUS: SUCCESSFUL']) {
        expect(parseLocalReceipt(food(status, label), 'tess'))
          .toMatchObject({settlementStatus: 'unknown', settlementNeedsReview: true, confirmedAmount: undefined})
      }
    }
    expect(parseLocalReceipt(food('Order created', 'Final amount charged'), 'tess'))
      .toMatchObject({settlementStatus: 'unknown', explicitPaymentEvidence: true, confirmedAmount: {amount: 6317}})
    expect(parseLocalReceipt(food('PAYMENT COMPLETED'), 'tess')).toMatchObject({confirmedAmount: {amount: 6317}})
    const wallet = lines('TNG', 'Merchant: Fern Kitchen', '2026-10-27', '状态 Status: 成功 Successful', 'Amount Paid RM 63.17')
    expect(parseLocalReceipt(wallet, 'tess')).toMatchObject({settlementStatus: 'completed', confirmedAmount: {amount: 6317}})
    const electronic = parseLocalReceipt(food('Order placed successfully', 'Total'), 'tess')
    const generic = parseLocalReceipt(receipt(), 'paddle')
    expect(combineLocalReads(electronic, generic)).toMatchObject({settlementNeedsReview: true, confirmedAmount: undefined})
    const verified = parseLocalReceipt(food('PAYMENT COMPLETED', 'Grand Total'), 'paddle')
    expect(combineLocalReads(electronic, verified).confirmedAmount?.amount).toBe(6317)
  })
})


describe('payment safety at the receipt boundary', () => {
  it('uses aligned consecutive label and value rows without binding distant product descriptions', () => {
    const source = lines('Clove Shop', '2026-09-07', 'PAYMENT', 'FAILED', 'TOTAL RM 62.85')
    source[3].regions[0].y += .032
    expect(parseLocalReceipt(source, 'tess')).toMatchObject({settlementStatus: 'failed', confirmedAmount: undefined})
    source[3].regions[0].x = .64
    expect(parseLocalReceipt(source, 'tess').settlementStatus).toBe('unknown')
  })

  it('recognizes standalone Chinese failure in the printed settlement band only', () => {
    const status = lines('Clove Shop', '2026-09-07', '失败', 'TOTAL RM 62.85')
    const failed = parseLocalReceipt(status, 'paddle')
    expect(failed).toMatchObject({settlementStatus: 'failed', confirmedAmount: undefined})
    const paper = parseLocalReceipt(lines('Clove Shop', '2026-09-07', 'TOTAL RM 62.85', '失败'), 'tess')
    expect(paper).toMatchObject({settlementStatus: 'unknown', confirmedAmount: {amount: 6285}})
    expect(combineLocalReads(paper, failed).confirmedAmount).toBeUndefined()
  })

  it('keeps a successful-looking balance summary in separate manual review', () => {
    const balance = parseLocalReceipt(lines('TNG', 'Merchant: Fern Cafe', '2026-09-07',
      'Payment Completed', 'Wallet balance RM 32.11'), 'tess')
    expect(balance).toMatchObject({settlementStatus: 'completed', settlementNeedsReview: true, explicitPaymentEvidence: false,
      confirmedAmount: undefined})
    const paper = parseLocalReceipt(lines('Fern Cafe', '2026-09-07', 'TOTAL RM 32.11'), 'paddle')
    expect(combineLocalReads(paper, balance)).toMatchObject({settlementNeedsReview: true, confirmedAmount: undefined})
  })
})

describe('independent purchase and settlement evidence', () => {
  it.each(['合计 Total | RM 1,214.70', 'MYR1,214.70 | TOTAL', '实付金额 | RM 1,214.70'])(
    'accepts an unambiguous single row %s', row => {
      const result = parseLocalReceipt(lines('Iris Cafe', '2026-12-18', row), 'tess')
      expect(result.context.direction).toBe('expense')
      expect(result.candidate.amountSen).toBe(121470)
    })
  it.each(['TOTAL -RM 14.70', 'TOTAL RM 1,214,70', 'TOTAL RM 14.70 | RM 15.70', '积分 RM 14.70'])(
    'holds ambiguous or unsafe paper amounts %s', row => {
      expect(parseLocalReceipt(lines('Iris Cafe', '2026-12-18', row), 'tess').candidate.amountSen).toBeUndefined()
    })
  it.each(['已取消', 'Payment failed', '待支付', 'Reversal', '收入', '退款', '还款', '转账', '充值'])(
    'does not promote %s into a purchase', heading => {
      const result = parseLocalReceipt(lines('Iris Cafe', '2026-12-18', heading, 'TOTAL RM 14.70'), 'paddle')
      expect(result.context.direction === 'expense' && result.candidate.amountSen !== undefined).toBe(false)
    })
})
