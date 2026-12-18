// End-to-end smoke tests for the native-page simplifier, popup and options page.
// Requires a local Google Chrome (Playwright channel: 'chrome'); no browser download needed.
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
    body: `<div id="douyin-right-container"><header id="orig-header"><input id="native-search" placeholder="搜索"><button id="search-submit">搜索</button><nav><a id="recommend-entry" href="/">推荐</a><button id="download-entry">下载客户端</button></nav></header><main id="results"></main>
    <aside id="recommend-side"><h3>相关推荐</h3><a href="/video/998">推荐 998</a></aside>
    <div id="modal-swiper"><div class="dySwiperSlide" data-e2e="feed-item"><h3>推荐</h3><a class="modal-rec-link" href="/video/999">推荐</a></div></div>
    <div data-e2e="recommend-guide-mask" id="douyin-web-recommend-guide-mask">滚动鼠标查看更多推荐视频</div>
    </div>`,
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
  return pageShell({
    title: `抖音 - ${title}`,
    head: `<meta property="og:title" content="${title}"><meta property="og:image" content="https://www.douyin.com/media/cover.svg">`,
    body: `<header id="orig-header">原版顶栏</header>
    <main>
      <h1>${title}</h1>
      <div class="player-shell">
        <div class="video-wrap"><video id="main-video" src="https://www.douyin.com/media/sample.webm" poster="https://www.douyin.com/media/cover.svg" playsinline controls></video></div>
        <div class="controls"><button id="like">赞</button></div>
      </div>
      <section class="rec-list"><h3>相关推荐</h3><a href="/video/999"><img alt="推荐视频" src="https://www.douyin.com/media/cover.svg"></a></section>
    </main>
    <aside id="recs"><h3>猜你喜欢</h3><a href="/video/998">推荐 998</a></aside>`,
    script: `
      document.addEventListener('ended', () => { window.__pageEnded = (window.__pageEnded || 0) + 1; });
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
  console.log('\ncontent · native page simplification')
  const contentCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const contentPage = await contentCtx.newPage()
  contentPage.setDefaultTimeout(8000)
  const pageErrors = []
  contentPage.on('pageerror', (error) => pageErrors.push(error.message))

  await contentPage.route('https://www.douyin.com/**', async (route) => {
    const url = new URL(route.request().url())
    const pathname = url.pathname
    if (pathname === '/__content.js') return route.fulfill({ status: 200, contentType: 'text/javascript', body: fs.readFileSync(CONTENT_JS, 'utf8') })
    if (pathname === '/media/sample.webm') return route.fulfill({ status: 200, contentType: 'video/webm', body: fs.readFileSync(SAMPLE_VIDEO) })
    if (pathname === '/media/cover.svg') return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: COVER_SVG })
    if (pathname === '/aweme/v1/web/history/read/') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status_code: 0, has_more: 0, max_cursor: 0, aweme_list: [{ aweme_id: '301', desc: '看过的雪山视频', author: { nickname: '记录作者' }, video: { cover: { url_list: ['https://www.douyin.com/media/cover.svg'] } } }] }) })
    if (pathname === '/aweme/v1/web/aweme/listcollection/') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status_code: 0, has_more: 0, cursor: 0, aweme_list: [{ aweme_id: '401', desc: '收藏的夜骑视频', author: { nickname: '收藏作者' }, video: { cover: { url_list: ['https://www.douyin.com/media/cover.svg'] } } }, { aweme_id: '402', aweme_type: 68, desc: '收藏的图文', author: { nickname: '图文作者' }, images: [{ url_list: ['https://www.douyin.com/media/cover.svg'] }] }] }) })
    if (pathname === '/' || pathname === '/jingxuan' || pathname === '/index') return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: HOMEPAGE })
    if (pathname.startsWith('/search/')) return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: searchPage(decodeURIComponent(pathname.slice('/search/'.length))) })
    const videoMatch = pathname.match(/^\/video\/(\d+)$/)
    if (videoMatch) {
      const id = videoMatch[1]
      if (id === '404') return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: NO_VIDEO_PAGE })
      const titles = { 101: '雪山日出记录', 201: '雪山下的清晨', 202: '直播切片：夜市' }
      return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: videoPage(id, titles[id] || `视频 ${id}`) })
    }
    return route.fulfill({ status: 404, contentType: 'text/plain', body: 'not found' })
  })

  await contentPage.goto('https://www.douyin.com/')
  await step('home keeps only a quiet native-search entry, not a rebuilt feed', async () => {
    await contentPage.locator('.dyc-home').waitFor({ timeout: 6000 })
    assert.equal(await contentPage.locator('html').getAttribute('data-dyc'), 'home')
    assert.equal(await contentPage.locator('#feed').evaluate((el) => getComputedStyle(el).display), 'none')
    assert.equal(await contentPage.locator('#orig-header').evaluate((el) => getComputedStyle(el).display), 'none')
    assert.equal(await contentPage.locator('.dyc-home input[name="q"]').count(), 1)
    assert.equal(await contentPage.locator('.dyc .card').count(), 0)
  })

  await step('home shows official watch history and favorites shelves', async () => {
    await waitFor(async () => (await contentPage.locator('.dyc-shelf .dyc-video').count()) === 3, 'official shelves loaded')
    const history = contentPage.locator('.dyc-shelf[data-shelf="观看记录"]')
    const collection = contentPage.locator('.dyc-shelf[data-shelf="收藏"]')
    assert.equal(await history.locator('.dyc-video').count(), 1)
    assert.equal(await history.locator('.dyc-video').getAttribute('href'), '/video/301')
    assert.match(await history.locator('.dyc-video-title').textContent(), /看过的雪山视频/)
    assert.equal(await history.locator('.dyc-shelf-more').getAttribute('href'), '/user/self?showTab=record')
    assert.equal(await collection.locator('.dyc-video').count(), 2)
    assert.equal(await collection.locator('.dyc-video').nth(0).getAttribute('href'), '/video/401')
    assert.equal(await collection.locator('.dyc-video').nth(1).getAttribute('href'), '/note/402')
    assert.equal(await collection.locator('.dyc-shelf-more').getAttribute('href'), '/user/self?showTab=favorite_collection')
  })

  await step('home video cards open in a new tab and the home has its own background', async () => {
    const card = contentPage.locator('.dyc-shelf[data-shelf="观看记录"] .dyc-video').first()
    assert.equal(await card.getAttribute('target'), '_blank')
    assert.equal(await contentPage.locator('.dyc-home').evaluate((el) => getComputedStyle(el).backgroundColor), 'rgb(247, 247, 248)')
    const popupPromise = contentCtx.waitForEvent('page', { timeout: 6000 })
    await card.click()
    const popup = await popupPromise
    await popup.waitForURL(/\/video\/301$/)
    assert.equal(contentPage.url(), 'https://www.douyin.com/')
    await popup.close()
  })

  await step('home theme toggle follows system by default and overrides on click', async () => {
    const button = contentPage.locator('[data-dyc-theme-toggle]')
    assert.equal(await button.count(), 1)
    await contentPage.emulateMedia({ colorScheme: 'light' })
    assert.equal(await contentPage.locator('html').getAttribute('data-dyc-theme'), 'auto')
    assert.equal(await contentPage.locator('.dyc-home').evaluate((el) => getComputedStyle(el).backgroundColor), 'rgb(247, 247, 248)')
    await contentPage.emulateMedia({ colorScheme: 'dark' })
    assert.equal(await contentPage.locator('.dyc-home').evaluate((el) => getComputedStyle(el).backgroundColor), 'rgb(21, 22, 26)')
    await button.click()
    await waitFor(() => contentPage.locator('html').getAttribute('data-dyc-theme').then((v) => v === 'light'), 'theme forced light')
    assert.equal(await contentPage.locator('.dyc-home').evaluate((el) => getComputedStyle(el).backgroundColor), 'rgb(247, 247, 248)')
    await button.click()
    await waitFor(() => contentPage.locator('html').getAttribute('data-dyc-theme').then((v) => v === 'dark'), 'theme forced dark')
    assert.equal(await contentPage.locator('.dyc-home').evaluate((el) => getComputedStyle(el).backgroundColor), 'rgb(21, 22, 26)')
    await contentPage.emulateMedia({ colorScheme: 'light' })
    assert.equal(await contentPage.locator('.dyc-home').evaluate((el) => getComputedStyle(el).backgroundColor), 'rgb(21, 22, 26)')
    await contentPage.evaluate(() => chrome.storage.local.set({ settings: { enabled: true, historyEnabled: true, theme: 'auto', motion: true } }))
    await contentPage.emulateMedia({ colorScheme: 'dark' })
    await contentPage.emulateMedia({ colorScheme: 'light' })
    await waitFor(() => contentPage.locator('html').getAttribute('data-dyc-theme').then((v) => v === 'auto'), 'theme back to auto')
  })

  await step('home silences autoplay media', async () => {
    await contentPage.evaluate(() => {
      const video = document.createElement('video')
      video.id = 'background-video'
      video.src = 'https://www.douyin.com/media/sample.webm'
      video.muted = true
      document.body.append(video)
      return video.play().catch(() => {})
    })
    await waitFor(() => contentPage.locator('#background-video').evaluate((el) => el.paused && el.muted), 'background media silenced')
  })

  await step('home search navigates to the real Douyin search URL', async () => {
    await contentPage.locator('.dyc-home input[name="q"]').fill('风景')
    await contentPage.locator('.dyc-home input[name="q"]').press('Enter')
    await contentPage.waitForURL(/\/search\/%E9%A3%8E%E6%99%AF\?type=video/, { timeout: 6000 })
    await waitFor(async () => (await contentPage.locator('.search-card').count()) === 3, 'native search cards')
    assert.equal(await contentPage.locator('#native-search').isVisible(), true)
    assert.equal(await contentPage.locator('.dyc-home').count(), 0)
  })

  await step('recommendation modules and entries are hidden, native cards stay', async () => {
    assert.equal(await contentPage.locator('#douyin-right-container').isVisible(), true)
    assert.equal(await contentPage.locator('#recommend-side').evaluate((el) => getComputedStyle(el).display), 'none')
    assert.equal(await contentPage.locator('#recommend-entry').evaluate((el) => getComputedStyle(el).display), 'none')
    assert.equal(await contentPage.locator('#download-entry').evaluate((el) => getComputedStyle(el).display), 'none')
    assert.equal(await contentPage.locator('.search-card:visible').count(), 3)
    assert.equal(await contentPage.locator('#native-search').isVisible(), true)
    // Video modal slides must never be hidden by recommendation text matching.
    assert.equal(await contentPage.locator('.modal-rec-link').evaluate((el) => getComputedStyle(el).display !== 'none'), true)
    assert.equal(await contentPage.locator('.dySwiperSlide').evaluate((el) => getComputedStyle(el).display !== 'none'), true)
    assert.equal(await contentPage.locator('#douyin-web-recommend-guide-mask').evaluate((el) => getComputedStyle(el).display), 'none')
  })

  await step('keyword filters hide only matching native cards', async () => {
    await contentPage.evaluate(() => chrome.storage.local.set({ filters: ['直播'] }))
    await waitFor(async () => (await contentPage.locator('.search-card:visible').count()) === 2, 'filtered to 2 native cards')
    assert.equal(await contentPage.locator('.search-card[data-dyc-hidden="true"]').count(), 1)
    await contentPage.evaluate(() => chrome.storage.local.set({ filters: [] }))
    await waitFor(async () => (await contentPage.locator('.search-card:visible').count()) === 3, 'native cards restored')
  })

  await step('clicking a native card uses the original video page and player', async () => {
    await contentPage.locator('.search-card a[href="/video/201"]').click()
    await contentPage.waitForURL(/\/video\/201$/, { timeout: 6000 })
    await contentPage.locator('#main-video').waitFor({ timeout: 3000 })
    await sleep(300)
    assert.equal(await contentPage.locator('#main-video').isVisible(), true)
    assert.equal(await contentPage.locator('.dyc-player-root').count(), 0)
    assert.equal(await contentPage.locator('.dyc-focus').count(), 0)
    assert.equal(await contentPage.locator('#recs').evaluate((el) => getComputedStyle(el).display), 'none')
    assert.equal(await contentPage.locator('.rec-list').evaluate((el) => getComputedStyle(el).display), 'none')
    assert.equal(await contentPage.locator('#orig-header').isVisible(), true)
  })

  await step('playing records watch history without taking over playback', async () => {
    await waitFor(async () => {
      const out = await contentPage.evaluate(() => chrome.storage.local.get('history'))
      return out.history?.some((v) => v.id === '201' && v.title === '雪山下的清晨')
    }, 'history recorded')
    await contentPage.locator('#main-video').evaluate((el) => el.play().catch(() => {}))
    await sleep(150)
    assert.equal(await contentPage.locator('#main-video').evaluate((el) => el.paused), false)
  })

  await step('ended event is stopped so native autoplay-next cannot fire', async () => {
    await contentPage.locator('#main-video').evaluate((el) => {
      el.currentTime = Math.max(0, el.duration - 0.08)
      return el.play().catch(() => {})
    })
    await sleep(500)
    const flags = await contentPage.evaluate(() => ({ pageEnded: window.__pageEnded || 0, videoEnded: window.__videoEnded || false }))
    assert.equal(flags.pageEnded, 0, 'page-level ended listener must be blocked')
    assert.equal(flags.videoEnded, false, 'video-level ended listener must be blocked')
    assert.match(contentPage.url(), /\/video\/201$/)
  })

  await step('bypass restores every original module', async () => {
    await contentPage.goto('https://www.douyin.com/search/%E9%A3%8E%E6%99%AF?type=video&dyc=off')
    await contentPage.locator('#recommend-side').waitFor({ timeout: 5000 })
    await contentPage.locator('#douyin-choice-pill').waitFor({ timeout: 5000 })
    await waitFor(async () => (await contentPage.locator('.search-card').count()) === 3, 'bypass native cards loaded')
    assert.equal(await contentPage.locator('#recommend-side').isVisible(), true)
    assert.equal(await contentPage.locator('#recommend-entry').isVisible(), true)
    assert.equal(await contentPage.locator('.search-card:visible').count(), 3)
    await contentPage.locator('#douyin-choice-pill').click()
    await contentPage.waitForURL((url) => !url.searchParams.has('dyc'), { timeout: 6000 })
    await waitFor(async () => (await contentPage.locator('#recommend-side').evaluate((el) => getComputedStyle(el).display)) === 'none', 'recommendations hidden again')
  })

  await step('disabled setting restores the original page', async () => {
    await contentPage.evaluate(() => chrome.storage.local.set({ settings: { enabled: false, theme: 'auto', motion: true, historyEnabled: true } }))
    await contentPage.goto('https://www.douyin.com/')
    await contentPage.locator('#orig-header').waitFor({ timeout: 5000 })
    assert.equal(await contentPage.locator('#orig-header').isVisible(), true)
    assert.equal(await contentPage.locator('#feed').isVisible(), true)
    assert.equal(await contentPage.locator('.dyc-home').count(), 0)
    await contentPage.evaluate(() => chrome.storage.local.set({ settings: { enabled: true, theme: 'auto', motion: true, historyEnabled: true } }))
  })

  await step('video page without video leaves the native page intact', async () => {
    await contentPage.goto('https://www.douyin.com/video/404')
    await contentPage.locator('#orig-header').waitFor({ timeout: 5000 })
    assert.equal(await contentPage.locator('#orig-header').isVisible(), true)
    assert.equal(await contentPage.locator('#empty').isVisible(), true)
    assert.equal(await contentPage.locator('.dyc-home').count(), 0)
  })

  await step('content script never threw uncaught errors', async () => {
    const real = pageErrors.filter((message) => !/Failed to load resource|net::ERR/.test(message))
    assert.deepEqual(real, [])
  })

  await contentCtx.close()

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
    assert.match(await extPage.locator('.power-sub').textContent(), /原版页面/)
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
    await extPage.evaluate(() => chrome.storage.local.set({ watchLater: [{ url: '/video/1', title: '稍后看的视频', author: '甲' }], history: [{ url: '/video/2', title: '看过的视频' }] }))
    await waitFor(async () => (await extPage.locator('[data-clear="history"]').count()) === 1, 'clear buttons')
    await extPage.locator('[data-toggle="historyEnabled"]').click()
    await waitFor(async () => (await extPage.evaluate(() => chrome.storage.local.get('settings'))).settings.historyEnabled === false, 'historyEnabled saved false')
    await extPage.locator('[data-theme="dark"]').click()
    assert.equal(await extPage.locator('html').getAttribute('data-theme'), 'dark')
    await extPage.locator('#filter-input').fill('直播切片')
    await extPage.locator('[data-filter-form] button[type="submit"]').click()
    await waitFor(async () => (await extPage.locator('.chip').count()) === 1, 'filter chip added')
    assert.deepEqual((await extPage.evaluate(() => chrome.storage.local.get('filters'))).filters, ['直播切片'])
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
