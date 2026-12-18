import { canonicalUrl, normalizeVideo } from '../shared/storage.js'
import { brand, escapeHtml, icon } from '../shared/ui.js'

export const TRANSITION_KEY = 'dyc:transition'
export const FROM_KEY = 'dyc:from-choice'

export function readTransition() {
  try {
    const value = JSON.parse(sessionStorage.getItem(TRANSITION_KEY) || 'null')
    if (!value || !value.id || Date.now() - (value.ts || 0) > 30_000) return null
    return value
  } catch {
    return null
  }
}

export function writeTransition(value) {
  try {
    sessionStorage.setItem(TRANSITION_KEY, JSON.stringify(value))
    sessionStorage.setItem(FROM_KEY, '1')
  } catch {
    /* sessionStorage can be unavailable on restricted pages */
  }
}

export function clearTransition() {
  try {
    sessionStorage.removeItem(TRANSITION_KEY)
    sessionStorage.removeItem(FROM_KEY)
  } catch {
    /* ignore */
  }
}

function readFromChoice() {
  try {
    return sessionStorage.getItem(FROM_KEY) === '1'
  } catch {
    return false
  }
}

function clampRect(rect) {
  const x = Math.max(0, Math.min(window.innerWidth - 2, rect.x))
  const y = Math.max(0, Math.min(window.innerHeight - 2, rect.y))
  const w = Math.max(2, Math.min(window.innerWidth - x, rect.w))
  const h = Math.max(2, Math.min(window.innerHeight - y, rect.h))
  return { x, y, w, h }
}

function metaContent(selector) {
  return document.querySelector(selector)?.getAttribute('content')?.trim() || ''
}

function cleanPageTitle(raw = '') {
  return raw
    .replace(/\s*[-–—|·]\s*抖音.*$/i, '')
    .replace(/^抖音\s*[-–—|·]\s*/i, '')
    .trim()
}

function findMainVideo() {
  const candidates = [...document.querySelectorAll('video')]
  if (!candidates.length) return null
  const scored = candidates.map((video) => {
    const rect = video.getBoundingClientRect()
    const style = getComputedStyle(video)
    let score = rect.width * rect.height
    if (style.display === 'none' || style.visibility === 'hidden' || rect.width < 80 || rect.height < 80) score -= 1e9
    if (video.closest('[data-e2e="feed-active-video"]')) score += 1e5
    if (video.closest('[data-e2e*="recommend" i], [class*="recommend" i]')) score -= 5e4
    return { video, score }
  })
  scored.sort((a, b) => b.score - a.score)
  return scored[0]?.score > 0 ? scored[0].video : null
}

function choosePlayerRoot(video) {
  const viewport = window.innerWidth * window.innerHeight
  const known = video.closest(
    '[data-e2e="feed-active-video"], [data-e2e="video-detail"], [data-e2e="video-player"], [data-e2e="detail-video"], [class*="video-player" i], [class*="VideoPlayer"]',
  )
  if (known) {
    const rect = known.getBoundingClientRect()
    const single = known.querySelectorAll('video').length === 1
    const compact = (known.textContent || '').trim().length < 400
    const bounded = rect.width * rect.height < viewport * 2
    if (single && compact && bounded) return known
  }
  let root = video.parentElement || video
  for (let depth = 0; depth < 2; depth += 1) {
    const parent = root.parentElement
    if (!parent || parent === document.body || parent === document.documentElement) break
    const rect = parent.getBoundingClientRect()
    const single = parent.querySelectorAll('video').length === 1
    const compact = (parent.textContent || '').trim().length < 240
    if (single && compact && rect.width * rect.height < viewport * 1.3) root = parent
    else break
  }
  return root
}

export function mountPlayer({ shell, route, api }) {
  let disposed = false
  let video = null
  let meta = null
  let playerRoot = null
  let closing = false
  let revealed = false
  let trans = null
  const hiddenElements = []
  const savedStyles = []
  const timers = new Set()
  const intervals = new Set()
  const cleanups = []
  const state = () => api.getState()

  const rootNode = () => shell

  const reducedMotion = () => {
    const settings = state().settings
    if (!settings.motion) return true
    return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  }

  function later(fn, ms) {
    const id = setTimeout(() => {
      timers.delete(id)
      if (!disposed) fn()
    }, ms)
    timers.add(id)
    return id
  }

  function on(target, type, listener, options) {
    target.addEventListener(type, listener, options)
    cleanups.push(() => target.removeEventListener(type, listener, options))
  }

  shell.dataset.view = 'focus'
  shell.innerHTML = `
    <div class="focus-layer">
      <div class="veil show" aria-hidden="true"><div class="spinner"></div><span>正在准备播放…</span></div>
      <div class="curtain" aria-hidden="true"></div>
      <div class="focus-top">
        <span class="focus-chip">${brand(true)}<span>沉浸播放</span></span>
        <div class="focus-actions">
          <button class="focus-btn icon-only" data-f="mute" type="button" aria-label="静音" title="静音">${icon('volume')}</button>
          <button class="focus-btn" data-f="save" type="button" aria-label="加入稍后看">${icon('bookmark')}<span>稍后看</span></button>
          <button class="focus-btn icon-only" data-f="close" type="button" aria-label="关闭视频" title="关闭视频">${icon('close')}</button>
        </div>
      </div>
      <div class="focus-hint" role="status">点击画面或按 Esc 返回选择<i></i>空格 暂停</div>
      <button class="play-gate" type="button" hidden>
        <span class="play-gate-circle">${icon('play')}</span>
        <span>点击播放</span>
      </button>
      <div class="ended" hidden>
        <p class="ended-eyebrow">看完了</p>
        <h2 class="ended-title"></h2>
        <div class="ended-actions">
          <button class="btn" data-f="replay" type="button">再看一遍</button>
          <button class="btn primary" data-f="close" type="button">回到选择</button>
        </div>
      </div>
    </div>`

  const layer = shell.querySelector('.focus-layer')
  const veil = shell.querySelector('.veil')
  const curtain = shell.querySelector('.curtain')
  const gate = shell.querySelector('.play-gate')
  const ended = shell.querySelector('.ended')
  const endedTitle = shell.querySelector('.ended-title')
  const hint = shell.querySelector('.focus-hint')
  const muteBtn = shell.querySelector('[data-f="mute"]')
  const saveBtn = shell.querySelector('[data-f="save"]')

  function showToast(message) {
    api.toast(message)
  }

  function startCurtain(transition) {
    if (!transition?.rect) return
    if (transition.cover) {
      curtain.style.backgroundImage = `url("${transition.cover.replace(/"/g, '%22')}")`
    }
    curtain.style.transform = 'none'
    curtain.style.borderRadius = '0px'
    curtain.classList.add('show')
    const W = window.innerWidth
    const H = window.innerHeight
    const r = clampRect(transition.rect)
    const sx = Math.max(r.w / W, 0.02)
    const sy = Math.max(r.h / H, 0.02)
    const radius = 18
    const anim = curtain.animate(
      [
        { transform: `translate(${r.x}px, ${r.y}px) scale(${sx}, ${sy})`, borderRadius: `${radius / sx}px / ${radius / sy}px` },
        { transform: 'translate(0px, 0px) scale(1, 1)', borderRadius: '0px' },
      ],
      { duration: 320, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' },
    )
    anim.finished
      .then(() => {
        if (disposed) return
        if (!revealed) fadeCurtain()
      })
      .catch(() => {})
  }

  function fadeCurtain() {
    if (!curtain.classList.contains('show')) return
    const anim = curtain.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, easing: 'ease', fill: 'forwards' })
    anim.finished
      .then(() => {
        curtain.classList.remove('show')
        for (const running of curtain.getAnimations()) running.cancel()
        curtain.style.backgroundImage = ''
      })
      .catch(() => {})
  }

  function revealStage() {
    if (revealed || disposed) return
    revealed = true
    veil.style.pointerEvents = 'none'
    veil.classList.remove('show')
    for (const anim of veil.getAnimations()) anim.cancel()
    fadeCurtain()
    layer.classList.add('ready')
    if (!reducedMotion()) {
      later(() => hint.classList.add('show'), 260)
      later(() => hint.classList.remove('show'), 3600)
    }
  }

  function applyLayout(target) {
    playerRoot = choosePlayerRoot(target)
    const path = []
    let el = playerRoot
    while (el && el !== document.body && el !== document.documentElement) {
      path.unshift(el)
      el = el.parentElement
    }

    const skip = new Set(['SCRIPT', 'STYLE', 'LINK', 'TEMPLATE', 'NOSCRIPT'])
    let parent = document.body
    for (const node of path) {
      for (const sibling of [...parent.children]) {
        if (sibling === node || skip.has(sibling.tagName)) continue
        hiddenElements.push({
          el: sibling,
          display: sibling.style.getPropertyValue('display'),
          priority: sibling.style.getPropertyPriority('display'),
        })
        sibling.style.setProperty('display', 'none', 'important')
      }
      parent = node
    }

    const neutralize = (el) => {
      savedStyles.push({ el, style: el.getAttribute('style') })
      const s = el.style
      s.setProperty('position', 'static', 'important')
      s.setProperty('transform', 'none', 'important')
      s.setProperty('translate', 'none', 'important')
      s.setProperty('rotate', 'none', 'important')
      s.setProperty('scale', 'none', 'important')
      s.setProperty('filter', 'none', 'important')
      s.setProperty('backdrop-filter', 'none', 'important')
      s.setProperty('perspective', 'none', 'important')
      s.setProperty('contain', 'none', 'important')
      s.setProperty('clip-path', 'none', 'important')
      s.setProperty('overflow', 'visible', 'important')
      s.setProperty('width', 'auto', 'important')
      s.setProperty('height', 'auto', 'important')
      s.setProperty('min-width', '0', 'important')
      s.setProperty('min-height', '0', 'important')
      s.setProperty('max-width', 'none', 'important')
      s.setProperty('max-height', 'none', 'important')
      s.setProperty('margin', '0', 'important')
      s.setProperty('padding', '0', 'important')
      s.setProperty('border', '0', 'important')
      s.setProperty('opacity', '1', 'important')
      s.setProperty('display', 'block', 'important')
      s.setProperty('pointer-events', 'none', 'important')
    }

    for (const ancestor of path.slice(0, -1)) neutralize(ancestor)

    for (let inner = target.parentElement; inner && inner !== playerRoot; inner = inner.parentElement) {
      savedStyles.push({ el: inner, style: inner.getAttribute('style') })
      const s = inner.style
      s.setProperty('transform', 'none', 'important')
      s.setProperty('translate', 'none', 'important')
      s.setProperty('rotate', 'none', 'important')
      s.setProperty('scale', 'none', 'important')
      s.setProperty('filter', 'none', 'important')
      s.setProperty('backdrop-filter', 'none', 'important')
      s.setProperty('perspective', 'none', 'important')
      s.setProperty('contain', 'none', 'important')
      s.setProperty('clip-path', 'none', 'important')
      s.setProperty('overflow', 'visible', 'important')
    }

    playerRoot.classList.add('dyc-player-root')
    document.documentElement.classList.add('dyc-focus')
  }

  function restoreLayout() {
    for (const entry of hiddenElements.splice(0).reverse()) {
      if (entry.display) entry.el.style.setProperty('display', entry.display, entry.priority)
      else entry.el.style.removeProperty('display')
    }
    for (const entry of savedStyles.splice(0).reverse()) {
      if (entry.style === null) entry.el.removeAttribute('style')
      else entry.el.setAttribute('style', entry.style)
    }
    if (playerRoot) playerRoot.classList.remove('dyc-player-root')
    document.documentElement.classList.remove('dyc-focus')
  }

  function collectMeta() {
    const fallbackCover = trans?.id === route.id ? trans.cover : ''
    const rawTitle = metaContent('meta[property="og:title"]') || metaContent('meta[name="twitter:title"]') || document.querySelector('h1')?.textContent || document.title || ''
    let title = cleanPageTitle(rawTitle)
    if (!title || /^抖音(?:[-·]记录美好生活)?$/.test(title)) title = trans?.title || ''
    if (!title) title = `抖音视频 ${route.id}`
    const authorNode = document.querySelector(
      '[data-e2e="video-author-name"], [data-e2e="user-name"], [data-e2e="detail-video-author"], [data-e2e*="author" i]',
    )
    let author = trans?.author || authorNode?.textContent?.trim().replace(/^@/, '') || ''
    if (author.length > 80) author = ''
    const cover = trans?.cover || fallbackCover || video?.poster || metaContent('meta[property="og:image"]') || metaContent('meta[name="twitter:image"]') || ''
    const url = canonicalUrl(route.url) || `https://www.douyin.com/video/${route.id}`
    return normalizeVideo({ url, title, author, cover }) || { id: route.id, url, title, author, cover: '' }
  }

  function updateSaveButton() {
    if (!meta) return
    const saved = state().watchLater.some((entry) => entry.id === meta.id)
    saveBtn.classList.toggle('saved', saved)
    saveBtn.innerHTML = `${icon(saved ? 'check' : 'bookmark')}<span>${saved ? '已保存' : '稍后看'}</span>`
    saveBtn.setAttribute('aria-pressed', String(saved))
    saveBtn.setAttribute('aria-label', saved ? '移出稍后看' : '加入稍后看')
  }

  function updateMuteButton() {
    if (!video) return
    muteBtn.innerHTML = icon(video.muted ? 'mute' : 'volume')
    muteBtn.setAttribute('aria-label', video.muted ? '取消静音' : '静音')
    muteBtn.setAttribute('title', video.muted ? '取消静音' : '静音')
  }

  let historyTimer = null
  function scheduleHistory() {
    if (historyTimer || !meta) return
    historyTimer = later(() => {
      historyTimer = null
      if (disposed || closing) return
      api.recordHistory(meta)
    }, 600)
  }

  function showGate() {
    if (disposed || closing) return
    gate.hidden = false
  }

  async function startPlayback() {
    if (!video) return
    try {
      video.muted = false
      await video.play()
      gate.hidden = true
    } catch {
      showGate()
    }
  }

  function showEnded() {
    if (disposed || closing) return
    if (!meta) meta = collectMeta()
    endedTitle.textContent = meta.title || '这个视频看完了'
    ended.hidden = false
    hint.classList.remove('show')
  }

  function hideEnded() {
    ended.hidden = true
  }

  function close(reason = 'user') {
    if (closing || disposed) return
    closing = true
    const fromChoice = readFromChoice()
    let navigated = false
    const go = () => {
      if (navigated) return
      navigated = true
      clearTransition()
      if (reason === 'switched' || reason === 'detached') {
        location.href = 'https://www.douyin.com/'
        return
      }
      if (fromChoice && history.length > 1) history.back()
      else location.href = 'https://www.douyin.com/'
    }

    try {
      video?.pause()
    } catch {
      /* ignore */
    }

    if (reason === 'detached' || reducedMotion() || !video || !revealed) {
      go()
      return
    }

    const rect = trans?.id === route.id ? trans.rect : null
    const cover = meta?.cover || trans?.cover || video.poster || ''
    if (cover) curtain.style.backgroundImage = `url("${cover.replace(/"/g, '%22')}")`
    curtain.style.transform = 'none'
    curtain.style.borderRadius = '0px'
    curtain.classList.add('show')
    if (rect) {
      const W = window.innerWidth
      const H = window.innerHeight
      const r = clampRect(rect)
      const sx = Math.max(r.w / W, 0.02)
      const sy = Math.max(r.h / H, 0.02)
      const anim = curtain.animate(
        [
          { transform: 'translate(0px, 0px) scale(1, 1)', borderRadius: '0px' },
          { transform: `translate(${r.x}px, ${r.y}px) scale(${sx}, ${sy})`, borderRadius: `${18 / sx}px / ${18 / sy}px` },
        ],
        { duration: 240, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', fill: 'forwards' },
      )
      anim.finished.then(go).catch(go)
    } else {
      const anim = curtain.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 170, easing: 'ease', fill: 'forwards' })
      anim.finished.then(go).catch(go)
    }
  }

  function onKeyDown(event) {
    if (disposed || closing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close('esc')
      return
    }
    if (event.code === 'Space' || event.key === ' ') {
      const target = event.target
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target?.isContentEditable) return
      event.preventDefault()
      event.stopPropagation()
      if (!gate.hidden) {
        startPlayback()
        return
      }
      if (ended.hidden === false) {
        hideEnded()
        if (video) {
          video.currentTime = 0
          startPlayback()
        }
        return
      }
      if (!video) return
      if (video.paused) startPlayback()
      else video.pause()
      return
    }
    if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown'].includes(event.key)) {
      event.preventDefault()
      event.stopPropagation()
    }
  }

  function onRootClick(event) {
    if (disposed || closing || !playerRoot) return
    if (!playerRoot.contains(event.target)) return
    if (!gate.hidden) {
      startPlayback()
      return
    }
    const interactive = event.target.closest(
      'button, a, input, select, textarea, [role="button"], [role="slider"], [contenteditable="true"], [class*="control" i], [data-e2e*="control" i]',
    )
    if (interactive) return
    close('click')
  }

  function onEndedCapture(event) {
    if (event.target !== video) return
    event.stopImmediatePropagation()
    if (event.cancelable) event.preventDefault()
    showEnded()
  }

  function onPlaying() {
    if (disposed) return
    gate.hidden = true
    hideEnded()
    scheduleHistory()
  }

  function bindPlayerEvents(target) {
    on(target, 'playing', onPlaying)
    on(target, 'volumechange', updateMuteButton)
    on(target, 'click', (event) => {
      if (disposed || closing) return
      if (!gate.hidden) {
        event.preventDefault()
        event.stopPropagation()
        startPlayback()
        return
      }
      event.preventDefault()
      event.stopPropagation()
      close('click')
    })
  }

  on(document, 'keydown', onKeyDown, true)
  on(document, 'ended', onEndedCapture, true)
  on(document, 'play', (event) => {
    if (disposed || closing) return
    if (event.target instanceof HTMLMediaElement && event.target !== video && !playerRoot?.contains(event.target)) {
      event.target.pause()
    }
  }, true)

  shell.querySelectorAll('[data-f]').forEach((button) => {
    on(button, 'click', (event) => {
      event.stopPropagation()
      const action = button.dataset.f
      if (action === 'close') close('button')
      else if (action === 'replay') {
        hideEnded()
        if (video) {
          video.currentTime = 0
          startPlayback()
        }
      } else if (action === 'mute' && video) {
        video.muted = !video.muted
        updateMuteButton()
      } else if (action === 'save' && meta) {
        const saved = api.toggleSave(meta)
        updateSaveButton()
        showToast(saved ? '已加入稍后看' : '已移出稍后看')
      }
    })
  })
  on(gate, 'click', (event) => {
    event.preventDefault()
    event.stopPropagation()
    startPlayback()
  })

  trans = readTransition()
  if (trans && trans.id !== route.id) {
    trans = null
    clearTransition()
  }
  if (!reducedMotion() && trans?.rect) startCurtain(trans)

  const findStarted = Date.now()
  const poll = setInterval(() => {
    if (disposed) return
    if (!video) {
      const candidate = findMainVideo()
      if (candidate) {
        video = candidate
        clearInterval(poll)
        intervals.delete(poll)
        onReady()
      } else if (Date.now() - findStarted > 9000) {
        clearInterval(poll)
        intervals.delete(poll)
        if (!disposed) api.onAbort?.()
      }
      return
    }
    if (!playerRoot?.isConnected) {
      close('detached')
    }
  }, 110)
  intervals.add(poll)

  let initialSrc = ''
  const srcPoll = setInterval(() => {
    if (disposed || !video) return
    const current = video.currentSrc || video.src
    if (!initialSrc && current) initialSrc = current
    else if (initialSrc && current && current !== initialSrc) {
      close('switched')
    }
  }, 700)
  intervals.add(srcPoll)

  function onReady() {
    if (disposed) return
    applyLayout(video)
    bindPlayerEvents(video)
    meta = collectMeta()
    updateSaveButton()
    updateMuteButton()
    revealStage()
    startPlayback()
    const onLoadedMetadata = () => {
      if (!disposed) updateMuteButton()
    }
    on(video, 'loadedmetadata', onLoadedMetadata)
  }

  function cleanup() {
    if (disposed) return
    disposed = true
    for (const id of timers) clearTimeout(id)
    timers.clear()
    for (const id of intervals) clearInterval(id)
    intervals.clear()
    for (const off of cleanups.splice(0).reverse()) off()
    try {
      video?.pause()
    } catch {
      /* ignore */
    }
    restoreLayout()
    document.documentElement.classList.remove('dyc-focus')
    shell.innerHTML = ''
    delete shell.dataset.view
  }

  function update() {
    updateSaveButton()
    if (video) updateMuteButton()
  }

  return { cleanup, update, close }
}
