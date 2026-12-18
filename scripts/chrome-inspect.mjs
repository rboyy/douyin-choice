#!/usr/bin/env node
// Read-only inspection of real pages via CDP, not screenshots or GUI automation.
// Usage: npm run chrome:inspect -- [url-or-substring]
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium } from '@playwright/test'
import { debugEndpoint, debugVersion } from './chrome-debug.mjs'

const needle = (process.argv[2] || 'douyin.com').toLowerCase()
const output = new URL('../tmp/chrome-inspect.json', import.meta.url)

try {
  await debugVersion()
} catch {
  console.error('No debug Chrome. Run npm run chrome:debug first.')
  process.exit(1)
}

const browser = await chromium.connectOverCDP(debugEndpoint())
try {
  const pages = browser.contexts().flatMap((context) => context.pages())
  const targets = pages.map((page, index) => ({ index, url: page.url(), title: '' }))
  for (const target of targets) target.title = await pages[target.index].title().catch(() => '')
  const chosen = pages.find((page) => page.url().toLowerCase().includes(needle)) || pages[0]
  if (!chosen) throw new Error('No open page')
  await chosen.waitForLoadState('domcontentloaded').catch(() => {})
  const data = await chosen.evaluate(() => {
    const compact = (value) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, 120)
    const describe = (el) => ({
      tag: el.tagName,
      id: el.id || '',
      class: compact(el.className?.baseVal ?? el.className),
      text: compact(el.textContent),
      href: el.getAttribute('href') || '',
      dataE2e: el.getAttribute('data-e2e') || '',
      hidden: el.dataset?.dycHidden || '',
      display: getComputedStyle(el).display,
    })
    const has = (selector) => [...document.querySelectorAll(selector)].map(describe)
    return {
      url: location.href,
      title: document.title,
      dyc: document.documentElement.dataset.dyc || '',
      viewport: { width: innerWidth, height: innerHeight },
      home: has('.dyc-home'),
      videos: [...document.querySelectorAll('video')].map((el) => ({ ...describe(el), paused: el.paused, muted: el.muted })),
      searchCards: has('a[href*="/video/"],a[href*="/note/"],a[href*="modal_id="]').slice(0, 30),
      headings: has('h1,h2,h3,h4,[role="heading"]').slice(0, 60),
      recommendationText: [...document.querySelectorAll('h1,h2,h3,h4,h5,h6,strong,[role="heading"],section,aside,[data-e2e]')]
        .filter((el) => /推荐|猜你喜欢|为你精选|相关推荐|热门视频|更多视频|热搜|热点/.test(el.textContent || ''))
        .slice(0, 40).map(describe),
      hiddenByUs: has('[data-dyc-hidden="true"]').slice(0, 50),
      likelyModules: has('[data-e2e], section, aside, [class*="recommend" i], [class*="related" i], [id*="recommend" i]').slice(0, 60),
      buttons: has('a,button,[role="button"]').filter((el) => /推荐|精选|下载|客户端|登录|打开/.test(el.text)).slice(0, 40),
    }
  })
  const report = { cdp: debugEndpoint(), targets, inspected: data }
  await mkdir(new URL('../tmp/', import.meta.url), { recursive: true })
  await writeFile(output, JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
  console.log(`\nSaved: ${output.pathname}`)
} finally {
  await browser.close() // disconnects CDP; does not close the user's pages or browser
}
