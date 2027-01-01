// @vitest-environment node
import { expect, it } from 'vitest'
import { diagnosticGrantForBuild, imageAiBuildFiles } from '../scripts/prepareCosmosDiagnostics'

const sha = 'a'.repeat(40)
const env = { NETLIFY: 'true', CONTEXT: 'branch-deploy', BRANCH: 'staging', COMMIT_REF: sha }
const marker = 'EdenOS-Diagnostic-Validation-4415: owner-final-five-v1'
const merge = (message = marker) => sha + ' commit 256\ntree ' + 'e'.repeat(40) +
  '\nparent ' + 'b'.repeat(40) + '\nparent ' + 'c'.repeat(40) +
  '\n\nIntegrate owner-only receipt diagnostics on Staging (4.4.15)\n\n' + message + '\n'

it('only the new independently marked Staging merge can include either diagnostic entry point', () => {
  for (const message of [marker, marker + '\r']) {
    const files = imageAiBuildFiles(env, () => merge(message))
    expect(diagnosticGrantForBuild(env, () => merge(message))).toBe('owner-final-five-v1')
    expect(files.validation).toContain('diagnosticGrant: string | null = "owner-final-five-v1"')
    expect(files.validation).toContain('validationGrant: number | null = null')
    expect(files.context).not.toContain('Grant: string | null = "')
    expect(files.context).toContain('imageAiReceiptTrialStart: number | null = null')
    expect(files.sample).toContain('receiptTrialSample: string | null = null')
  }
})

it.each([
  merge('EdenOS-Diagnostic-Validation-4413: owner-five-v1'),
  merge(marker + '\nEdenOS-Diagnostic-Validation-4413: owner-five-v1'),
  merge(marker + '\nquoted: EdenOS-Diagnostic-Validation-4413: owner-five-v1'),
  merge(''), merge(marker + ' '), merge(' ' + marker), merge('Note ' + marker),
  merge(marker + '\n' + marker), merge(marker + '\n' + marker + ' '),
  merge(marker + '\nEdenOS-Receipt-Validation-446: 1798509236273'),
  merge('EdenOS-Receipt-A-Trial: 1798509236273\n' + marker),
  merge('EdenOS-Runtime-Sample-Grant: invalid\n' + marker),
  merge('EdenOS-Receipt-Timing-Grant: invalid\n' + marker),
  merge().replace(sha, '4'.repeat(40)), merge().replace(/^parent .*\n/m, ''),
  merge().replace('b'.repeat(40), 'c'.repeat(40)),
  merge().replace('\n\n', '\nparent ' + 'd'.repeat(40) + '\n\n'),
])('refuses missing, mixed or ambiguous grants %#', record => {
  expect(diagnosticGrantForBuild(env, () => record)).toBeNull()
  const files = imageAiBuildFiles(env, () => record)
  expect(files.validation).toContain('diagnosticGrant: string | null = null')
  expect(files.validation).toContain('validationGrant: number | null = null')
})

it('keeps both entry points closed for Production, Preview, local, checkout mismatch or unavailable Git', () => {
  for (const other of [{}, { ...env, NETLIFY: 'false' }, { ...env, COMMIT_REF: '' },
    { ...env, CONTEXT: 'deploy-preview' }, { ...env, CONTEXT: 'production', BRANCH: 'main' },
    { ...env, CONTEXT: 'production' }, { ...env, BRANCH: 'feature' }]) {
    expect(diagnosticGrantForBuild(other, merge)).toBeNull()
    expect(imageAiBuildFiles(other, merge).validation).not.toContain('owner-final-five-v1')
  }
  expect(diagnosticGrantForBuild(env, () => { throw new Error('missing checkout') })).toBeNull()
})
