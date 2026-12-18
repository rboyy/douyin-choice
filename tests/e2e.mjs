// End-to-end smoke tests for the built content script, popup and options page.
// Requires a local Google Chrome (uses Playwright's channel: 'chrome'); no browser download needed.
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import { MOCK_CHROME } from './mock-chrome.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DIST = path.join(ROOT, 'dist')
const CONTENT_JS = path.join(DIST, 'assets/content.js')
const SAMPLE_VIDEO = path.join(ROOT, 'tests/fixtures/sample.webm')

if (!fs.existsSync(CONTENT_JS)) {
  console.error('dist/assets/content.js missing — run `node scripts/build.mjs` first')
  process.exit(1)
}

const COVER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#2f7d6d"/></svg>`
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitFor(fn, label, timeout = 8000) {
  const start = Date.now()
  let last
  while (Date.now() - start < timeout) {
    try {
      last = await fn()
      if (last) return last
    } catch (error) {
      last = error
    }
    await sleep(80)
  }
  throw new Error(`Timeout waiting for ${label}${last instanceof Error ? `: ${last.message}` : ''}`)
}

function pageShell({ title = '抖音', body = '', head = '', script = '' }) {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>${title}</title>${head}
<script>${MOCK_CHROME}</script>
</head><body>${body}
<script>${script}</script>
<script src="https://www.douyin.com/__content.js"></script>
</body></html>`
}

const HOMEPAGE = pageShell({
  title: '抖音-记录美好生活',
  body: `<header id="orig-header">原版顶栏</header>
  <main id="feed">
    <div class="feed-card"><a href="/video/101"><img alt="雪山日出记录" src="https://www.douyin.com/media/cover.svg"></a><span class="author">@山野甲</span></div>
    <div class="feed-card"><a href="/video/102"><img alt="城市夜骑" src="https://www.douyin.com/media/cover.svg"></a><span class="author">@夜行乙</span></div>
  </main>
  <footer id="orig-footer">原版底部</footer>`,
})

function searchPage(query) {
  return pageShell({
    title: `${query} - 抖音搜索`,
    body: `<header id="orig-header">搜索栏</header><main id="results"></main><button id="load-more">加载更多</button>`,
    script: `
      setTimeout(() => {
        document.getElementById('results').innerHTML = [
          ['201', '雪山下的清晨', '旅人甲'],
          ['202', '直播切片：夜市', '带货王'],
          ['203', '猫猫日常', '喵星人'],
        ].map(([id, title, author]) => '<div class="search-card"><a href="/video/' + id + '"><img alt="' + title + '" src="https://www.douyin.com/media/cover.svg"></a><span data-e2e="author">@' + author + '</span></div>').join('');
      }, 250);`,
  })
}

function videoPage(id, title) {
  const pageEndedFlag = `window.__pageEnded = (window.__pageEnded || 0) + 1;`
  return pageShell({
    title: `抖音 - ${title}`,
    head: `<meta property="og:title" content="${title}"><meta property="og:image" content="https://www.douyin.com/media/cover.svg">`,
    body: `<header id="orig-header">原版顶栏</header>
    <main>
      <div class="player-shell">
        <div class="video-wrap"><video id="main-video" src="https://www.douyin.com/media/sample.webm" poster="https://www.douyin.com/media/cover.svg" playsinline></video></div>
        <div class="controls"><button id="like">赞</button></div>
      </div>
      <section class="rec-list"><a href="/video/999"><img alt="推荐视频" src="https://www.douyin.com/media/cover.svg"></a></section>
    </main>
    <aside id="recs"><a href="/video/998">推荐 998</a></aside>`,
    script: `
      document.addEventListener('ended', () => { ${pageEndedFlag} });
      window.__autoplayNext = 0;
      document.getElementById('main-video').addEventListener('ended', () => { window.__videoEnded = true; });`,
  })
}

const NO_VIDEO_PAGE = pageShell({
  title: '抖音 - 缺少视频',
  body: `<header id="orig-header">原版顶栏</header><main id="empty">这里还没有视频</main>`,
})

let passed = 0
const failed = []

async function step(name, fn) {
  const start = Date.now()
  try {
    await fn()
    passed += 1
    console.log(`  ✔ ${name} (${Date.now() - start}ms)`)
  } catch (error) {
    failed.push({ name, error })
    console.error(`  ✘ ${name}: ${error.message.split('\n')[0]}`)
  }
}

// ---------------------------------------------------------------------------
// Static server for popup / options pages
// ---------------------------------------------------------------------------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' }
const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0])
  const file = path.join(DIST, path.normalize(urlPath).replace(/^(\.\.[/\\])+/, ''))
  if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404)
    res.end('not found')
    return
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' })
  fs.createReadStream(file).pipe(res)
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const baseUrl = `http://127.0.0.1:${server.address().port}`

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required'],
})

try {
  // -------------------------------------------------------------------------
  // 1. Content script: home overlay, navigation, bypass
  // -------------------------------------------------------------------------
  console.log('\ncontent · home / routing')
  const contentCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const contentPage = await contentCtx.newPage()
  contentPage.setDefaultTimeout(8000)
  const pageErrors = []
  contentPage.on('pageerror', (error) => pageErrors.push(error.message))

  await contentPage.route('https://www.douyin.com/**', async (route) => {
    const url = new URL(route.request().url())
    const pathname = url.pathname
    if (pathname === '/__content.js') {
      return route.fulfill({ status: 200, contentType: 'text/javascript', body: fs.readFileSync(CONTENT_JS, 'utf8') })
    }
    if (pathname === '/media/sample.webm') {
      return route.fulfill({ status: 200, contentType: 'video/webm', body: fs.readFileSync(SAMPLE_VIDEO) })
    }
    if (pathname === '/media/cover.svg') {
      return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: COVER_SVG })
    }
    if (pathname === '/' || pathname === '/jingxuan' || pathname === '/index') {
      return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: HOMEPAGE })
    }
    if (pathname.startsWith('/search/')) {
      const query = decodeURIComponent(pathname.slice('/search/'.length))
      return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: searchPage(query) })
    }
    const videoMatch = pathname.match(/^\/video\/(\d+)$/)
    if (videoMatch) {
      const id = videoMatch[1]
      if (id === '404') {
        return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: NO_VIDEO_PAGE })
      }
      const titles = { 101: '雪山日出记录', 201: '雪山下的清晨', 202: '直播切片：夜市' }
      return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: videoPage(id, titles[id] || `视频 ${id}`) })
    }
    return route.fulfill({ status: 404, contentType: 'text/plain', body: 'not found' })
  })

  await contentPage.goto('https://www.douyin.com/')
  await step('home overlay replaces the feed', async () => {
    await contentPage.locator('.dyc[data-view="home"]').waitFor({ timeout: 6000 })
    assert.equal(await contentPage.locator('html').evaluate((el) => el.classList.contains('dyc-overlay')), true)
    const hidden = await contentPage.locator('#orig-header').evaluate((el) => getComputedStyle(el).visibility)
    assert.equal(hidden, 'hidden')
    const text = await contentPage.locator('.dyc .hero h1').textContent()
    assert.ok(text && text.length > 0, 'hero heading rendered')
    assert.equal(await contentPage.locator('.dyc .dock-btn').count(), 3)
  })

  await step('home overlay mutes and pauses underlying autoplay media', async () => {
    await contentPage.evaluate(() => {
      const video = document.createElement('video')
      video.id = 'background-video'
      video.src = 'https://www.douyin.com/media/sample.webm'
      video.muted = true
      document.body.append(video)
      return video.play().catch(() => {})
    })
    await waitFor(() => contentPage.locator('#background-video').evaluate((el) => el.paused && el.muted), 'background media silenced')
    await contentPage.locator('#background-video').evaluate((el) => {
      el.muted = false
      return el.play().catch(() => {})
    })
    await waitFor(() => contentPage.locator('#background-video').evaluate((el) => el.paused && el.muted), 'restarted media silenced')
  })

  await step('theme button cycles auto → light → dark and persists', async () => {
    await contentPage.locator('.dyc [data-action="theme"]').click()
    assert.equal(await contentPage.locator('.dyc').getAttribute('data-theme'), 'light')
    await contentPage.locator('.dyc [data-action="theme"]').click()
    assert.equal(await contentPage.locator('.dyc').getAttribute('data-theme'), 'dark')
    const stored = await contentPage.evaluate(() => chrome.storage.local.get('settings'))
    assert.equal(stored.settings.theme, 'dark')
    await contentPage.locator('.dyc [data-action="theme"]').click()
    assert.equal(await contentPage.locator('.dyc').getAttribute('data-theme'), 'auto')
  })

  await step('original page link goes to ?dyc=off and shows bypass pill', async () => {
    await contentPage.locator('.dyc [data-action="original"]').click()
    await contentPage.waitForURL(/dyc=off/, { timeout: 6000 })
    await contentPage.locator('.dyc[data-view="bypass"] .bypass-pill').waitFor({ timeout: 6000 })
    const hidden = await contentPage.locator('#orig-header').evaluate((el) => getComputedStyle(el).visibility)
    assert.notEqual(hidden, 'hidden')
    const box = await contentPage.locator('.dyc .bypass-pill').boundingBox()
    assert.ok(box && box.x > 900 && box.y > 600, `bypass pill at bottom-right, got ${JSON.stringify(box)}`)
  })

  await step('bypass pill restores Choice', async () => {
    await contentPage.locator('.dyc .bypass-pill').click()
    await contentPage.waitForURL((url) => !url.searchParams.has('dyc'), { timeout: 6000 })
    await contentPage.locator('.dyc[data-view="home"]').waitFor({ timeout: 6000 })
  })

  await step('search form navigates and renders extracted cards', async () => {
    await contentPage.locator('.dyc .hero-search input[name="q"]').fill('风景')
    await contentPage.locator('.dyc .hero-search input[name="q"]').press('Enter')
    await contentPage.waitForURL(/\/search\/%E9%A3%8E%E6%99%AF/, { timeout: 6000 })
    await contentPage.locator('.dyc[data-view="search"]').waitFor({ timeout: 6000 })
    await waitFor(async () => (await contentPage.locator('.dyc .card').count()) === 3, '3 search cards')
    const titles = await contentPage.locator('.dyc .card .title').allTextContents()
    assert.deepEqual(titles, ['雪山下的清晨', '直播切片：夜市', '猫猫日常'])
    const authors = await contentPage.locator('.dyc .card .author').allTextContents()
    assert.deepEqual(authors, ['@旅人甲', '@带货王', '@喵星人'])
    const meta = await contentPage.locator('.dyc [data-region="search-meta"]').textContent()
    assert.match(meta, /3 个结果/)
    await waitFor(async () => /3 个结果/.test(await contentPage.locator('.dyc [data-region="search-meta"]').textContent()), 'search settled')
  })

  await step('filters hide matching cards and count blocked results', async () => {
    await contentPage.evaluate(() => chrome.storage.local.set({ filters: ['直播'] }))
    await waitFor(async () => (await contentPage.locator('.dyc .card').count()) === 2, 'filtered to 2 cards')
    const meta = await contentPage.locator('.dyc [data-region="search-meta"]').textContent()
    assert.match(meta, /2 个结果/)
    assert.match(meta, /已屏蔽 1 个/)
    assert.equal(await contentPage.locator('.dyc .card[data-id]').count(), 0)
  })

  await step('all-filtered search shows shield panel', async () => {
    await contentPage.evaluate(() => chrome.storage.local.set({ filters: ['直播', '雪', '猫'] }))
    await waitFor(async () => (await contentPage.locator('.dyc .panel h3').textContent().catch(() => '')).includes('过滤词'), 'all filtered panel')
    assert.equal(await contentPage.locator('.dyc .card').count(), 0)
    await contentPage.evaluate(() => chrome.storage.local.set({ filters: [] }))
    await waitFor(async () => (await contentPage.locator('.dyc .card').count()) === 3, 'cards restored after clearing filters')
  })

  await step('save button toggles watch later and updates dock count', async () => {
    await contentPage.locator('.dyc .save-btn[data-id="203"]').click()
    await waitFor(async () => {
      const out = await contentPage.evaluate(() => chrome.storage.local.get('watchLater'))
      return out.watchLater?.some((v) => v.id === '203')
    }, 'watchLater saved')
    assert.equal(await contentPage.locator('.dyc .save-btn[data-id="203"]').getAttribute('aria-pressed'), 'true')
    assert.equal(await contentPage.locator('.dyc [data-count="watchLater"]').textContent(), '1')
    await contentPage.locator('.dyc .save-btn[data-id="203"]').click()
    await waitFor(async () => {
      const out = await contentPage.evaluate(() => chrome.storage.local.get('watchLater'))
      return !out.watchLater?.some((v) => v.id === '203')
    }, 'watchLater removed')
  })

  // -------------------------------------------------------------------------
  // 2. Focus player
  // -------------------------------------------------------------------------
  console.log('\ncontent · focus player')

  await step('clicking a card opens full-screen player with transition', async () => {
    await contentPage.locator('.dyc .card-open[data-id="201"]').click()
    await contentPage.waitForURL(/\/video\/201$/, { timeout: 6000 })
    await contentPage.locator('.dyc[data-view="focus"] .focus-layer.ready').waitFor({ timeout: 6000 })
    const video = contentPage.locator('.dyc-player-root video')
    await video.waitFor({ timeout: 3000 })
    const info = await video.evaluate((el) => {
      const rect = el.getBoundingClientRect()
      return { w: rect.width, h: rect.height, muted: el.muted, paused: el.paused, inRoot: Boolean(el.closest('.dyc-player-root')) }
    })
    assert.equal(info.inRoot, true)
    assert.ok(info.w !== 0 && info.h !== 0, 'video has size')
    assert.equal(Math.round(info.w), 1280)
    assert.equal(Math.round(info.h), 800)
    assert.equal(info.muted, false)
    const headerDisplay = await contentPage.locator('#orig-header').evaluate((el) => getComputedStyle(el).display)
    assert.equal(headerDisplay, 'none')
    assert.equal(await contentPage.locator('#recs').evaluate((el) => getComputedStyle(el).display), 'none')
    assert.equal(await contentPage.locator('html').evaluate((el) => el.classList.contains('dyc-focus')), true)
  })

  await step('playing records watch history after a short delay', async () => {
    await waitFor(async () => {
      const out = await contentPage.evaluate(() => chrome.storage.local.get('history'))
      return out.history?.some((v) => v.id === '201' && v.title === '雪山下的清晨')
    }, 'history recorded')
  })

  await step('mute and save buttons work in player', async () => {
    await contentPage.locator('.dyc [data-f="mute"]').click()
    await waitFor(() => contentPage.locator('.dyc-player-root video').evaluate((el) => el.muted), 'muted true')
    await contentPage.locator('.dyc [data-f="mute"]').click()
    await waitFor(() => contentPage.locator('.dyc-player-root video').evaluate((el) => !el.muted), 'muted false')
    await contentPage.locator('.dyc [data-f="save"]').click()
    await waitFor(async () => {
      const out = await contentPage.evaluate(() => chrome.storage.local.get('watchLater'))
      return out.watchLater?.some((v) => v.id === '201')
    }, 'saved from player')
    assert.match(await contentPage.locator('.dyc [data-f="save"]').textContent(), /已保存/)
  })

  await step('Escape closes player and returns to search choices', async () => {
    await contentPage.keyboard.press('Escape')
    await contentPage.waitForURL(/\/search\//, { timeout: 6000 })
    await contentPage.locator('.dyc[data-view="search"]').waitFor({ timeout: 6000 })
    await waitFor(async () => (await contentPage.locator('.dyc .card').count()) === 3, 'search cards back')
    assert.equal(await contentPage.locator('html').evaluate((el) => el.classList.contains('dyc-focus')), false)
    assert.equal(await contentPage.locator('.dyc-player-root').count(), 0)
    assert.equal(await contentPage.locator('#orig-header').evaluate((el) => getComputedStyle(el).visibility), 'hidden')
  })

  await step('clicking video surface closes player', async () => {
    await contentPage.locator('.dyc .card-open[data-id="201"]').click()
    await contentPage.waitForURL(/\/video\/201$/, { timeout: 6000 })
    await contentPage.locator('.dyc[data-view="focus"] .focus-layer.ready').waitFor({ timeout: 6000 })
    const video = contentPage.locator('.dyc-player-root video')
    await video.waitFor({ timeout: 3000 })
    await video.click({ position: { x: 640, y: 400 } })
    await contentPage.waitForURL(/\/search\//, { timeout: 6000 })
    await contentPage.locator('.dyc[data-view="search"]').waitFor({ timeout: 6000 })
  })

  await step('ended event is intercepted and shows the end card without auto-next', async () => {
    await contentPage.locator('.dyc .card-open[data-id="202"]').click()
    await contentPage.waitForURL(/\/video\/202$/, { timeout: 6000 })
    await contentPage.locator('.dyc[data-view="focus"] .focus-layer.ready').waitFor({ timeout: 6000 })
    await contentPage.locator('.dyc .ended').waitFor({ state: 'visible', timeout: 6000 })
    assert.match(contentPage.url(), /\/video\/202$/)
    const flags = await contentPage.evaluate(() => ({ pageEnded: window.__pageEnded || 0, videoEnded: window.__videoEnded || false }))
    assert.equal(flags.pageEnded, 0, 'page-level ended listener must be blocked')
    assert.equal(flags.videoEnded || false, false, 'video-level ended listener must be blocked')
    await contentPage.locator('.dyc .ended [data-f="close"]').click()
    await contentPage.waitForURL(/\/search\//, { timeout: 6000 })
    await contentPage.locator('.dyc[data-view="search"]').waitFor({ timeout: 6000 })
  })

  await step('video page without video aborts back to original page', async () => {
    await contentPage.goto('https://www.douyin.com/video/404')
    await contentPage.locator('#orig-header').waitFor({ timeout: 5000 })
    await waitFor(async () => {
      const mode = await contentPage.locator('#douyin-choice-host').getAttribute('data-mode')
      return mode === 'none'
    }, 'abort after 9s', 12000)
    const visibility = await contentPage.locator('#orig-header').evaluate((el) => getComputedStyle(el).visibility)
    assert.notEqual(visibility, 'hidden')
  })

  await step('disabled setting restores the original page', async () => {
    await contentPage.evaluate(() => chrome.storage.local.set({ settings: { enabled: false, theme: 'auto', motion: true, historyEnabled: true } }))
    await contentPage.goto('https://www.douyin.com/')
    await contentPage.locator('#orig-header').waitFor({ timeout: 5000 })
    await sleep(500)
    assert.equal(await contentPage.locator('.dyc[data-view="home"]').count(), 0)
    const visibility = await contentPage.locator('#orig-header').evaluate((el) => getComputedStyle(el).visibility)
    assert.notEqual(visibility, 'hidden')
  })

  await step('content script never threw uncaught errors', async () => {
    // The 404 page deliberately triggers an abort path; only assert no unexpected errors.
    const real = pageErrors.filter((message) => !/Failed to load resource|net::ERR/.test(message))
    assert.deepEqual(real, [])
  })

  await contentCtx.close()

  // -------------------------------------------------------------------------
  // 3. Popup & options pages
  // -------------------------------------------------------------------------
  console.log('\npopup / options')
  const extCtx = await browser.newContext({ viewport: { width: 980, height: 900 } })
  await extCtx.addInitScript({ content: MOCK_CHROME })
  const extPage = await extCtx.newPage()
  extPage.setDefaultTimeout(8000)
  const extErrors = []
  extPage.on('pageerror', (error) => extErrors.push(error.message))

  await step('popup renders and toggles enabled', async () => {
    await extPage.goto(`${baseUrl}/src/popup/index.html`)
    await extPage.locator('.pop').waitFor({ timeout: 6000 })
    assert.match(await extPage.locator('.power-title').textContent(), /正在挡住推荐流/)
    await extPage.locator('.pop .switch').click()
    await waitFor(async () => /已暂停/.test(await extPage.locator('.power-title').textContent()), 'popup paused text')
    const out = await extPage.evaluate(() => chrome.storage.local.get('settings'))
    assert.equal(out.settings.enabled, false)
    await extPage.locator('.pop .switch').click()
    await waitFor(async () => /正在挡住推荐流/.test(await extPage.locator('.power-title').textContent()), 'popup resumed text')
  })

  await step('popup open button opens douyin.com tab', async () => {
    await extPage.locator('.pop [data-act="open"]').click()
    const tabs = await extPage.evaluate(() => window.__mockTabs)
    assert.deepEqual(tabs, [{ url: 'https://www.douyin.com/' }])
  })

  await step('options page toggles settings, manages filters and clears data', async () => {
    await extPage.goto(`${baseUrl}/src/choice/index.html#settings`)
    await extPage.locator('.page').waitFor({ timeout: 6000 })
    // seed some data so clear buttons appear
    await extPage.evaluate(() => chrome.storage.local.set({
      watchLater: [{ url: '/video/1', title: '稍后看的视频', author: '甲' }],
      history: [{ url: '/video/2', title: '看过的视频' }],
    }))
    await waitFor(async () => (await extPage.locator('[data-clear="history"]').count()) === 1, 'clear buttons')

    await extPage.locator('[data-toggle="motion"]').click()
    await waitFor(async () => {
      const out = await extPage.evaluate(() => chrome.storage.local.get('settings'))
      return out.settings.motion === false
    }, 'motion saved false')

    await extPage.locator('[data-theme="dark"]').click()
    assert.equal(await extPage.locator('html').getAttribute('data-theme'), 'dark')

    await extPage.locator('#filter-input').fill('直播切片')
    await extPage.locator('[data-filter-form] button[type="submit"]').click()
    await waitFor(async () => (await extPage.locator('.chip').count()) === 1, 'filter chip added')
    assert.match(await extPage.locator('.chip').textContent(), /直播切片/)
    const savedFilters = await extPage.evaluate(() => chrome.storage.local.get('filters'))
    assert.deepEqual(savedFilters.filters, ['直播切片'])

    await extPage.locator('[data-remove-filter="直播切片"]').click()
    await waitFor(async () => (await extPage.locator('.chip').count()) === 0, 'filter chip removed')

    await extPage.locator('[data-clear="history"]').click()
    assert.match(await extPage.locator('[data-clear="history"]').textContent(), /再点一次/)
    await extPage.locator('[data-clear="history"]').click()
    await waitFor(async () => (await extPage.locator('[data-clear="history"]').count()) === 0, 'history cleared')
    const out = await extPage.evaluate(() => chrome.storage.local.get(['history', 'watchLater']))
    assert.equal(out.history.length, 0)
    assert.equal(out.watchLater.length, 1)

    await extPage.locator('[data-act="open-douyin"]').click()
    const tabs = await extPage.evaluate(() => window.__mockTabs)
    assert.ok(tabs.some((t) => t.url === 'https://www.douyin.com/'))
  })

  await step('popup and options pages never threw', async () => {
    assert.deepEqual(extErrors, [])
  })

  await extCtx.close()
} finally {
  await browser.close()
  server.close()
}

console.log(`\n${passed} passed, ${failed.length} failed`)
if (failed.length) {
  for (const item of failed) console.error(`\n${item.name}\n${item.error.stack}`)
  process.exit(1)
}
