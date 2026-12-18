import cssText from './content.css'
import { collectDiagnostics, extractCards, extractDebug, hasCardAnchors } from './extract.js'
import { mountPlayer, writeTransition } from './player.js'
import {
  canonicalUrl,
  filterVideos,
  loadState,
  normalizeState,
  normalizeVideo,
  onStoreChange,
  saveDiagnostics,
  removeVideo,
  saveState,
  upsertVideo,
} from '../shared/storage.js'
import { brand, escapeHtml, icon, toast } from '../shared/ui.js'

const PAGE_STYLE = `
html.dyc-overlay body > * { visibility: hidden !important; }
html.dyc-overlay { background: #0f1013 !important; }
html.dyc-focus { background: #000 !important; overflow: hidden !important; }
.dyc-player-root {
  position: fixed !important;
  inset: 0 !important;
  width: 100vw !important;
  height: 100vh !important;
  max-width: none !important;
  max-height: none !important;
  margin: 0 !important;
  padding: 0 !important;
  z-index: 2147482000 !important;
  background: #000 !important;
  transform: none !important;
  overflow: hidden !important;
  border-radius: 0 !important;
  opacity: 1 !important;
  pointer-events: auto !important;
  display: block !important;
}
.dyc-player-root video {
  position: fixed !important;
  inset: 0 !important;
  width: 100vw !important;
  height: 100vh !important;
  max-width: none !important;
  max-height: none !important;
  object-fit: contain !important;
  background: #000 !important;
  transform: none !important;
  z-index: 1 !important;
  display: block !important;
  visibility: visible !important;
  opacity: 1 !important;
}
`

const THEME_LABELS = { auto: '跟随系统', light: '浅色', dark: '深色' }
const THEME_ORDER = ['auto', 'light', 'dark']
const DISCOVER_TOPICS = ['美食', '旅行', '动物', '科技', '电影', '音乐', '游戏', '体育', '知识', '搞笑']

const state = {
  store: normalizeState({}),
  route: null,
  tab: 'choice',
  search: null,
  videoMap: new Map(),
  confirmClear: false,
  confirmTimer: null,
  abortedKey: '',
}

let host = null
let shadow = null
let shell = null
let overlayActive = false
let player = null
let currentKey = ''
let currentCleanup = null

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isMedia(node) {
  return Boolean(node && (node.tagName === 'VIDEO' || node.tagName === 'AUDIO'))
}

function silenceUnderlyingMedia() {
  for (const node of document.querySelectorAll('video, audio')) {
    try {
      node.muted = true
      node.pause()
    } catch {
      /* ignore */
    }
  }
}

function showToast(message) {
  if (shell) toast(message, shell)
}

function parseRoute() {
  const url = new URL(location.href)
  if (url.searchParams.get('dyc') === 'off') return { name: 'bypass' }
  const videoMatch = url.pathname.match(/\/(video|note)\/(\d+)/)
  if (videoMatch) {
    return { name: 'focus', id: videoMatch[2], url: canonicalUrl(url.href) }
  }
  const modal = url.searchParams.get('modal_id')
  if (/^\d+$/.test(modal || '')) {
    return { name: 'focus', id: modal, url: canonicalUrl(url.href) }
  }
  const searchMatch = url.pathname.match(/^\/search\/([^/]+)/)
  if (searchMatch) {
    let query = searchMatch[1]
    try {
      query = decodeURIComponent(query)
    } catch {
      /* keep raw */
    }
    return { name: 'search', query: query.trim() }
  }
  if (url.pathname === '/' || url.pathname === '/jingxuan' || url.pathname === '/index') {
    return { name: 'home' }
  }
  return { name: 'none' }
}

function applySettings() {
  if (!shell) return
  shell.dataset.theme = state.store.settings.theme
  shell.dataset.motion = state.store.settings.motion ? '1' : '0'
}

function savedIds() {
  return new Set(state.store.watchLater.map((video) => video.id))
}

function findVideo(id) {
  return (
    state.videoMap.get(id) ||
    state.store.watchLater.find((video) => video.id === id) ||
    state.store.history.find((video) => video.id === id) ||
    state.search?.raw.find((video) => video.id === id) ||
    null
  )
}

function cardHtml(video, savedSet) {
  if (!video) return ''
  state.videoMap.set(video.id, video)
  const title = video.title || '抖音视频'
  const saved = savedSet ? savedSet.has(video.id) : state.store.watchLater.some((entry) => entry.id === video.id)
  const cover = video.cover
    ? `<img src="${escapeHtml(video.cover)}" alt="" loading="lazy" decoding="async">`
    : `<span class="cover-fallback">${icon('play')}</span>`
  return `<article class="card">
    <button class="card-open" type="button" data-action="open" data-id="${escapeHtml(video.id)}" aria-label="全屏播放：${escapeHtml(title)}">
      <span class="cover">${cover}<span class="cover-shade"></span><span class="play-pill">${icon('play')}</span></span>
      <span class="meta"><span class="title">${escapeHtml(title)}</span>${video.author ? `<span class="author">@${escapeHtml(video.author)}</span>` : ''}</span>
    </button>
    <button class="save-btn${saved ? ' active' : ''}" type="button" data-action="save" data-id="${escapeHtml(video.id)}" aria-label="${saved ? '移出稍后看' : '加入稍后看'}" aria-pressed="${saved}" title="${saved ? '移出稍后看' : '加入稍后看'}">${icon(saved ? 'check' : 'bookmark')}</button>
  </article>`
}

function gridHtml(list) {
  const saved = savedIds()
  return list.map((video) => cardHtml(video, saved)).join('')
}

function skeletonHtml(count = 10) {
  const card = '<div class="sk-card" aria-hidden="true"><div class="sk-cover"></div><div class="sk-line"></div><div class="sk-line short"></div></div>'
  return `<div class="grid" aria-hidden="true">${card.repeat(count)}</div>`
}

function emptyPanel({ iconName, title, text, actions = '' }) {
  return `<div class="panel">
    <span class="panel-icon">${icon(iconName)}</span>
    <h3>${escapeHtml(title)}</h3>
    <p>${escapeHtml(text)}</p>
    ${actions ? `<div class="panel-actions">${actions}</div>` : ''}
  </div>`
}

function footnoteHtml() {
  const text =
    state.route?.name === 'search'
      ? '点击封面全屏播放，再点画面或按 Esc 返回 · 结果来自抖音官方搜索页'
      : '搜索与视频由抖音官方页面提供 · 择映只整理已展示的内容，不抓取接口、不修改请求 · 所有数据仅存本机'
  return `<p class="footnote">${text}</p>`
}

// ---------------------------------------------------------------------------
// Search extraction
// ---------------------------------------------------------------------------

function mergeCards(s, found) {
  let grew = false
  const map = new Map(s.raw.map((video) => [video.id, video]))
  for (const card of found) {
    const existing = map.get(card.id)
    if (!existing) {
      map.set(card.id, card)
      grew = true
      continue
    }
    for (const key of ['title', 'author', 'cover']) {
      if (!existing[key] && card[key]) {
        existing[key] = card[key]
        grew = true
      }
    }
  }
  if (grew) s.raw = [...map.values()]
  return grew
}

function recomputeSearch() {
  const s = state.search
  if (!s) return
  s.cards = filterVideos(s.raw, state.store.filters)
  s.hidden = s.raw.length - s.cards.length
}

function searchMetaHtml() {
  const s = state.search
  if (!s) return ''
  if (s.loading && !s.raw.length) return '<span>正在整理结果…</span>'
  if (!s.raw.length) return ''
  const parts = [`${s.cards.length} 个结果`]
  if (s.hidden > 0) parts.push(`已屏蔽 ${s.hidden} 个`)
  if (s.loading) parts.push('加载中…')
  return `<span>${parts.join(' · ')}</span>`
}

function searchResultsHtml() {
  const s = state.search
  if (!s) return ''
  if (s.cards.length) {
    const note = s.loading
      ? '<div class="loading-note"><span class="spinner"></span>继续加载中…</div>'
      : s.exhausted
        ? '<div class="loading-note">已经到底了</div>'
        : ''
    return `<div class="grid">${gridHtml(s.cards)}</div>${note}`
  }
  if (s.loading) return skeletonHtml(10)
  if (s.hidden > 0) {
    return emptyPanel({
      iconName: 'shield',
      title: '结果都被过滤词挡住了',
      text: '抖音搜索有返回内容，但全部命中了你在设置里添加的屏蔽词。可以调整屏蔽词，或换个关键词再搜。',
      actions: `<button class="btn primary" type="button" data-action="settings">调整过滤词</button><button class="btn" type="button" data-action="original">${icon('external')}原版页面</button>`,
    })
  }
  return emptyPanel({
    iconName: 'search',
    title: '没有找到可展示的视频',
    text: '抖音搜索页可能还没加载出结果，或者这个关键词没有视频。换个关键词，或到原版页面看看。',
    actions: `<button class="btn primary" type="button" data-action="search-retry">重试</button><button class="btn" type="button" data-action="original">${icon('external')}原版页面</button><button class="btn" type="button" data-action="open-diagnostics">诊断</button>`,
  }) + searchDebugHtml()
}

function searchDebugHtml() {
  const d = state.search?.debug
  if (!d) return ''
  return `<p class="empty-debug" aria-hidden="true">页面诊断：视频链接 ${d.anchors} · 带图卡片 ${d.anchorsWithImg} · video ${d.videos}</p>`
}

function patchSearch() {
  if (!overlayActive || state.route?.name !== 'search' || !state.search) return
  const meta = shell.querySelector('[data-region="search-meta"]')
  if (meta) meta.innerHTML = searchMetaHtml()
  const results = shell.querySelector('[data-region="search-results"]')
  if (results) results.innerHTML = searchResultsHtml()
}

function finishSearch(s) {
  if (state.search !== s) return
  if (s.poll) clearInterval(s.poll)
  if (s.quiet) clearTimeout(s.quiet)
  s.poll = null
  s.quiet = null
  s.loading = false
  s.done = true
  s.failed = !s.raw.length
  try {
    if (s.raw.length) {
      sessionStorage.setItem(s.cacheKey, JSON.stringify({ ts: Date.now(), cards: s.raw.slice(0, 60) }))
    }
  } catch {
    /* ignore */
  }
  patchSearch()
}

function watchSearch(s, timeoutMs = 8000) {
  if (s.poll) clearInterval(s.poll)
  if (s.quiet) clearTimeout(s.quiet)
  s.quiet = null
  s.watchUntil = Date.now() + timeoutMs
  const evaluate = () => {
    if (state.search !== s || !overlayActive) return
    if (!document.documentElement) return
    let found = []
    try {
      found = extractCards(document)
    } catch (error) {
      s.error = String(error?.stack || error)
    }
    try {
      s.debug = extractDebug(document)
    } catch {
      /* ignore */
    }
    const grew = mergeCards(s, found)
    if (grew) {
      recomputeSearch()
      patchSearch()
    }
    if (grew || ((found.length || hasCardAnchors(document)) && !s.quiet)) {
      if (s.quiet) clearTimeout(s.quiet)
      s.quiet = setTimeout(() => finishSearch(s), 1200)
    }
    if (Date.now() > s.watchUntil) {
      if (!s.raw.length) {
        let payload = { ts: Date.now(), url: location.href, error: s.error || '' }
        try {
          payload = { ...collectDiagnostics(document), error: s.error || '' }
        } catch (error) {
          payload.error = `${payload.error}\n${error?.stack || error}`
        }
        s.debug = { anchors: payload.counts?.anchors || 0, anchorsWithImg: payload.counts?.anchorsWithImg || 0, videos: payload.counts?.videos || 0 }
        void saveDiagnostics(payload)
      }
      finishSearch(s)
    }
  }
  s.evaluate = evaluate
  evaluate()
  s.poll = setInterval(evaluate, 300)
}

function stopSearch() {
  const s = state.search
  if (!s) return
  if (s.poll) clearInterval(s.poll)
  if (s.quiet) clearTimeout(s.quiet)
  state.search = null
}

function startSearch(query) {
  stopSearch()
  const cacheKey = `dyc:search:${query.toLowerCase()}`
  let raw = []
  try {
    const cached = JSON.parse(sessionStorage.getItem(cacheKey) || 'null')
    if (cached && Array.isArray(cached.cards) && Date.now() - (cached.ts || 0) < 30 * 60_000) {
      raw = cached.cards.map(normalizeVideo).filter(Boolean)
    }
  } catch {
    /* ignore */
  }
  const s = {
    query,
    cacheKey,
    raw,
    cards: [],
    hidden: 0,
    loading: true,
    done: false,
    failed: false,
    exhausted: false,
    stall: 0,
    lastMoreAt: 0,
    poll: null,
    quiet: null,
    started: Date.now(),
  }
  state.search = s
  recomputeSearch()
  watchSearch(s, 8000)
}

function retrySearch() {
  if (state.route?.name !== 'search' || !state.search) return
  const s = state.search
  s.loading = true
  s.done = false
  s.failed = false
  s.exhausted = false
  patchSearch()
  watchSearch(s, 8000)
}

function maybeLoadMore() {
  const s = state.search
  if (!s || s.loading || !s.done || s.exhausted) return
  const now = Date.now()
  if (now - s.lastMoreAt < 1200) return
  s.lastMoreAt = now
  const beforeHeight = document.documentElement.scrollHeight
  const beforeY = window.scrollY
  try {
    window.scrollBy(0, Math.round(window.innerHeight * 0.9))
  } catch {
    /* ignore */
  }
  setTimeout(() => {
    if (state.search !== s) return
    const grew = document.documentElement.scrollHeight > beforeHeight + 20
    const moved = window.scrollY > beforeY + 10
    if (grew || moved) {
      s.stall = 0
      s.loading = true
      s.done = false
      s.exhausted = false
      patchSearch()
      watchSearch(s, 6000)
      return
    }
    s.stall += 1
    if (s.stall >= 2) {
      s.exhausted = true
      patchSearch()
    }
  }, 750)
}

// ---------------------------------------------------------------------------
// Overlay rendering (home / search)
// ---------------------------------------------------------------------------

function searchHeadHtml() {
  const query = state.route?.query || ''
  return `<div class="page-head">
    <button class="back-btn" type="button" data-action="go-home">${icon('back')}选择</button>
    <div class="search-query">
      <span class="eyebrow">${icon('search')}搜索</span>
      <h2>“${escapeHtml(query)}”</h2>
    </div>
    <div class="page-meta" data-region="search-meta">${searchMetaHtml()}</div>
  </div>`
}

function heroHtml() {
  return `<section class="hero">
    <span class="eyebrow">${icon('leaf')}少一点算法，多一点选择</span>
    <h1>今天，想看点什么？</h1>
    <p class="sub">择映把抖音从无尽推荐变回搜索与筛选。没有自动播放，没有下滑上瘾，只有你主动点开的视频。</p>
    <form class="hero-search" data-search-form role="search">
      <span class="hs-icon">${icon('search')}</span>
      <input name="q" type="search" placeholder="搜一个你真正想看的…" autocomplete="off" aria-label="搜索视频">
      <button class="hs-submit" type="submit"><span>搜索</span>${icon('arrow')}</button>
    </form>
    <div class="topics" aria-label="推荐搜索方向">
      <span class="topics-label">没想好？挑个方向：</span>
      ${DISCOVER_TOPICS.map((topic) => `<button class="topic-chip" type="button" data-action="topic" data-topic="${topic}">${topic}</button>`).join('')}
    </div>
    <ol class="steps">
      <li><b>1</b><div><strong>搜你想看的</strong><span>搜索仍用抖音官方搜索，择映只把结果整理成干净的卡片。</span></div></li>
      <li><b>2</b><div><strong>点开即全屏</strong><span>点击封面展开成沉浸播放；再点画面或按 Esc 关闭。</span></div></li>
      <li><b>3</b><div><strong>看完就结束</strong><span>没有自动连播和下滑推荐，想留的放进稍后看。</span></div></li>
    </ol>
  </section>`
}

function shelfHtml() {
  const { watchLater, history } = state.store
  let list = watchLater
  let title = '稍后看'
  let tab = 'watchlater'
  if (!list.length && history.length) {
    list = history
    title = '最近看过'
    tab = 'history'
  }
  if (!list.length) return ''
  const recent = list.slice(0, 5)
  return `<section class="shelf">
    <div class="shelf-head">
      <h2>${title}</h2>
      <button class="link-btn" type="button" data-action="go-tab" data-tab="${tab}">查看全部${icon('arrow')}</button>
    </div>
    <div class="grid">${gridHtml(recent)}</div>
  </section>`
}

function listBodyHtml(tab) {
  const list = tab === 'watchlater' ? state.store.watchLater : state.store.history
  const title = tab === 'watchlater' ? '稍后看' : '历史'
  const clearBtn =
    tab === 'history' && list.length
      ? `<button class="btn" type="button" data-action="clear-history">${state.confirmClear ? '再点一次清空' : '清空历史'}</button>`
      : ''
  let body
  if (list.length) {
    body = `<div class="grid">${gridHtml(list)}</div>`
  } else if (tab === 'watchlater') {
    body = emptyPanel({
      iconName: 'bookmark',
      title: '稍后看还是空的',
      text: '在卡片或播放页点击书签，把想看的留在这里，之后再慢慢看。',
      actions: '<button class="btn primary" type="button" data-action="go-tab" data-tab="choice">去选择</button>',
    })
  } else {
    body = emptyPanel({
      iconName: 'clock',
      title: '还没有观看记录',
      text: '点开的视频会记在这里，方便回头再找。历史只保存在本机，可以随时关闭或清空。',
      actions: '<button class="btn primary" type="button" data-action="go-tab" data-tab="choice">去选择</button>',
    })
  }
  return `<div class="page-head">
    <button class="back-btn" type="button" data-action="go-tab" data-tab="choice">${icon('back')}选择</button>
    <h2>${title}</h2>
    <div class="page-meta"><span>${list.length} 个视频</span>${clearBtn}</div>
  </div>
  ${body}`
}

function homeBodyHtml() {
  if (state.tab === 'watchlater' || state.tab === 'history') return listBodyHtml(state.tab)
  return `${heroHtml()}${shelfHtml()}`
}

function dockHtml() {
  const isHome = state.route?.name === 'home'
  const active = isHome ? state.tab : ''
  const count = (key) => state.store[key].length
  return `<nav class="dock glass" aria-label="页面导航">
    <button class="dock-btn${active === 'choice' ? ' active' : ''}" type="button" data-action="go-tab" data-tab="choice">${icon('grid')}选择</button>
    <button class="dock-btn${active === 'watchlater' ? ' active' : ''}" type="button" data-action="go-tab" data-tab="watchlater">${icon('bookmark')}稍后看<span class="dock-count" data-count="watchLater">${count('watchLater')}</span></button>
    <button class="dock-btn${active === 'history' ? ' active' : ''}" type="button" data-action="go-tab" data-tab="history">${icon('clock')}历史<span class="dock-count" data-count="history">${count('history')}</span></button>
  </nav>`
}

function bindScroll() {
  const scroller = shell.querySelector('[data-scroll]')
  if (!scroller) return
  scroller.addEventListener(
    'scroll',
    () => {
      if (state.route?.name !== 'search' || !state.search) return
      if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 360) maybeLoadMore()
    },
    { passive: true },
  )
}

function renderOverlay() {
  if (!overlayActive) return
  const route = state.route
  const isSearch = route.name === 'search'
  const isHome = route.name === 'home'
  applySettings()
  shell.dataset.view = route.name
  state.videoMap = new Map()
  const hideTopSearch = isHome && state.tab === 'choice'
  const theme = state.store.settings.theme
  const themeIcon = theme === 'dark' ? 'sun' : 'moon'
  const themeLabel = THEME_LABELS[theme]
  const topValue = isSearch ? route.query : ''
  shell.innerHTML = `<div class="topbar glass">
      <button class="brand-btn" type="button" data-action="go-home" aria-label="择映首页">${brand()}</button>
      <form class="topsearch" data-search-form role="search"${hideTopSearch ? ' hidden' : ''}>
        ${icon('search')}
        <input name="q" type="search" placeholder="搜索想看的视频…" value="${escapeHtml(topValue)}" autocomplete="off" aria-label="搜索视频">
        <button class="topsearch-btn" type="submit" aria-label="搜索">${icon('arrow')}</button>
      </form>
      <div class="top-actions">
        <button class="icon-btn" type="button" data-action="theme" aria-label="切换外观（当前：${themeLabel}）" title="外观：${themeLabel}">${icon(themeIcon)}</button>
        <button class="ghost-btn" type="button" data-action="original" aria-label="查看原版页面" title="暂时关闭择映，查看原版页面">${icon('external')}<span>原版页面</span></button>
        <button class="icon-btn" type="button" data-action="settings" aria-label="设置" title="设置">${icon('sliders')}</button>
      </div>
    </div>
    <div class="scroll" data-scroll>
      <div class="wrap">
        ${isSearch ? `${searchHeadHtml()}<div data-region="search-results">${searchResultsHtml()}</div>` : `<div data-region="home-body">${homeBodyHtml()}</div>`}
        ${footnoteHtml()}
      </div>
    </div>
    ${dockHtml()}`
  bindScroll()
}

function patchHomeBody() {
  if (!overlayActive || state.route?.name !== 'home') return
  const region = shell.querySelector('[data-region="home-body"]')
  if (region) region.innerHTML = homeBodyHtml()
}

function patchDock() {
  if (!overlayActive) return
  const map = { watchLater: state.store.watchLater.length, history: state.store.history.length }
  shell.querySelectorAll('[data-count]').forEach((node) => {
    const key = node.dataset.count
    if (key in map) node.textContent = String(map[key])
  })
}

function patchSaved() {
  if (!overlayActive) return
  const saved = savedIds()
  shell.querySelectorAll('.save-btn[data-id]').forEach((btn) => {
    const isSaved = saved.has(btn.dataset.id)
    btn.classList.toggle('active', isSaved)
    btn.setAttribute('aria-pressed', String(isSaved))
    btn.setAttribute('aria-label', isSaved ? '移出稍后看' : '加入稍后看')
    btn.setAttribute('title', isSaved ? '移出稍后看' : '加入稍后看')
    btn.innerHTML = icon(isSaved ? 'check' : 'bookmark')
  })
}

function updateThemeButton() {
  const btn = shell.querySelector('[data-action="theme"]')
  if (!btn) return
  const theme = state.store.settings.theme
  const label = THEME_LABELS[theme]
  btn.innerHTML = icon(theme === 'dark' ? 'sun' : 'moon')
  btn.setAttribute('aria-label', `切换外观（当前：${label}）`)
  btn.setAttribute('title', `外观：${label}`)
}

function mountOverlay(route) {
  overlayActive = true
  host.dataset.mode = route.name
  document.documentElement.classList.add('dyc-overlay')
  if (route.name === 'home') {
    state.tab = consumePendingTab() || state.tab || 'choice'
  }
  renderOverlay()
  silenceUnderlyingMedia()
  if (route.name === 'search') startSearch(route.query)
}

function consumePendingTab() {
  try {
    const value = sessionStorage.getItem('dyc:home-tab')
    if (value) {
      sessionStorage.removeItem('dyc:home-tab')
      return ['choice', 'watchlater', 'history'].includes(value) ? value : null
    }
  } catch {
    /* ignore */
  }
  return null
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

function goSearch(query) {
  const q = String(query || '').trim()
  if (!q) return
  location.href = `https://www.douyin.com/search/${encodeURIComponent(q)}?type=video`
}

function goHomeTab(tab) {
  if (state.route?.name === 'home') {
    state.tab = tab
    state.confirmClear = false
    renderOverlay()
    const scroller = shell.querySelector('[data-scroll]')
    if (scroller) scroller.scrollTop = 0
    return
  }
  try {
    sessionStorage.setItem('dyc:home-tab', tab)
  } catch {
    /* ignore */
  }
  location.href = 'https://www.douyin.com/'
}

function goOriginal() {
  const url = new URL(location.href)
  url.searchParams.set('dyc', 'off')
  location.href = url.href
}

function enableChoice() {
  const url = new URL(location.href)
  url.searchParams.delete('dyc')
  location.href = url.href
}

function openDiagnostics() {
  try {
    const runtime = globalThis.chrome?.runtime
    if (runtime?.sendMessage) {
      runtime.sendMessage({ type: 'open-diagnostics' }, () => void runtime.lastError)
      return
    }
    if (runtime?.getURL) {
      window.open(runtime.getURL('src/choice/index.html#diagnostics'), '_blank')
      return
    }
  } catch {
    /* ignore */
  }
  showToast('请点击浏览器工具栏的择映图标进入设置，再打开诊断')
}

function openSettings() {  try {
    const runtime = globalThis.chrome?.runtime
    if (runtime?.sendMessage) {
      runtime.sendMessage({ type: 'open-settings' }, () => void runtime.lastError)
      return
    }
    if (runtime?.getURL) {
      window.open(runtime.getURL('src/choice/index.html#settings'), '_blank')
      return
    }
  } catch {
    /* ignore */
  }
  showToast('请点击浏览器工具栏的择映图标进入设置')
}

function openVideo(video, cardEl) {
  if (!video) return
  const coverNode = cardEl?.querySelector('.cover')
  const rect = coverNode?.getBoundingClientRect()
  writeTransition({
    id: video.id,
    cover: video.cover || '',
    title: video.title || '',
    author: video.author || '',
    rect: rect ? { x: rect.x, y: rect.y, w: rect.width, h: rect.height } : null,
    ts: Date.now(),
  })
  location.href = video.url || `https://www.douyin.com/video/${video.id}`
}

function toggleSaveById(id) {
  const video = findVideo(id)
  if (!video) return false
  const list = state.store.watchLater
  const exists = list.some((entry) => entry.id === id)
  const next = exists ? removeVideo(list, id) : upsertVideo(list, video, { limit: 200, stamp: 'savedAt' })
  state.store = { ...state.store, watchLater: next }
  void saveState({ watchLater: next })
  if (overlayActive) {
    patchSaved()
    patchDock()
    if (state.route?.name === 'home' && state.tab === 'watchlater') patchHomeBody()
  }
  showToast(exists ? '已移出稍后看' : '已加入稍后看')
  return !exists
}

function recordHistory(video) {
  if (!state.store.settings.historyEnabled) return
  const next = upsertVideo(state.store.history, video, { limit: 200, stamp: 'watchedAt' })
  state.store = { ...state.store, history: next }
  void saveState({ history: next })
  patchDock()
}

function cycleTheme() {
  const current = state.store.settings.theme
  const nextTheme = THEME_ORDER[(THEME_ORDER.indexOf(current) + 1) % THEME_ORDER.length]
  const settings = { ...state.store.settings, theme: nextTheme }
  state.store = { ...state.store, settings }
  void saveState({ settings })
  applySettings()
  updateThemeButton()
}

function clearHistory() {
  if (!state.confirmClear) {
    state.confirmClear = true
    clearTimeout(state.confirmTimer)
    state.confirmTimer = setTimeout(() => {
      state.confirmClear = false
      if (overlayActive && state.route?.name === 'home' && state.tab === 'history') patchHomeBody()
    }, 3200)
    patchHomeBody()
    showToast('再点一次清空全部观看历史')
    return
  }
  state.confirmClear = false
  clearTimeout(state.confirmTimer)
  state.store = { ...state.store, history: [] }
  void saveState({ history: [] })
  patchDock()
  patchHomeBody()
  showToast('已清空观看历史')
}

function onShellClick(event) {
  const target = event.target?.closest?.('[data-action]')
  if (!target) return
  const action = target.dataset.action
  if (action === 'open') {
    openVideo(findVideo(target.dataset.id), target.closest('.card'))
  } else if (action === 'save') {
    toggleSaveById(target.dataset.id)
  } else if (action === 'go-home') {
    if (state.route?.name === 'home') {
      state.tab = 'choice'
      renderOverlay()
    } else {
      location.href = 'https://www.douyin.com/'
    }
  } else if (action === 'go-tab') {
    goHomeTab(target.dataset.tab || 'choice')
  } else if (action === 'theme') {
    cycleTheme()
  } else if (action === 'original') {
    goOriginal()
  } else if (action === 'settings') {
    openSettings()
  } else if (action === 'clear-history') {
    clearHistory()
  } else if (action === 'search-retry') {
    retrySearch()
  } else if (action === 'topic') {
    goSearch(target.dataset.topic)
  } else if (action === 'open-diagnostics') {
    openDiagnostics()
  } else if (action === 'enable-choice') {
    enableChoice()
  }
}

function onShellSubmit(event) {
  const form = event.target?.closest?.('[data-search-form]')
  if (!form) return
  event.preventDefault()
  const input = form.querySelector('input[name="q"]')
  goSearch(input?.value)
}

// ---------------------------------------------------------------------------
// Routing & lifecycle
// ---------------------------------------------------------------------------

const playerApi = {
  getState: () => state.store,
  toggleSave: (video) => {
    const next = upsertVideo(state.store.watchLater, video, { limit: 200, stamp: 'savedAt' })
    const exists = state.store.watchLater.some((entry) => entry.id === video.id)
    // Player calls this to toggle: if it already existed, remove it.
    const finalList = exists ? removeVideo(state.store.watchLater, video.id) : next
    state.store = { ...state.store, watchLater: finalList }
    void saveState({ watchLater: finalList })
    return !exists
  },
  recordHistory: (video) => recordHistory(video),
  toast: (message) => showToast(message),
  onAbort: () => {
    state.abortedKey = currentKey
    teardownView()
  },
}

function teardownView() {
  if (player) {
    player.cleanup()
    player = null
  }
  overlayActive = false
  document.documentElement.classList.remove('dyc-overlay', 'dyc-focus')
  stopSearch()
  clearTimeout(state.confirmTimer)
  state.confirmClear = false
  if (shell) {
    shell.innerHTML = ''
    delete shell.dataset.view
  }
  if (host) host.dataset.mode = 'none'
}

function mountBypass() {
  host.dataset.mode = 'bypass'
  shell.dataset.view = 'bypass'
  applySettings()
  shell.innerHTML = `<button class="bypass-pill" type="button" data-action="enable-choice" title="重新开启择映">${brand(true)}<span>开启择映</span></button>`
}

function routeTo(route, force = false) {
  const key = JSON.stringify(route)
  if (!force && key === currentKey) return
  teardownView()
  currentKey = key
  state.route = route
  if (!state.store.settings.enabled) {
    host.dataset.mode = 'none'
    return
  }
  if (route.name === 'focus') {
    if (state.abortedKey === key) {
      host.dataset.mode = 'none'
      return
    }
    host.dataset.mode = 'focus'
    shell.dataset.view = 'focus'
    applySettings()
    player = mountPlayer({ shell, route, api: playerApi })
  } else if (route.name === 'home' || route.name === 'search') {
    mountOverlay(route)
  } else if (route.name === 'bypass') {
    mountBypass()
  } else {
    host.dataset.mode = 'none'
    shell.dataset.view = ''
  }
}

async function handleStorageChange() {
  const prev = state.store
  const next = await loadState()
  state.store = next
  applySettings()
  const enabledChanged = prev.settings.enabled !== next.settings.enabled
  if (enabledChanged) {
    routeTo(parseRoute(), true)
    return
  }
  const listsChanged =
    JSON.stringify(prev.watchLater) !== JSON.stringify(next.watchLater) ||
    JSON.stringify(prev.history) !== JSON.stringify(next.history) ||
    JSON.stringify(prev.filters) !== JSON.stringify(next.filters)
  if (overlayActive) {
    if (state.route?.name === 'search') {
      recomputeSearch()
      patchSearch()
    }
    if (state.route?.name === 'home' && listsChanged) {
      if (state.tab === 'watchlater' || state.tab === 'history') renderOverlay()
      else patchSaved()
    } else {
      patchSaved()
    }
    patchDock()
    updateThemeButton()
  }
  if (player) player.update()
}

function init() {
  host = document.createElement('div')
  host.id = 'douyin-choice-host'
  shadow = host.attachShadow({ mode: 'open' })

  const style = document.createElement('style')
  style.textContent = cssText
  shadow.append(style)

  shell = document.createElement('div')
  shell.className = 'dyc'
  shell.dataset.view = ''
  shell.dataset.theme = 'auto'
  shell.dataset.motion = '1'
  shadow.append(shell)
  host.dataset.mode = 'none'

  const pageStyle = document.createElement('style')
  pageStyle.id = 'dyc-page-style'
  pageStyle.textContent = PAGE_STYLE
  document.documentElement.append(pageStyle)
  document.documentElement.append(host)

  shell.addEventListener('click', onShellClick)
  shell.addEventListener('submit', onShellSubmit)

  document.addEventListener(
    'play',
    (event) => {
      if (!isMedia(event.target)) return
      if (overlayActive) {
        try {
          event.target.muted = true
          event.target.pause()
        } catch {
          /* ignore */
        }
      }
    },
    true,
  )

  window.addEventListener('popstate', () => routeTo(parseRoute()))

  onStoreChange(() => {
    void handleStorageChange()
  })

  loadState().then((store) => {
    state.store = store
    applySettings()
    routeTo(parseRoute(), true)
  })

  setInterval(() => {
    routeTo(parseRoute())
    if (overlayActive) silenceUnderlyingMedia()
  }, 350)
}

init()
