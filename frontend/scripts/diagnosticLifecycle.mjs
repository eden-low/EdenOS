import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { tsImport } from 'tsx/esm/api'
      await wait(visibleText('A differs · B differs · C absent'), 'local numeric comparison')
      assert(!await evaluate('lab.counts.actions || lab.inspect().editorMounted'))
const { extractSingleReceipt, takeValidationAmount } = await tsImport('../server/receiptExtraction.ts', import.meta.url)
const { unitImageExecution } = await tsImport('../server/testSupport/imageAi.ts', import.meta.url)
const type = 'document.querySelector(\'[aria-label="Sample type"]\')'
const outcome = 'document.querySelector(\'[aria-label="Outcome"]\')'
const panel = 'document.querySelector(\'section[aria-label="Amount diagnostics"]\')'
const checkbox = 'document.querySelector("input[type=checkbox]")'
const progress = 'document.querySelector(\'section[aria-label="Validation progress"]\')'
const picker = 'document.querySelector("#receipt-file")'
const sampleTypes = ['GrabFood','GrabCar','GrabMart','TNG Payment','DuitNow Transfer','Apple Services','ShopeePay','Refund','Cashback','Other']

async function synthetic(transactionEvidence, amountEvidence, amountSen) {
  const input = { transactionEvidence, amountEvidence, amountSen, merchant: transactionEvidence ? null : 'Synthetic Cafe',
    receiptDate: '2026-12-30', dateEvidence: '30/12/2026', statusEvidence: transactionEvidence ? '成功' : '已支付',
    purchaseContext: transactionEvidence ? 'TNG' : 'GrabFood', category: null, ambiguousAmount: false }
  const result = await extractSingleReceipt({ extract: async () => input },
    { image: new Uint8Array(), mimeType: 'image/jpeg' }, 'synthetic',
    { ...unitImageExecution, validationAmounts: true })
  return { ...result, validationAmount: takeValidationAmount(result) }
}

export async function runDiagnostic({ device, evaluate, wait, button, inspect, shot, session, openPicker, imageBytes, visibleText, results }) {
  async function checkSelect(id, title) {
    const name = device + '-' + title
    await evaluate('document.getElementById(' + JSON.stringify(id) + ').scrollIntoView({behavior:"instant",block:"center"})')
    await shot(name)
    const png = await readFile(path.join(process.argv[2], name + '.png'))
    const { ratio } = await evaluate('lab.pixelContrast(' + JSON.stringify(id) + ',' + JSON.stringify(png.toString('base64')) + ')')
    assert(ratio >= 4.5, name + ' contrast ' + ratio)
    console.log(name, 'contrast', ratio)
  }
  const choose = async (node, value) => {
    await wait(node + '?.disabled === false', 'select ' + value)
    await evaluate(node + '.value=' + JSON.stringify(value) + ';' + node + '.dispatchEvent(new Event("change",{bubbles:true}))')
    await wait(node + '.value === ' + JSON.stringify(value), 'selected ' + value)
  }
  const record = async (name, sends = 0, actions = 0) => {
    const id = device + '-diagnostic-' + name
    const { counts, urls, storageUnchanged } = await inspect()
    assert.deepEqual([counts.sends, counts.actions || 0, counts.invalid, counts.records, counts.external, counts.storage, urls, storageUnchanged],
      [sends, actions, 0, 0, 0, 0, 0, true], id)
    results.push({ id, failed: [], counts })
    console.log(id, 'ok')
  }
  const select = async sample => {
    await choose(type, sample)
    await session.select(imageBytes)
    await wait(checkbox + '?.disabled===false', 'redacted preview')
    assert(await evaluate('lab.button("Confirm one upload").disabled'))
    await evaluate(checkbox + '.click()')
  }
  const confirm = async name => {
    await choose(outcome, name)
    await wait(checkbox + '?.disabled===false', 'explicit score')
    await evaluate(checkbox + '.click()')
    await button(name === 'Wrong Direction' || name === 'Unknown' || name === 'Wrong Amount' &&
      await evaluate('location.search.includes("protected")') ? 'Report and stop' : 'Confirm review')
  }
  await openPicker(device, '&initial=unopened')
  await wait('lab.button("Start 72-hour window")', 'manual start')
  assert(!await evaluate(picker + ' || lab.counts.actions || lab.counts.sends'))
  await evaluate('lab.declineOpen=true')
  await button('Start 72-hour window')
  assert(!await evaluate('lab.counts.actions'))
  await evaluate('lab.declineOpen=false')
  await shot(device + '-unopened')
  await button('Start 72-hour window')
  await wait(picker, 'picker after deliberate opening')
  assert.deepEqual(await evaluate('Array.from(' + type + '.options,o=>o.value).slice(1)'), sampleTypes)
  await choose(type, 'GrabCar')
  await checkSelect('diagnostic-sample', 'sample')
  await evaluate('lab.picker=' + picker + '; lab.event("blur")')
  await wait('!'+ type, 'masked picker')
  assert(await evaluate('lab.picker===' + picker))
  await session.select(imageBytes)
  await evaluate('lab.event("focus")')
  await wait(checkbox + '?.disabled===false', 'stable picker across blur')
  await evaluate(checkbox + '.click()')
  await choose(type, 'GrabMart')
  await wait(checkbox + '.checked===false', 'changed type revokes consent')
  await evaluate('lab.button("Confirm one upload").scrollIntoView({behavior:"instant",block:"center"})')
  await shot(device + '-preview')
  await button('Skip without uploading')
  await wait(visibleText('No allowance used'), 'skip before sending')
  await record('manual-open-skip', 0, 1)
  await evaluate('lab.button("Stop validation").closest("details").querySelector("summary").click();lab.declineStop=true')
  await checkSelect('diagnostic-stop', 'stop')
  await button('Stop validation')
  assert.equal(await evaluate('lab.counts.actions'), 1)
  await evaluate('lab.declineStop=false')
  await button('Stop validation')
  await wait(visibleText('Validation stopped'), 'confirmed stop')
  assert(!await evaluate(picker + ' || lab.button("Stop validation")'))
  await record('danger-stop', 0, 2)
  for (const initial of ['expired','complete','halted','waiting','held']) {
    await openPicker(device, '&initial=' + initial)
    await wait(progress, initial)
    assert(!await evaluate(picker + ' || lab.button("Start 72-hour window")'))
    if (initial === 'held') {
      assert.deepEqual(await evaluate('Array.from(' + outcome + '.options, o=>o.value).slice(1)'), ['Missing Amount','Sample Mismatch','Technical Failure','Skipped'])
      await confirm('Missing Amount')
      await wait(picker, 'review left 4 attempts')
      assert.equal(await evaluate('lab.quota.remaining'), 4)
    }
    await record(initial, 0, Number(initial === 'held'))
  }
  await openPicker(device, '&initial=held&technical')
  await wait(outcome, 'settled technical failure')
  assert.deepEqual(await evaluate('Array.from(' + outcome + '.options, o=>o.value).slice(1)'), ['Technical Failure'])
  await confirm('Technical Failure')
  await wait('lab.button("Next sample")', 'explicit next sample')
  await button('Next sample')
  assert.deepEqual(await evaluate('[lab.grade,lab.quota.used,lab.quota.remaining,lab.quota.failed]'), ['Technical Failure',1,4,1])
  await record('technical-recovery', 0, 1)
  await openPicker(device, '&initial=unopened&offline-once')
  await wait(visibleText('Status not confirmed'), 'status offline')
  await button('Check status')
  await wait('lab.button("Start 72-hour window")', 'read-only status recovery')
  assert(!await evaluate(picker + ' || lab.counts.actions || lab.counts.sends'))
  await record('status-recovery')
  const cases = [
    ['cashback', 'Cashback', '现金回扣', '+RM0.01', 1, 'MYR 0.01', 'None', 'Partial'],
    ['transfer', 'DuitNow Transfer', 'DuitNow Transfer', '-RM276.00', 27600, 'MYR 276.00', 'None', 'Passed'],
    ['refund', 'Refund', 'Refund', '+RM0.10', 10, 'MYR 0.10', 'None', 'Wrong Merchant'],
    ['mismatch', 'Refund', '现金回扣', '+RM0.01', 1, 'MYR 0.01', 'None', 'Sample Mismatch'],
    ['blank', 'Cashback', '现金回扣', '+RM0.01', 2, 'None', 'None', 'Wrong Amount'],
    ['protected', 'GrabFood', null, '总价 RM23.00', 2300, 'MYR 23.00', 'MYR 23.00', 'Wrong Amount'],
    ['direction', 'GrabFood', null, '总价 RM23.00', 2300, 'MYR 23.00', 'MYR 23.00', 'Wrong Direction'],
  ]
  for (const [kind, sample, transaction, amount, sen, review, expense, grade] of cases) {
    const data = await synthetic(transaction, amount, sen)
    await openPicker(device, '&' + kind)
    await select(sample)
    assert(!await evaluate('document.body.innerText.split("\\n").includes("0")'))
    await button('Confirm one upload')
    await wait('lab.release && lab.counts.sends===1', 'one confirmed request')
    await evaluate('lab.syntheticResult=' + JSON.stringify(data) + '; lab.release()')
    await wait(panel + ' && ' + outcome, 'diagnostic result ' + kind)
    const rows = await evaluate('Array.from(' + panel + '.querySelectorAll("dd:first-of-type"), node=>node.textContent)')
    assert.deepEqual(rows, ['MYR ' + (sen / 100).toFixed(2), review, expense])
    assert(!await evaluate('lab.inspect().urls || lab.inspect().editorMounted || lab.counts.actions || ' + picker))
    assert(await evaluate(visibleText('Unverified') + ' && ' + visibleText('c0ffeec0-1a2b-4abc-8123-0123456789ab') + ' && ' +
      visibleText('gemini-3.5-flash-lite')))
    assert(await evaluate(panel + '.scrollWidth <= ' + panel + '.clientWidth + 1'))
    await shot(device + '-' + kind)
    if (kind === 'cashback') {
      await evaluate('lab.event("blur");lab.event("hidden")')
      await wait('!' + panel + ' && !' + outcome, 'candidate masked')
      await evaluate('lab.event("visible");lab.event("focus")')
      await wait(panel, 'candidate after short switch')
      await evaluate('lab.lock()')
      await wait('lab.locked && !' + panel, 'candidate cleared on lock')
      await evaluate('lab.unlock()')
      await wait('!lab.locked && ' + visibleText('Candidate unavailable'), 'unlock after clearing')
      assert(!await evaluate(panel))
    }
    if (kind === 'refund') {
      await evaluate('document.querySelector("input[inputmode=decimal]").closest("details").querySelector("summary").click()')
      await evaluate('lab.edit=document.querySelector("input[inputmode=decimal]");' +
        'Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(lab.edit,"19.87");' +
        'lab.edit.dispatchEvent(new Event("input",{bubbles:true}))')
      await wait('!' + outcome, 'local correction never used as original grade')
      await button('Discard my edit to score the original')
      await wait(outcome, 'restore original score')
    }
    if (kind === 'transfer') {
      await checkSelect('diagnostic-outcome', 'review')
    }
    if (kind === 'mismatch') {
      assert.deepEqual(await evaluate('Array.from(' + outcome + '.options,o=>o.value).slice(1)'), ['Wrong Direction','Sample Mismatch','Unknown'])
    }
    await confirm(grade)
    const halt = kind === 'protected' || kind === 'direction'
    await wait(halt ? visibleText('Validation stopped') : visibleText('Review recorded'), 'score applied ' + grade)
    assert.deepEqual(await evaluate('[lab.grade,lab.quota.used,lab.quota.remaining,lab.quota.state]'), [grade,1,4,halt?'halted':'ready'])
    assert(!await evaluate(panel))
    await record(kind, 1, 1)
  }
  for (const kind of ['takeover','cancel','account','lock','timeout','no-proof','bad-worksheet','rejected','clock']) {
    await openPicker(device, '&' + kind)
    await select('Cashback')
    if (kind === 'clock') {
      await evaluate('lab.event("visible", 72*3600000 + 1000)')
      await wait(visibleText('Window expired'), 'timer guard')
      assert(!await evaluate('lab.button("Confirm one upload")'))
      await record(kind)
      continue
    }
    if (kind === 'rejected') {
      await evaluate('lab.decline=true')
      await button('Confirm one upload')
      await button('Exit without saving')
      await wait('!' + picker, 'declined consent')
      await record(kind)
      continue
    }
    await evaluate('lab.send=lab.button("Confirm one upload");lab.send.click();lab.send.click()')
    await wait('lab.release && lab.counts.sends===1', 'one request in progress ' + kind)
    const data = await synthetic('Cashback', '+RM0.01', 1)
    if (kind === 'takeover') await button('Use device now')
    if (kind === 'cancel') await button('Exit without saving')
    if (kind === 'account') await evaluate('lab.switchAccount()')
    if (kind === 'lock') await evaluate('lab.lock()')
    if (['takeover', 'cancel', 'account', 'lock'].includes(kind)) {
      await wait('!lab.inspect().urls', kind + ' image released')
    }
    await evaluate('lab.syntheticResult=' + JSON.stringify(data) + '; lab.release()')
    if (kind === 'takeover') await wait(visibleText('Switched to device'), 'independent local result')
    if (kind === 'lock') {
      await wait('lab.locked', 'real lock during read')
      await evaluate('lab.unlock()')
      await wait('!lab.locked', 'unlock without upload')
    }
    if (kind === 'timeout' || kind === 'no-proof' || kind === 'bad-worksheet') {
      await wait(visibleText('Status not confirmed'), kind)
      assert(!await evaluate(panel + ' || ' + outcome + ' || ' + visibleText('Review amount ·')))
      await button('Check status')
      await wait(visibleText(kind === 'timeout' ? 'Validation stopped' : 'Use the original result'), 'status cannot revive unbound results')
    }
    await inspect()
    assert(!await evaluate(panel + ' || ' + outcome + ' || ' + visibleText('Unverified ·') + ' || ' + visibleText('MYR 0.01')))
    await record(kind, 1)
  }
  for (const issue of ['guest','wrongUser']) {
    await openPicker(device, '&' + issue)
    await wait(issue === 'guest' ? picker : visibleText('Status not confirmed'), 'rejected ' + issue)
    assert(!await evaluate(progress + ' || lab.button("Start 72-hour window") || lab.button("Confirm one upload")'))
    await record(issue)
  }
}
