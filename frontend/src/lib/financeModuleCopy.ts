export function financeModuleCopy() {
  // 主界面以文档语言为准，浏览器首选语言不会单独切换财务模块。
  const locale = typeof document === 'undefined' ? 'en' : document.documentElement.lang

  return /^zh(?:-|$)/i.test(locale)
    ? { label: '财务', openLabel: '打开财务', lang: 'zh-Hans' }
    : { label: 'Finance', openLabel: 'Open Finance', lang: 'en' }
}
