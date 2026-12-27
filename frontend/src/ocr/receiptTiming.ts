// 供设备本地 Performance 面板检查，每阶段仅保留最近一项。无账户、图片或结果。
export function startReceiptStage(stage: 'preprocessing' | 'eligibility' | 'cloud' | 'local' | 'total') {
  const key = 'eden:receipt:' + stage
  const start = performance.now()
  return () => {
    try {
      performance.clearMeasures(key)
      performance.measure(key, { start })
    } catch { /* 计时不可用也不影响识别。 */ }
  }
}
