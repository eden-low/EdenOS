// Release assets are independent of diagnostic flags and never enabled by a URL parameter.
export function shipsSiteAssets(env) {
  return env.NETLIFY === 'true' && (
    (env.CONTEXT === 'branch-deploy' && env.BRANCH === 'staging') ||
    (env.CONTEXT === 'production' && env.BRANCH === 'main')
  )
}
