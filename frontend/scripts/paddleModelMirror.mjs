// PaddlePaddle also publishes the same two files per model without their tar container.
// Retain the upstream GNU tar metadata so the normal archive SHA-256 check still applies.
const models = {
  'models/PP-OCRv6_tiny_det.tar': ['PP-OCRv6_tiny_det_onnx', '2ba1506c0380b8f0b03dd142459aac66d4421f6c', 1780985747],
  'models/PP-OCRv6_tiny_rec.tar': ['PP-OCRv6_tiny_rec_onnx', '2612ab37152ae0a677521bae4e1e3d4fb4cf7c30', 1780988763],
}

function tarEntry(path, modified, bytes) {
  const header = Buffer.alloc(512)
  const octal = (offset, value, digits) => header.write(value.toString(8).padStart(digits, '0'), offset)
  header.write(path)
  octal(100, bytes ? 0o644 : 0o755, 7)
  octal(108, 1029, 7)
  octal(116, 1030, 7)
  octal(124, bytes?.length ?? 0, 11)
  octal(136, modified, 11)
  header.fill(32, 148, 156)
  header.write(bytes ? '0' : '5', 156)
  header.write('ustar  ', 257)
  header.write('zhangyue66', 265)
  header.write('zhangyue66', 297)
  octal(148, header.reduce((sum, byte) => sum + byte, 0), 6)
  header[154] = 0
  return bytes ? Buffer.concat([header, bytes], 512 + Math.ceil(bytes.length / 512) * 512) : header
}

export async function mirroredPaddleTar(relative, download) {
  const [repo, revision, modified] = models[relative]
  const directory = repo + '_infer/'
  const root = 'https://huggingface.co/PaddlePaddle/' + repo + '/resolve/' + revision + '/'
  const parts = [tarEntry(directory, modified)]
  for (const file of ['inference.onnx', 'inference.yml']) {
    parts.push(tarEntry(directory + file, modified, await download(root + file, 60000)))
  }
  // Two end blocks, padded to the original 20-block record boundary.
  const length = parts.reduce((sum, part) => sum + part.length, 1024)
  return Buffer.concat(parts, Math.ceil(length / 10240) * 10240)
}
