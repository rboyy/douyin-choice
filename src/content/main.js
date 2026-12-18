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

let settings = { enabled: true, historyEnabled: true }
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

const bypass = () => new URLSearchParams(location.search).get('dyc') === 'off'
const currentRoute = () => routeFrom(location.pathname, location.search)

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
    <h1>想看什么，自己决定。</h1>
    <p>推荐流已收起。保留抖音原版搜索和播放器，只把无尽推荐和打扰你的模块拿掉。</p>
    <form class="dyc-search" role="search"><input name="q" type="search" placeholder="搜索视频、作者或话题" autocomplete="off" aria-label="搜索抖音"><button type="submit">搜索</button></form>
    <div class="dyc-home-links"><button type="button" data-dyc-original>查看原版页面</button><button type="button" data-dyc-settings>择映设置</button></div>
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
  document.body.append(home)
}

function removeHome() {
  home?.remove()
  home = null
}

function restoreAll() {
  document.querySelectorAll('[data-dyc-hidden="true"]').forEach(restoreElement)
  document.querySelectorAll('[data-dyc-placeholder="true"]').forEach((element) => element.remove())
}

function hideRecommendationSections() {
  for (const selector of HIDE_SELECTORS) {
    document.querySelectorAll(selector).forEach((element) => {
      if (!containsVideo(element)) hideElement(element)
    })
  }
  const headings = document.querySelectorAll('h1,h2,h3,h4,h5,h6,strong,[role="heading"]')
  for (const heading of headings) {
    if (isDescendantOfHidden(heading) || !isVisible(heading) || containsVideo(heading)) continue
    if (!isRecommendationText(textOf(heading)) || textOf(heading).length > 80) continue
    const section = heading.closest('section,aside,[role="complementary"],div')
    if (section && !containsVideo(section)) {
      hideElement(section)
      if (!section.parentElement?.querySelector('[data-dyc-placeholder="true"]')) {
        section.parentElement?.append(placeholder())
      }
    } else hideElement(heading)
  }
}

function hideRecommendationEntries() {
  document.querySelectorAll('a,button,[role="button"]').forEach((element) => {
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
