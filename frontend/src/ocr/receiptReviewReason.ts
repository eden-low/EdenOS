import type { ReceiptCandidate } from '../types/receipt'

// 只解释已经做出的决定。此处不能恢复被清除的金额、推断已付款或修改方向。
export function receiptReviewReason(fields: ReceiptCandidate, zh: boolean) {
  const { decision: d, diagnostics: checks } = fields
  if (!d || fields.amountSen != null) return
  if (checks?.currencyConflict) return zh ? '币种不一致，请对照原图核对。' : 'Currency evidence disagrees. Check the original currency.'
  if (checks?.directionConflict) return zh ? '收付方向有冲突，请核对交易类型。' : 'Direction evidence conflicts. Check who paid whom.'
  if (checks?.clientAmountCleared || d.evidence === 'conflict') {
    return zh ? '证据冲突，金额未通过交叉核对。请对照原图输入。' : 'The evidence conflicts. Check the original amount before entering it.'
  }
  if (d.status === 'failed' || d.status === 'pending' || d.status === 'cancelled') {
    return zh ? '付款未完成，不能作为已支付的支出。' : 'Payment is incomplete. No paid expense can be suggested.'
  }
  if (d.reviewSen == null) {
    if (checks && !checks.modelAmountPresent) return zh ? '未提取到金额，请手动核对。' : 'No amount was extracted. Check the original.'
    if (checks && !checks.modelCurrencyPresent) return zh ? '金额缺少明确的币种证据。' : 'The amount has no clear currency.'
    return zh ? '无法核实交易本金，请核对实付金额、优惠和余额。' : 'The principal is unclear. Check the final payment, discount and balance.'
  }
  if (d.direction !== 'expense' && d.direction !== 'unknown') {
    return zh ? '此交易单独核对，金额不会预填到普通支出。' : 'Review this transaction separately. Its amount stays out of expenses.'
  }
  if (!fields.title.trim()) {
    return zh ? '缺少商户，请核对收款方与交易方向。' : 'Merchant missing. Check the payee and payment direction.'
  }
  if (d.direction === 'unknown') return zh ? '资金方向未确定，请核对付款方与收款方。' : 'Direction is unclear. Check who paid whom.'
  if (d.status === 'unknown') {
    return zh ? '付款状态未确认，配送完成不能证明已付款。' : 'Payment is unconfirmed. Delivery alone does not confirm payment.'
  }
  return zh ? '请核对交易明细和最终扣款。' : 'Check the transaction details and final charge.'
}
