export function hardenPaddleWorker(source) {
  const edit = (before, after) => {
    if (source.split(before).length !== 2) throw new Error('Unexpected Paddle SDK fragment: ' + before.slice(0, 84))
    source = source.replace(before, () => after)
  }
  const section = (first, next, transform) => {
    const start = source.indexOf(first)
    const end = source.indexOf(next, start + first.length)
    if (start < 0 || end < 0) throw new Error('Missing Paddle SDK section: ' + first)
    const before = source.slice(start, end)
    edit(before, transform(before))
  }
  edit(`async function runInference(session, inputTensor) {
  const inputName = session.inputNames[0];
  const outputMap = await session.run({ [inputName]: inputTensor });
  return outputMap[session.outputNames[0]];
}`, `async function runInference(session, inputTensor, parseOutput) {
  let outputMap;
  try {
    outputMap = await session.run({ [session.inputNames[0]]: inputTensor });
    return parseOutput(outputMap[session.outputNames[0]]);
  } finally {
    for (const tensor of new Set([inputTensor, ...Object.values(outputMap ?? {})])) tensor.dispose();
  }
}
// OpenCV objects transfer ownership only when returned by cropByPoly.
function withCvMats(operation) {
  const owned = [];
  const track = mat => { owned.push(mat); return mat; };
  let result;
  try { result = operation(track); return result; }
  finally {
    for (const mat of owned.reverse()) if (mat !== result) mat.delete();
  }
}`)
  edit(`const fullOutput = await runInference(sessionState.session, inputTensor);
        const internals = postprocess$1(runCtx, fullOutput, preps, params);`,
  'const internals = await runInference(sessionState.session, inputTensor, output => postprocess$1(runCtx, output, preps, params));')
  edit(`const output = await runInference(sessionState.session, inputTensor);
        const batchResults = postprocess(output, charDict);`,
  'const batchResults = await runInference(sessionState.session, inputTensor, output => postprocess(output, charDict));')
  edit('tensor: new ort.Tensor("float32", chw, [1, 3, dstH, dstW]),','chw,')
  edit('const chw = prep.tensor.data;','const { chw } = prep;')
  edit('const { cv, ort, config } = context;\n  const srcW = sourceMat.cols;', 'const { cv, config } = context;\n  const srcW = sourceMat.cols;')
  section('    const boxes = decodeDetOutput(\n', '    items.push({ prep, boxes });', before => `    let boxes;
    try {
${before.replace('    const boxes = ', '    boxes = ').trimEnd().split('\n').map(line => '  ' + line).join('\n')}
    } finally {
      planeTensor.dispose();
    }
`)
  function protect(first, next, anchor, allocations) {
    section(first, next, body => {
      const at = body.indexOf(anchor)
      if (at < 0) throw new Error('Missing OpenCV ownership boundary')
      let owned = body.slice(at).trimEnd()
      owned = owned.slice(0, -1).trimEnd()
      for (const [statement, value] of allocations) {
        if (!owned.includes(statement)) throw new Error('Missing OpenCV allocation: ' + statement)
        owned = owned.replace(statement, value)
      }
      owned = owned.replace(/^\s*\w+\.delete\(\);$/gm, '')
      return body.slice(0, at) + '  return withCvMats(track => {\n' +
        owned.split('\n').filter(line => line.trim()).map(line => '  ' + line).join('\n') + '\n  });\n}\n'
    })
  }
  protect('function getMiniBoxFromPoints(', 'function boxScoreFast(', '  const contour =', [
    ['cv.matFromArray(points.length, 1, cv.CV_32FC2, flat);','track(cv.matFromArray(points.length, 1, cv.CV_32FC2, flat));'],
  ])
  protect('function boxScoreFast(', 'const DET_BOX_MIN_SIZE', '  const roi =', [
    ['predMat.roi(new cv.Rect(minX, minY, rw, rh2));','track(predMat.roi(new cv.Rect(minX, minY, rw, rh2)));'],
    ['cv.Mat.zeros(rh2, rw, cv.CV_8UC1);','track(cv.Mat.zeros(rh2, rw, cv.CV_8UC1));'],
    ['cv.matFromArray(shifted.length, 1, cv.CV_32SC2, flat);','track(cv.matFromArray(shifted.length, 1, cv.CV_32SC2, flat));'],
    ['new cv.MatVector();','track(new cv.MatVector());'],
  ])
  const resized = [
    ['const resized = new cv.Mat();','const resized = track(new cv.Mat());'],
    ['const bgr = new cv.Mat();','const bgr = track(new cv.Mat());'],
  ]
  protect('function preprocessSample$1(', 'function getDetMap(', '  const resized =', resized)
  protect('function preprocessSample(context,', 'function createBatchTensor(', '  const resized =', resized)
  protect('function cropByPoly(', 'var opencv$1', '  const srcTri =', [
    ['const srcTri = cv.matFromArray(', 'const srcTri = track(cv.matFromArray('],
    ['  ]);','  ]));'],
    ['cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, cropW, 0, cropW, cropH, 0, cropH]);',
      'track(cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, cropW, 0, cropW, cropH, 0, cropH]));'],
    ['cv.getPerspectiveTransform(srcTri, dstTri);','track(cv.getPerspectiveTransform(srcTri, dstTri));'],
    ['const warped = new cv.Mat();','const warped = track(new cv.Mat());'],
    ['const rotated = new cv.Mat();','const rotated = track(new cv.Mat());'],
  ])
  protect('function decodeDetOutput(', 'const DEFAULT_REC_ALPHANUMERIC_DICT', '  const pred =', [
    ['cv.matFromArray(h, w, cv.CV_32FC1, data);','track(cv.matFromArray(h, w, cv.CV_32FC1, data));'],
    ['cv.matFromArray(h, w, cv.CV_8UC1, maskData);','track(cv.matFromArray(h, w, cv.CV_8UC1, maskData));'],
    ['new cv.MatVector();','track(new cv.MatVector());'],
    ['new cv.Mat();','track(new cv.Mat());'],
    ['    const contour = contours.get(i);','    withCvMats(trackContour => {\n      const contour = trackContour(contours.get(i));'],
    ['    boxes.push({ poly, score });','    boxes.push({ poly, score });\n    });'],
  ])
  // Continue inside the short-lived contour callback exits that contour only.
  section('function decodeDetOutput(', 'const DEFAULT_REC_ALPHANUMERIC_DICT', body => body.replaceAll('        continue;', '        return;'))
  section('    const [detModel, recModel] = await paddleStage("ortSessions"', '    this.modelConfig =', before => {
    const args = before.match(/createDetModel\(\{[\s\S]+?\n      \}\)/u)?.[0]
    const rec = before.match(/createRecModel\(\{[\s\S]+?\n      \}\)/u)?.[0]
    if (!args || !rec) throw new Error('Unexpected ONNX session wrappers')
    return `    await paddleStage("ortSessions", async () => {
      this.detModel = await ${args};
      try {
        this.recModel = await ${rec};
      } catch (error) {
        await this.disposeModelsOnly().catch(() => {});
        throw error;
      }
    });
`
  })
  edit('return withTimeout(createSession(ort, modelBytes, providerCandidates), 6e4, "Detection model");',
    'return createSession(ort, modelBytes, providerCandidates);')
  edit(`return withTimeout(
    createSession(ort, modelBytes, providerCandidates),
    6e4,
    "Recognition model"
  );`, 'return createSession(ort, modelBytes, providerCandidates);')
  edit(`    var _a, _b;
    await Promise.all([(_a = this.detModel) == null ? void 0 : _a.dispose(), (_b = this.recModel) == null ? void 0 : _b.dispose()]);
    this.detModel = null;
    this.recModel = null;`, `    const det = this.detModel;
    const rec = this.recModel;
    this.detModel = null;
    this.recModel = null;
    try { await det?.dispose(); } finally { await rec?.dispose(); }`)
  edit(`          for (let boxIdx = 0; boxIdx < detBoxes.length; boxIdx += 1) {
            cropMats.push(cropByPoly(cv, sourceImages[imgIdx].mat, detBoxes[boxIdx].poly));
          }
          try {`, `          try {
            for (let boxIdx = 0; boxIdx < detBoxes.length; boxIdx += 1) {
              cropMats.push(cropByPoly(cv, sourceImages[imgIdx].mat, detBoxes[boxIdx].poly));
            }`)
  edit(`const sourceImages = await paddleStage("preprocess", () => Promise.all(batchSources.map(source => sourceToMat(cv, source))));
      try {`, `const sourceImages = [];
      try {
        await paddleStage("preprocess", () => {
          for (const source of batchSources) sourceImages.push(sourceToMat(cv, source));
        });`)
  edit("const url=new URL('./opencv-4.10.0.wasm',import.meta.url)", "const url=paddleAsset('/ocr-assets/paddle/opencv-4.10.0.wasm')")
  return source
}
