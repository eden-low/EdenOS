// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { shipsSiteAssets } from '../scripts/siteRelease.mjs'
import { stagingBuildMetadata } from '../scripts/stagingBuildMetadata'
import { isStagingDiagnosticsBuild, receiptTimingGrantForBuild } from '../scripts/prepareCosmosDiagnostics'

describe('release assets', () => {
  it.each([
    ['true', 'production', 'main', true],
    ['true', 'branch-deploy', 'staging', true],
    ['true', 'deploy-preview', 'main', false],
    ['true', 'branch-deploy', 'main', false],
    ['true', 'production', 'staging', false],
    ['true', 'branch-deploy', 'feature', false],
    ['false', 'production', 'main', false],
  ] as const)('limits the OCR and artwork build to the intended site (%s, %s, %s)', (NETLIFY, CONTEXT, BRANCH, expected) => {
    const env = { NETLIFY, CONTEXT, BRANCH, COMMIT_REF: 'a'.repeat(40) }
    expect(shipsSiteAssets(env)).toBe(expected)
    if (CONTEXT === 'production') {
      expect(isStagingDiagnosticsBuild(env)).toBe(false)
      expect(stagingBuildMetadata(env)).toBeNull()
      expect(receiptTimingGrantForBuild(env)).toBeNull()
    }
  })
})
