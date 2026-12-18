import cssText from './content.css'
import {
  CONTENT_ID,
  HIDE_SELECTORS,
  cardForLink,
  containsVideo,
  hiddenByRoute,
  hideElement,
  isBlockedEntry,
  isDescendantOfHidden,
  isRecommendationText,
  isSearchResultLink,
  isVisible,
  matchesFilter,
  placeholder,
  restoreElement,
  routeFrom,
  textOf,
} from './rules.js'
import { canonicalUrl, loadState, normalizeVideo, onStoreChange, saveState, upsertVideo } from '../shared/storage.js'
import { fetchOfficialCollection, fetchOfficialHistory } from './official.js'

let settings = { enabled: true, historyEnabled: true, theme: 'auto' }
let filters = []
let route = 'home'
let observer = null
let timer = 0
let running = false
let pending = false
let home = null
let pill = null
let historyTimer = 0
let historyKey = ''
let endedGuard = null
let officialRun = 0

const bypass = () => new URLSearchParams(location.search).get('dyc') === 'off'
const currentRoute = () => routeFrom(location.pathname, location.search)

const SUN_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 3v2m0 14v2M3 12h2m14 0h2M5.6 5.6l1.4 1.4m10 10 1.4 1.4m0-12.8-1.4 1.4m-10 10-1.4 1.4"/></svg>'
const MOON_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.4 13.1A8.4 8.4 0 1 1 10.9 3.6a6.7 6.7 0 0 0 9.5 9.5Z"/></svg>'

function syncTheme() {
  const theme = ['light', 'dark'].includes(settings.theme) ? settings.theme : 'auto'
  document.documentElement.dataset.dycTheme = theme
  if (!home) return
  const button = home.querySelector('[data-dyc-theme-toggle]')
  if (!button) return
  const dark = theme === 'dark' || (theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches)
  button.innerHTML = dark ? SUN_ICON : MOON_ICON
  button.title = dark ? '切换到浅色模式' : '切换到深色模式'
  button.setAttribute('aria-label', button.title)
}

function ensureStyle() {
  let style = document.getElementById(CONTENT_ID)
  if (!style) {
    style = document.createElement('style')
    style.id = CONTENT_ID
    style.textContent = cssText
    ;(document.head || document.documentElement).append(style)
  }
  return style
}

function syncMode() {
  route = currentRoute()
  const mode = !settings.enabled || bypass() ? 'off' : hiddenByRoute(route)
  document.documentElement.dataset.dyc = mode
  syncTheme()
  ensureStyle().disabled = mode === 'off'
  if (mode === 'off') {
    restoreAll()
    removeHome()
    ensurePill()
  } else {
    removePill()
    if (mode === 'home') ensureHome()
    else removeHome()
  }
  schedule()
}

function ensurePill() {
  if (pill || !bypass() || !document.body) return
  pill = document.createElement('button')
  pill.id = 'douyin-choice-pill'
  pill.type = 'button'
  pill.textContent = '开启择映'
  pill.addEventListener('click', () => {
    const url = new URL(location.href)
    url.searchParams.delete('dyc')
    location.href = url.href
  })
  document.body.append(pill)
}

function removePill() {
  pill?.remove()
  pill = null
}

function ensureHome() {
  if (home || !document.body) return
  home = document.createElement('main')
  home.className = 'dyc-home'
  home.innerHTML = `<div class="dyc-home-inner">
    <div class="dyc-home-kicker">择映 · DOUYIN CHOICE</div>
    <button class="dyc-theme-toggle" type="button" data-dyc-theme-toggle aria-label="切换深浅色"></button>
    <h1>想看什么，自己决定。</h1>
    <p>推荐流已收起。保留抖音原版搜索和播放器，只把无尽推荐和打扰你的模块拿掉。</p>
    <form class="dyc-search" role="search"><input name="q" type="search" placeholder="搜索视频、作者或话题" autocomplete="off" aria-label="搜索抖音"><button type="submit">搜索</button></form>
    <div class="dyc-home-links"><button type="button" data-dyc-original>查看原版页面</button><button type="button" data-dyc-settings>择映设置</button></div>
    <div class="dyc-shelves" data-dyc-shelves></div>
  </div>`
  home.querySelector('form').addEventListener('submit', (event) => {
    event.preventDefault()
    const query = home.querySelector('input').value.trim()
    if (query) location.href = `/search/${encodeURIComponent(query)}?type=video`
  })
  home.querySelector('[data-dyc-original]').addEventListener('click', () => {
    const url = new URL(location.href)
    url.searchParams.set('dyc', 'off')
    location.href = url.href
  })
  home.querySelector('[data-dyc-settings]').addEventListener('click', () => {
    globalThis.chrome?.runtime?.sendMessage?.({ type: 'open-settings' })
  })
  home.querySelector('[data-dyc-theme-toggle]').addEventListener('click', () => {
    const dark = document.documentElement.dataset.dycTheme === 'dark'
      || (document.documentElement.dataset.dycTheme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches)
    settings = { ...settings, theme: dark ? 'light' : 'dark' }
    syncTheme()
    void saveState({ settings })
  })
  syncTheme()
  document.body.append(home)
  document.body.append(home)
  void loadOfficial()
}

function removeHome() {
  home?.remove()
  home = null
}

const OFFICIAL_SHELVES = [
  { title: '观看记录', more: '/user/self?showTab=record', empty: '还没有观看记录。', login: '登录抖音后显示官方观看记录。', load: fetchOfficialHistory },
  { title: '收藏', more: '/user/self?showTab=favorite_collection', empty: '还没有收藏。', login: '登录抖音后显示官方收藏。', load: fetchOfficialCollection },
]

function shelfCard(item) {
  const link = document.createElement('a')
  link.className = 'dyc-video'
  link.href = item.url
  // Open videos in a new tab so the home shelves stay where they are.
  link.target = '_blank'
  link.rel = 'noopener noreferrer'
  const cover = document.createElement('div')
  cover.className = 'dyc-video-cover'
  if (item.cover) {
    const image = document.createElement('img')
    image.src = item.cover
    image.alt = ''
    image.loading = 'lazy'
    cover.append(image)
  }
  const title = document.createElement('div')
  title.className = 'dyc-video-title'
  title.textContent = item.title
  link.append(cover, title)
  if (item.author) {
    const author = document.createElement('div')
    author.className = 'dyc-video-author'
    author.textContent = `@${item.author}`
    link.append(author)
  }
  return link
}

function shelfNode(spec) {
  const section = document.createElement('section')
  section.className = 'dyc-shelf'
  section.dataset.shelf = spec.title
  const head = document.createElement('div')
  head.className = 'dyc-shelf-head'
  const heading = document.createElement('h2')
  heading.textContent = spec.title
  const more = document.createElement('a')
  more.className = 'dyc-shelf-more'
  more.href = spec.more
  more.textContent = '查看全部'
  head.append(heading, more)
  const body = document.createElement('div')
  body.className = 'dyc-shelf-body'
  section.append(head, body)
  return { section, body }
}

function shelfMessage(body, text, action) {
  body.replaceChildren()
  const note = document.createElement('span')
  note.textContent = text
  body.append(note)
  if (action) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'dyc-shelf-action'
    button.textContent = action.label
    button.addEventListener('click', action.run)
    body.append(' ', button)
  }
}

async function loadOfficial() {
  const run = ++officialRun
  const root = home?.querySelector('[data-dyc-shelves]')
  if (!root) return
  root.replaceChildren()
  const shelves = OFFICIAL_SHELVES.map((spec) => {
    const node = shelfNode(spec)
    root.append(node.section)
    shelfMessage(node.body, '正在读取抖音官方数据…')
    return node
  })
  const results = await Promise.allSettled(OFFICIAL_SHELVES.map((spec) => spec.load()))
  if (run !== officialRun || !home?.isConnected || !home.contains(root)) return
  results.forEach((result, index) => {
    const spec = OFFICIAL_SHELVES[index]
    const { body } = shelves[index]
    if (result.status === 'rejected') {
      shelfMessage(body, '读取失败。', { label: '重试', run: () => void loadOfficial() })
      return
    }
    const data = result.value
    if (data.loginRequired) {
      shelfMessage(body, spec.login, { label: '去登录', run: () => { location.href = '/user/self' } })
      return
    }
    if (!data.items.length) {
      shelfMessage(body, spec.empty)
      return
    }
    const grid = document.createElement('div')
    grid.className = 'dyc-shelf-grid'
    data.items.forEach((item) => grid.append(shelfCard(item)))
    body.replaceChildren(grid)
  })
}

function restoreAll() {
  document.querySelectorAll('[data-dyc-hidden="true"]').forEach(restoreElement)
  document.querySelectorAll('[data-dyc-placeholder="true"]').forEach((element) => element.remove())
}

const PLAYER_SCOPE = '.dySwiperSlide,.basePlayerContainer,[class*="swiper"]'
const insidePlayer = (element) => Boolean(element.closest(PLAYER_SCOPE))
const insideModalFlow = (element) => Boolean(element.closest(`${PLAYER_SCOPE},[role="dialog"]`))

function hideRecommendationSections() {
  for (const selector of HIDE_SELECTORS) {
    document.querySelectorAll(selector).forEach((element) => {
      if (!containsVideo(element) && !insidePlayer(element)) hideElement(element)
    })
  }
  const headings = document.querySelectorAll('h1,h2,h3,h4,h5,h6,strong,[role="heading"]')
  for (const heading of headings) {
    if (isDescendantOfHidden(heading) || !isVisible(heading) || containsVideo(heading)) continue
    if (insideModalFlow(heading)) continue
    if (!isRecommendationText(textOf(heading)) || textOf(heading).length > 80) continue
    const section = heading.closest('section,aside,[role="complementary"],div')
    if (section && !containsVideo(section) && !insideModalFlow(section)) {
      hideElement(section)
      if (!section.parentElement?.querySelector('[data-dyc-placeholder="true"]')) {
        section.parentElement?.append(placeholder())
      }
    } else hideElement(heading)
  }
}

function hideRecommendationEntries() {
  // Only touch navigation entries. Text matching across arbitrary controls is
  // too risky: the video modal reuses heading words ("推荐") for internal
  // slides, and hiding those breaks the native swiper layout (black screen).
  const nav = document.querySelector('header,nav,[role="navigation"]')
  if (!nav) return
  nav.querySelectorAll('a,button,[role="button"]').forEach((element) => {
    if (isDescendantOfHidden(element) || containsVideo(element) || !isVisible(element)) return
    const text = textOf(element)
    if (isBlockedEntry(text) || (isRecommendationText(text) && text.length <= 40)) hideElement(element)
  })
}

function filterSearchCards() {
  if (route !== 'search') return
  document.querySelectorAll('a[href*="/video/"],a[href*="/note/"],a[href*="modal_id="]').forEach((link) => {
    if (!isSearchResultLink(link)) return
    const card = cardForLink(link)
    if (matchesFilter(textOf(card), filters)) {
      card.dataset.dycFilter = 'true'
      hideElement(card)
    } else if (card.dataset.dycFilter === 'true') {
      restoreElement(card)
    }
  })
}

function silenceHomeMedia() {
  if (route !== 'home') return
  document.querySelectorAll('video,audio').forEach((media) => {
    media.muted = true
    media.pause()
  })
}

function blockAutoplayNext() {
  if (route !== 'video' || endedGuard) return
  endedGuard = (event) => {
    if (!settings.enabled || bypass()) return
    event.stopImmediatePropagation()
    event.preventDefault()
    const video = event.target
    if (video instanceof HTMLMediaElement) video.pause()
  }
  document.addEventListener('ended', endedGuard, true)
}

function unguardEnded() {
  if (endedGuard) document.removeEventListener('ended', endedGuard, true)
  endedGuard = null
}

function recordHistory() {
  clearTimeout(historyTimer)
  historyKey = ''
  if (route !== 'video' || !settings.historyEnabled || !settings.enabled || bypass()) return
  const url = canonicalUrl(location.href)
  if (!url || !/\/(video|note)\//.test(url)) return
  historyKey = url
  historyTimer = setTimeout(() => {
    if (historyKey !== url || currentRoute() !== 'video') return
    const title = document.querySelector('h1')?.textContent || document.title.replace(/\s*[-_]\s*抖音.*$/, '')
    const item = normalizeVideo({ url, title, cover: document.querySelector('meta[property="og:image"]')?.content || '' })
    if (!item) return
    void loadState().then((state) => saveState({ history: upsertVideo(state.history, item, { stamp: 'watchedAt' }) }))
  }, 2500)
}

function apply() {
  if (running) {
    pending = true
    return
  }
  running = true
  pending = false
  try {
    syncModeOnly()
    if (settings.enabled && !bypass()) {
      silenceHomeMedia()
      hideRecommendationSections()
      hideRecommendationEntries()
      filterSearchCards()
      blockAutoplayNext()
    } else unguardEnded()
  } catch (error) {
    // Keep the original page usable if Douyin changes its DOM.
    console.warn('[Douyin Choice] simplify skipped:', error)
  } finally {
    running = false
    if (pending) schedule()
  }
}

function syncModeOnly() {
  route = currentRoute()
  const mode = !settings.enabled || bypass() ? 'off' : hiddenByRoute(route)
  document.documentElement.dataset.dyc = mode
  syncTheme()
  ensureStyle().disabled = mode === 'off'
  if (mode === 'off') {
    restoreAll()
    removeHome()
    ensurePill()
  } else {
    removePill()
    if (mode === 'home') ensureHome()
    else removeHome()
  }
}

function schedule() {
  clearTimeout(timer)
  timer = setTimeout(apply, 80)
}

function onRouteChange() {
  syncModeOnly()
  recordHistory()
  schedule()
}

function init() {
  ensureStyle()
  syncMode()
  recordHistory()
  observer = new MutationObserver(schedule)
  observer.observe(document.documentElement, { childList: true, subtree: true })
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (settings.theme === 'auto') syncTheme()
  })
  document.addEventListener('play', (event) => {
    if (settings.enabled && route === 'home' && !bypass()) {
      event.target.muted = true
      event.target.pause()
    }
  }, true)
  window.addEventListener('popstate', onRouteChange)
  window.addEventListener('hashchange', onRouteChange)
  const wrap = (method) => {
    const original = history[method]
    history[method] = function (...args) {
      const result = original.apply(this, args)
      queueMicrotask(onRouteChange)
      return result
    }
  }
  wrap('pushState')
  wrap('replaceState')
  onStoreChange((changes) => {
    if (changes.settings) {
      settings = { ...settings, ...changes.settings.newValue }
      syncMode()
      recordHistory()
    }
    if (changes.filters) {
      filters = Array.isArray(changes.filters.newValue) ? changes.filters.newValue : []
      schedule()
    }
  })
}

loadState().then((state) => {
  settings = state.settings
  filters = state.filters
  init()
}).catch(() => init())
