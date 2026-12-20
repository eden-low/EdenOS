// Only the fixed inventory belongs in Git. Neither storage credentials nor media bytes are build inputs.
export const stagingArtwork = [
  { file: 'river-v1/boot-desktop.mp4', bytes: 3769124, sha256: '252c40b9b173601e834626500f886226ee11a9dc69d981f2cd35bf9b800f000f' },
  { file: 'river-v1/boot-mobile.mp4', bytes: 4416512, sha256: 'c8954f3ee3dcb3d2842bf3031e10fd5dd20f612f6bf7d12351853b1faae580a6' },
  { file: 'river-v1/river-dawn.webp', bytes: 349258, sha256: '8640ad6be9e3067a35ca757cb28994573c4d05f02c838035a8f4c6302d8db24a' },
  { file: 'river-v1/river-day.webp', bytes: 407524, sha256: 'feef9a3e93196774c2b1cbdcb923e7a873e6d1b0832b892a2b2f82ae9c422021' },
  { file: 'river-v1/river-nap.webp', bytes: 446644, sha256: '1d8332dafead4d9926763cc4987e7f3ba4a9d933e0b228c319fea47a7df1c0f8' },
  { file: 'river-v1/river-rain.webp', bytes: 411164, sha256: 'f1c25e7c38bbcc9d2d9c99cd511070f92bd13a3a60ce0bf4f4efece8e5f2c79a' },
  { file: 'river-v1/river-dusk.webp', bytes: 337100, sha256: '75eb1ab225be9916b00d0f9e72d89a72f39a6a7416e3d251773043b71c33c4ff' },
  { file: 'river-v1/river-night.webp', bytes: 142820, sha256: '13fdf24df1f89a8e1ea4dd9f412afe61a62466b483cfc870c0fe4f6cd6cb0ff9' },
  { file: 'river-v1/river-stars.webp', bytes: 144374, sha256: '86820ef238b0730c12965b710e9b62d418f550c35c928ebeb14190289a851b9d' },
  { file: 'visuals-v1/cinema-desktop.webp', bytes: 272694, sha256: '95daf27e5a43c14fb3f60ed48482ae9b1dc5785c45e17b00816833188d630030' },
  { file: 'visuals-v1/cinema-mobile.webp', bytes: 429030, sha256: '0887455a4845a0df1bd80ba2b402e3a02d114469650e31827a49e47a4aca49be' },
  { file: 'visuals-v1/study.webp', bytes: 138900, sha256: 'a0b3391d51f4ec72dd56640cba93212d8f470b21d4d752a8c5cdbd21fedc8bf5' },
  { file: 'visuals-v1/pool.webp', bytes: 207452, sha256: 'b7f416f7d7884aede9f5b11ae2eaa1dd9277748185cd023e57b49b9d8bfdc9ef' },
  { file: 'visuals-v1/records.webp', bytes: 147322, sha256: '5147d2a25961ace8aef2288119659f43b0ebe71db209aac80d0d066305028ad4' },
  { file: 'visuals-v1/review.webp', bytes: 111826, sha256: 'd5442e7cfedee0aa6190eaf51b5d08ef3803e22242a2d97cc08ad7c7247d74ea' },
  { file: 'visuals-v1/room.webp', bytes: 151262, sha256: '381a9c1762a650f4aa971835a39ea3790896e0be9a346e139a9c2cd76d870770' },
] as const

export const artworkStore = 'edenos-staging-illustrations-v1'
export const findArtwork = (file: string) => stagingArtwork.find((entry) => entry.file === file)
