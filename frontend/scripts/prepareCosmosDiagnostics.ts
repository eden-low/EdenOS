import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'
import { matchesTrialReceipt } from '../shared/receiptTrial'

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

/** A checked-out Staging merge can carry a short-lived digest. The probe token is never part of the build. */
export function receiptTimingGrantForBuild(env: NodeJS.ProcessEnv, readCommit = () => execFileSync('git',
  ['cat-file', '--batch'], { input: 'HEAD\n', encoding: 'utf8', timeout: 2000, maxBuffer: 65536 }),
  kind: 'receipt' | 'runtime' | 'trial' | 'validation' = 'receipt'): string | null {
  if (!isStagingDiagnosticsBuild(env) || !env.COMMIT_REF || !/^[a-f0-9]{40}$/.test(env.COMMIT_REF)) return null
  try {
    const record = readCommit()
    if (!record.startsWith(`${env.COMMIT_REF} commit `)) return null
    const separator = record.indexOf('\n\n')
    if (separator < 0) return null
    const parents = record.slice(0, separator).match(/^parent [a-f0-9]{40}$/gm) ?? []
    if (parents.length !== 2) return null
    const message = record.slice(separator + 2)
    const pattern = kind === 'validation' ? /^EdenOS-Receipt-Validation-446: (\d{13})\r?$/gm :
      kind === 'trial' ? /^EdenOS-Receipt-A-Trial: (\d{13})\r?$/gm : kind === 'runtime'
      ? /^EdenOS-Runtime-Sample-Grant: (\d{13}\.\d{13}\.[a-f0-9]{64})\r?$/gm
      : /^EdenOS-Receipt-Timing-Grant: (\d{13}\.\d{13}\.[a-f0-9]{64})\r?$/gm
    const matches = [...message.matchAll(pattern)]
    return matches.length === 1 ? matches[0][1] : null
  } catch {
    return null
  }
}

// 样本仅写入资格函数单独引用的服务端模块。其他构建必须覆盖前一次生成的内容。
export function imageAiBuildFiles(env: NodeJS.ProcessEnv, readCommit?: () => string,
  readFixture = () => readFileSync(new URL('../server/fixtures/receipt-a.png', import.meta.url))) {
  const scope = imageAiScopeForBuild(env)
  const grant = Number(receiptTimingGrantForBuild(env, readCommit, 'validation')) || null
  const start = grant ? null : Number(receiptTimingGrantForBuild(env, readCommit, 'trial')) || null
  let sample: string | null = null
  if (scope === 'staging' && start !== null) {
    const bytes = readFixture()
    if (!matchesTrialReceipt('image/png', bytes.length, createHash('sha256').update(bytes).digest('hex'))) {
      throw new Error('Synthetic Receipt A failed its build integrity check')
    }
    sample = bytes.toString('base64')
  }
  // 试验构建不签发历史诊断探针，即使合并说明还带有旧标记。
  const timing = !grant && start === null ? receiptTimingGrantForBuild(env, readCommit) : null
  const runtime = start === null ? receiptTimingGrantForBuild(env, readCommit, 'runtime') : null
  return {
    validation: '// Set only for the authorized Staging merge by prepareCosmosDiagnostics.\n' +
      `export const validationGrant: number | null = ${grant}\n`,
    context: '// Rewritten only by the trusted Netlify build; no policy or credentials are embedded.\n' +
      `export const imageAiBuildScope: 'production' | 'staging' | null = ${JSON.stringify(scope)}\n` +
      `export const imageAiReceiptTimingGrant: string | null = ${JSON.stringify(timing)}\n` +
      `export const imageAiRuntimeSampleGrant: string | null = ${JSON.stringify(runtime)}\n` +
      `export const imageAiReceiptTrialStart: number | null = ${start}\n`,
    sample: '// Only an authorized Staging trial build embeds the verified synthetic fixture.\n' +
      `export const receiptTrialSample: string | null = ${JSON.stringify(sample)}\n`,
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
