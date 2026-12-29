import { expect, it } from 'vitest'
import { parseLocalReceipt, combineLocalReads } from './localReceipt'
import { requiresSeparateReview } from './hybridReceipt'

function local(engine: 'tess' | 'paddle', ...rows: string[]) {
  const score = .97
  return parseLocalReceipt(rows.map((text, i) => ({ text, score,
    regions: [{ text, score, x: .12, y: .05 + i * .06, w: .55, h: .032 }] })), engine)
}
for (const source of ['tess', 'paddle'] as const) {
  const delivery = ['GrabFood', 'Merchant: Juniper Cafe', '已配送', '2026年10月02日']
  it.each(['Payment not completed', '付款尚未完成', 'Payment in progress', '交易失败', '未付款', '尚未支付',
    'Payment unsuccessful', 'Payment status: declined', '转帐', '退回款项', 'Belum dibayar'])(
    source + ' cannot promote %s', risk => {
      const r = local(source, ...delivery, risk, 'Total paid RM45.70')
      expect(r.candidate.amountSen).toBeUndefined()
      expect(requiresSeparateReview(r)).toBe(true)
    })
  it.each(['实付 RM45.70', '已支付 | MYR 45.70', 'RM45.70 | TOTAL PAID', 'Total paid | 實付金額 | MYR45.70',
    'FINAL AMOUNT PAID RM45.70'])(source + ' supports paid label %s', label => {
    const r = local(source, ...delivery, label)
    expect(r.confirmedAmount).toEqual({ amount: 4570, currency: 'MYR' })
    expect(r.candidate.amountSen).toBe(4570)
  })
  it('keeps separate paid captions distinct from mixed-script totals', () => {
    const good = local(source, ...delivery, '已支付', '實付金额 RM45.70')
    expect(good.candidate.amountSen).toBe(4570)
    expect(local(source, ...delivery, '已支付', 'RM50.00', '實付金额 RM45.70').candidate.amountSen).toBeUndefined()
    expect(local(source, ...delivery, '已支付', '钱包余额 RM45.70').candidate.amountSen).toBeUndefined()
  })
  it.each(['总价', '總價', 'FINAL AMOUNT'])(source + ' reviews delivery %s without assuming payment', label => {
    const r = local(source, ...delivery, '小计 RM50.00', '优惠 RM4.30', label + ' RM45.70')
    expect(r.amountToVerify).toEqual({ amount: 4570, currency: 'MYR' })
    expect(r.candidate.amountSen).toBeUndefined()
    expect(requiresSeparateReview(r)).toBe(true)
    expect(combineLocalReads(r, local(source, ...delivery, label + ' RM45.70')).amountToVerify?.amount).toBe(4570)
    expect(combineLocalReads(r, local(source, ...delivery, label + ' RM50.00')).amountToVerify).toBeUndefined()
  })
  it.each(['Subtotal', '原价', '优惠券', '余额', 'GrabCoins'])(source + ' never imputes a missing total from %s', label => {
    const r = local(source, ...delivery, label + ' RM45.70')
    expect(r.amountToVerify).toBeUndefined()
    expect(r.candidate.amountSen).toBeUndefined()
  })
}
