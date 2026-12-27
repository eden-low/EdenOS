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

/** A checked-out Staging merge can carry a short-lived digest. The probe token is never part of the build. */
export function receiptTimingGrantForBuild(env: NodeJS.ProcessEnv, readCommit = () => execFileSync('git',
  ['cat-file', '--batch'], { input: 'HEAD\n', encoding: 'utf8', timeout: 2000, maxBuffer: 65536 }),
  kind: 'receipt' | 'runtime' | 'trial' = 'receipt'): string | null {
  if (!isStagingDiagnosticsBuild(env) || !env.COMMIT_REF || !/^[a-f0-9]{40}$/.test(env.COMMIT_REF)) return null
  try {
    const record = readCommit()
    if (!record.startsWith(`${env.COMMIT_REF} commit `)) return null
    const separator = record.indexOf('\n\n')
    if (separator < 0) return null
    const parents = record.slice(0, separator).match(/^parent [a-f0-9]{40}$/gm) ?? []
    if (parents.length !== 2) return null
    const message = record.slice(separator + 2)
    const pattern = kind === 'trial' ? /^EdenOS-Receipt-A-Trial: (\d{13})\r?$/gm : kind === 'runtime'
      ? /^EdenOS-Runtime-Sample-Grant: (\d{13}\.\d{13}\.[a-f0-9]{64})\r?$/gm
      : /^EdenOS-Receipt-Timing-Grant: (\d{13}\.\d{13}\.[a-f0-9]{64})\r?$/gm
    const matches = [...message.matchAll(pattern)]
    return matches.length === 1 ? matches[0][1] : null
  } catch {
    return null
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  writeFileSync(new URL('../server/imageAiBuildContext.ts', import.meta.url),
    '// Rewritten only by the trusted Netlify build; no policy or credentials are embedded.\n' +
    `export const imageAiBuildScope: 'production' | 'staging' | null = ${JSON.stringify(imageAiScopeForBuild(process.env))}\n` +
    `export const imageAiReceiptTimingGrant: string | null = ${JSON.stringify(receiptTimingGrantForBuild(process.env))}\n` +
    `export const imageAiRuntimeSampleGrant: string | null = ${JSON.stringify(receiptTimingGrantForBuild(process.env, undefined, 'runtime'))}\n` +
    `export const imageAiReceiptTrialStart: number | null = ${Number(receiptTimingGrantForBuild(process.env, undefined, 'trial')) || null}\n`)
}
