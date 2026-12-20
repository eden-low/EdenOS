import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { experienceFiles, parseExperienceManifest, type ExperienceFileId } from '../src/experience/experienceManifest'

const [manifestPath, sourceDirectory, outputDirectory] = process.argv.slice(2)
if (!manifestPath || !sourceDirectory || process.argv.length > 5) {
  throw new Error('Usage: tsx scripts/verifyLongniangMedia.ts manifest.json source-directory [approved-output-directory]')
}
const manifest = parseExperienceManifest(await readFile(manifestPath, 'utf8'))
const source = resolve(sourceDirectory)
const entries = Object.entries(experienceFiles) as [ExperienceFileId, string][]

// Keep the verified bytes so publication never rereads a mutable input file.
const verified = new Map<string, Buffer>()
for (const [id, fileName] of entries) {
  const file = await readFile(join(source, fileName))
  const expected = manifest.files[id]
  if (file.length !== expected.bytes || createHash('sha256').update(file).digest('hex') !== expected.sha256) {
    throw new Error(`Longniang media integrity mismatch: ${fileName}`)
  }
  if (outputDirectory) verified.set(fileName, file)
}
if (outputDirectory) {
  const output = resolve(outputDirectory)
  if (output === source) throw new Error('Supply a separate approved output directory')
  await mkdir(output, { recursive: true })
  for (const [fileName, bytes] of verified) {
    const target = join(output, fileName)
    try {
      await writeFile(target, bytes, { flag: 'wx' })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      if (!(await readFile(target)).equals(bytes)) throw new Error(`A different asset already exists at ${target}`)
    }
  }
}
console.log(`Longniang media ${manifest.version}: ${entries.length} SHA-256 checks passed`)
