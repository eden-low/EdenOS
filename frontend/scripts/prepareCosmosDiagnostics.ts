import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'

export function isStagingDiagnosticsBuild(env: NodeJS.ProcessEnv): boolean {
  return env.NETLIFY === 'true' && env.CONTEXT === 'branch-deploy' && env.BRANCH === 'staging'
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const enabled = isStagingDiagnosticsBuild(process.env)
  writeFileSync(new URL('../src/cosmos/cosmosDiagnosticsConfig.ts', import.meta.url),
    `// Rewritten by the build from Netlify's trusted build context; no secrets are embedded.\nexport const cosmosStagingDiagnostics: boolean = ${enabled}\n`)
}

export function imageAiScopeForBuild(env: NodeJS.ProcessEnv): 'production' | 'staging' | null {
  if (env.NETLIFY !== 'true') return null
  if (env.CONTEXT === 'production' && env.BRANCH === 'main') return 'production'
  return isStagingDiagnosticsBuild(env) ? 'staging' : null
}

// 仅从受信的 Netlify Staging 合并对象取授权，不读浏览器、分支标题或可选环境开关。
function stagingMessage(env: NodeJS.ProcessEnv, readCommit = () => execFileSync('git',
  ['cat-file', '--batch'], { input: 'HEAD\n', encoding: 'utf8', timeout: 2000, maxBuffer: 65536 })) {
  if (!isStagingDiagnosticsBuild(env) || !env.COMMIT_REF || !/^[a-f0-9]{40}$/.test(env.COMMIT_REF)) return ''
  try {
    const record = readCommit()
    if (!record.startsWith(`${env.COMMIT_REF} commit `)) return ''
    const separator = record.indexOf('\n\n')
    if (separator < 0) return ''
    const parents = record.slice(0, separator).split('\n').filter(line => line.startsWith('parent '))
    if (parents.length !== 2 || parents[0] === parents[1] || parents.some(p => !/^parent [a-f0-9]{40}$/.test(p))) return ''
    return record.slice(separator + 2)
  } catch {
    return ''
  }
}

const diagnosticMarker = 'EdenOS-Diagnostic-Validation-4415: owner-final-five-v1'

// 混用历史标记、重复标记、拼写歧义一律拒绝。这里仅允许部署入口，开窗仍需 Owner 单独确认。
function diagnosticFrom(message: string) {
  const markers = message.split(/\r?\n/).filter(line =>
    /EdenOS-(?:Diagnostic-Validation|Receipt-Validation|Receipt-A-Trial|Receipt-Timing-Grant|Runtime-Sample-Grant)/i.test(line))
  return markers.length === 1 && markers[0] === diagnosticMarker ? 'owner-final-five-v1' : null
}

export function diagnosticGrantForBuild(env: NodeJS.ProcessEnv, readCommit?: () => string) {
  return diagnosticFrom(stagingMessage(env, readCommit))
}

function timingFrom(message: string, kind: 'receipt' | 'runtime') {
  if (/^\s*EdenOS-(?:Diagnostic-Validation|Receipt-Validation|Receipt-A-Trial)/im.test(message)) return null
  const pattern = kind === 'runtime'
    ? /^EdenOS-Runtime-Sample-Grant: (\d{13}\.\d{13}\.[a-f0-9]{64})\r?$/gm
    : /^EdenOS-Receipt-Timing-Grant: (\d{13}\.\d{13}\.[a-f0-9]{64})\r?$/gm
  const matches = [...message.matchAll(pattern)]
  return matches.length === 1 ? matches[0][1] : null
}

export function receiptTimingGrantForBuild(env: NodeJS.ProcessEnv, readCommit?: () => string,
  kind: 'receipt' | 'runtime' = 'receipt'): string | null {
  return timingFrom(stagingMessage(env, readCommit), kind)
}

export function imageAiBuildFiles(env: NodeJS.ProcessEnv, readCommit?: () => string) {
  const scope = imageAiScopeForBuild(env)
  const message = stagingMessage(env, readCommit)
  // 旧验收授权与样本永久退役。所有构建均主动清空前一个构建的值。
  return {
    validation: '// Set only for the authorized Staging merge by prepareCosmosDiagnostics.\n' +
      'export const validationGrant: number | null = null\n' +
      `export const diagnosticGrant: string | null = ${JSON.stringify(diagnosticFrom(message))}\n`,
    context: '// Rewritten only by the trusted Netlify build; no policy or credentials are embedded.\n' +
      `export const imageAiBuildScope: 'production' | 'staging' | null = ${JSON.stringify(scope)}\n` +
      `export const imageAiReceiptTimingGrant: string | null = ${JSON.stringify(timingFrom(message, 'receipt'))}\n` +
      `export const imageAiRuntimeSampleGrant: string | null = ${JSON.stringify(timingFrom(message, 'runtime'))}\n` +
      'export const imageAiReceiptTrialStart: number | null = null\n',
    sample: '// Only an authorized Staging trial build embeds the verified synthetic fixture.\n' +
      'export const receiptTrialSample: string | null = null\n',
  }
}

// Keep trial operations outside the Production import graph, including
// diagnostics, quality review, request binding and the synthetic fixture.
export function imageFeatureExports(env: NodeJS.ProcessEnv) {
  if (isStagingDiagnosticsBuild(env) || env.NETLIFY !== 'true') return `// Selected by the trusted build. Local tests keep the full synthetic harness.
export { createImageAiFunction } from './imageAiFunction'
export { createReceiptEligibility } from './receiptEligibility'
export * as staging from './stagingImageTools'
`
  return "export { createImageAiFunction, createReceiptEligibility, staging } from './publicImageSite'\n"
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  writeFileSync(new URL('../server/imageAiBuildFeatures.ts', import.meta.url), imageFeatureExports(process.env))
  const files = imageAiBuildFiles(process.env)
  writeFileSync(new URL('../server/validationBuild.ts', import.meta.url), files.validation)
  writeFileSync(new URL('../server/imageAiBuildContext.ts', import.meta.url), files.context)
  writeFileSync(new URL('../server/receiptTrialSample.ts', import.meta.url), files.sample)
}
