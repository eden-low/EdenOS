// Run against the Longniang preview with its isolated demo Firebase emulators.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createBrowserSession } from './browserSession.mjs'

const origin = process.env.EDENOS_NAV_PREVIEW_ORIGIN ?? 'http://127.0.0.1:4188'
const source = await (await fetch(origin + '/src/lib/firebase.ts')).text()
assert.match(source, /demo-edenos-longniang/)
assert.match(source, /__ui_auth/)

const output = path.resolve(process.argv[2] ?? 'artifacts/browser-validation/desktop-navigation')
await mkdir(output, { recursive: true })
const session = await createBrowserSession()
const { send, evaluate, waitFor } = session
const sizes = [[1200, 480], [1200, 560], [1200, 620], [1200, 649], [1200, 650], [1200, 651], [1280, 720], [1366, 768], [1440, 900]]
const routes = [
  ['Today', '/'], ['Finance', '/expenses'], ['Exercise', '/exercise'],
  ['Records', '/records'], ['Review', '/weekly-review'], ['Anime', '/anime'],
  ['Cosmos', '/cosmos'], ['About Eden', '/about'],
]
const buttons = [...routes.map(([label]) => label), 'Account']
const rail = '.desktop-nav'
const tooltip = '[data-desktop-nav-tooltip]'
const button = (label) => `document.querySelector(${JSON.stringify(`${rail} button[aria-label="${label}"]`)})`

async function key(key, code, windowsVirtualKeyCode, text) {
  const event = { key, code, windowsVirtualKeyCode, nativeVirtualKeyCode: windowsVirtualKeyCode }
  await send('Input.dispatchKeyEvent', { type: 'keyDown', ...event, text })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...event })
}

async function viewport(width, height) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
}

try {
  session.onIntercept = ({ requestId, request }) => new URL(request.url).origin === origin
    ? send('Fetch.continueRequest', { requestId })
    : send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' })
  await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
  await send('Network.setBlockedURLs', { urls: [] })
  await viewport(1200, 480)
  await send('Page.navigate', { url: origin + '/?river=dawn' })
  const guest = 'Array.from(document.querySelectorAll("button")).find(button => button.textContent.trim() === "Continue as guest")'
  await waitFor(`!!(${guest})`, 'isolated Guest')
  await evaluate(`(${guest}).click()`)
  await waitFor(button('Today'), 'desktop navigation rail')
  const results = []

  for (const [width, height] of sizes) {
    await viewport(width, height)
    await evaluate(`document.activeElement.blur();document.querySelector('${rail}').scrollTop=0`)
    const start = await evaluate(`(() => {
      const rail = document.querySelector('${rail}');
      const nav = rail.querySelector('nav');
      return { translate: getComputedStyle(nav).translate, navTop: nav.getBoundingClientRect().top,
        logoBottom: rail.querySelector('[aria-label="Eden OS"]').getBoundingClientRect().bottom,
        horizontalOverflow: rail.scrollWidth - rail.clientWidth };
    })()`)
    assert.equal(start.horizontalOverflow, 0, `${width}×${height} creates horizontal overflow`)
    assert.ok(start.navTop >= start.logoBottom, `${width}×${height} overlaps the logo`)
    if (height <= 650) assert.equal(start.translate, 'none')

    await evaluate(`${button('Today')}.focus()`)
    for (let index = 0; index < buttons.length; index++) {
      const label = buttons[index]
      if (index > 0) await key('Tab', 'Tab', 9)
      await waitFor(`document.activeElement === ${button(label)}`, `keyboard focus: ${label} at ${height}px`)
      await waitFor(`(() => {
        const r=document.querySelector('${rail}').getBoundingClientRect(), b=document.activeElement.getBoundingClientRect();
        return b.top >= r.top && b.bottom <= r.bottom
      })()`, `fully visible focus: ${label} at ${height}px`)
      if (index > 0) assert.equal(await evaluate('document.activeElement.matches(":focus-visible")'), true)
    }
    await waitFor(`document.querySelector('${tooltip}')?.textContent === 'Account' && !document.querySelector('${tooltip}').hidden`, 'keyboard tooltip')
    assert.ok(await evaluate(`document.querySelector('${tooltip}').getBoundingClientRect().left > document.querySelector('${rail}').getBoundingClientRect().right`))
    const scrollTop = await evaluate(`document.querySelector('${rail}').scrollTop`)
    if (height === 480) assert.ok(scrollTop > 0, 'keyboard must scroll all the way to Account')
    await key('Escape', 'Escape', 27)
    assert.equal(await evaluate(`!!document.querySelector('${tooltip}')`), false)
    results.push({ width, height, ...start, keyboardDestinations: buttons.length, scrollTop })
    await session.shot(path.join(output, `rail-${width}x${height}.png`))
  }

  await viewport(1200, 480)
  for (const [label, pathname] of [...routes.slice(1), routes[0]]) {
    await evaluate(`${button(label)}.focus()`)
    await key(' ', 'Space', 32, ' ')
    await waitFor(`location.pathname === ${JSON.stringify(pathname)} && ${button(label)}.getAttribute('aria-current') === 'page'`, `route: ${label}`)
  }
  await evaluate(`${button('Today')}.scrollIntoView({block:'nearest'});document.activeElement.blur()`)
  const point = await evaluate(`(() => { const r=${button('Today')}.getBoundingClientRect();return { x:(r.left+r.right)/2,y:(r.top+r.bottom)/2 } })()`)
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point })
  await waitFor(`document.querySelector('${tooltip}')?.textContent === 'Today' && !document.querySelector('${tooltip}').hidden`, 'hover tooltip')
  await session.shot(path.join(output, 'short-rail-tooltip.png'))
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 500, y: 10 })
  await evaluate(`${button('Account')}.focus()`)
  await key(' ', 'Space', 32, ' ')
  await waitFor('document.querySelector(\'[role="dialog"] h2\')?.textContent === "Account"', 'Account keyboard activation')
  await key('Escape', 'Escape', 27)
  await waitFor(`document.activeElement === ${button('Account')}`, 'focus returns from Account')
  assert.deepEqual(session.errors, [])
  await writeFile(path.join(output, 'desktop-navigation.json'), JSON.stringify(results, null, 2))
  console.log(JSON.stringify(results, null, 2))
} finally { await session.close() }
