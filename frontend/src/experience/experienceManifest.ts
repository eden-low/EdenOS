export const experienceFiles = {
  desktop: 'boot-desktop.mp4',
  mobile: 'boot-mobile.mp4',
  dawn: 'river-dawn.webp',
  day: 'river-day.webp',
  nap: 'river-nap.webp',
  rain: 'river-rain.webp',
  dusk: 'river-dusk.webp',
  night: 'river-night.webp',
  stars: 'river-stars.webp',
} as const

export type ExperienceFileId = keyof typeof experienceFiles
export type ExperienceAsset = { url: string; bytes: number; sha256: string }
export type ExperienceManifest = {
  schema: 1
  version: string
  access: 'protected' | 'public'
  files: Record<ExperienceFileId, ExperienceAsset>
}

export function parseExperienceManifest(raw: string): ExperienceManifest {
  const value = JSON.parse(raw) as ExperienceManifest | null
  if (!value || value.schema !== 1 || typeof value.version !== 'string' || !/^[a-z0-9][a-z0-9.-]{0,63}$/.test(value.version) ||
      (value.access !== 'protected' && value.access !== 'public') || !value.files ||
      Object.keys(value.files).length !== Object.keys(experienceFiles).length) {
    throw new Error('Invalid Longniang media manifest')
  }
  for (const key of Object.keys(experienceFiles) as ExperienceFileId[]) {
    const file = value.files[key]
    const name = experienceFiles[key]
    const assetPath = file && typeof file.url === 'string' ? file.url : ''
    const url = new URL(assetPath, 'https://eden.invalid')
    const publicPath = `/media/longniang/public/${value.version}/${name}`
    if (!file || !/^([a-f0-9]{64})$/.test(file.sha256) || !Number.isSafeInteger(file.bytes) || file.bytes <= 0 ||
        file.bytes > (name.endsWith('.webp') ? 2_000_000 : 40_000_000) ||
        assetPath.includes('\\') || !assetPath.endsWith(`/${value.version}/${name}`) ||
        !(assetPath.startsWith('/') && !assetPath.startsWith('//') || assetPath.startsWith('https://')) ||
        url.username || url.password || url.search || url.hash ||
        (value.access === 'public' && name.endsWith('.webp') && assetPath !== publicPath) ||
        (value.access === 'protected' && url.pathname.startsWith('/media/longniang/public/'))) {
      throw new Error(`Invalid Longniang media entry: ${key}`)
    }
  }
  return value
}
