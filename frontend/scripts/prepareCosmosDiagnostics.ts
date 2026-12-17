import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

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
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  writeFileSync(new URL('../server/imageAiBuildContext.ts', import.meta.url),
    '// Rewritten only by the trusted Netlify build; no policy or credentials are embedded.\n' +
    `export const imageAiBuildScope: 'production' | 'staging' | null = ${JSON.stringify(imageAiScopeForBuild(process.env))}\n`)
}
