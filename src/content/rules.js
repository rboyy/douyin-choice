// Pure decision helpers for the native-page simplifier. No DOM access here.
export const CONTENT_ID = 'douyin-choice-style'

export const RECOMMEND_RE = /推荐|猜你喜欢|为你精选|你可能感兴趣|相关推荐|更多推荐|大家都在看|精彩推荐|热门视频|更多视频|猜你想搜|热搜|热点/
export const ENTRY_RE = /^(首页|推荐|精选|关注|朋友|同城|直播|热点|商城|小游戏|短剧|放映厅|我的音乐|电脑版|下载客户端|手机看|充值|企业服务)$/

export const HIDE_SELECTORS = [
  '.rec-list',
  '#recs',
  '[data-e2e="feed-item"]',
  '[data-e2e="recommend-list"]',
  '[data-e2e="related-video-list"]',
  '[data-e2e="related-video"]',
  '[data-e2e="search-related"]',
  '[data-e2e="video-comment-recommend"]',
  '#relatedVideoCard',
  '.recommend-list',
  '.recommend-video-list',
  '.related-video-list',
  '.video-info-recommend',
  '.search-recommend',
  '.hot-list',
  '.hot-search',
  '.login-guide',
  '.download-guide',
  '.client-download',
  '.QRcode',
  '.douyin-download',
  '.auto-next',
  '.next-video',
  '.video-recommend',
  '#douyin-web-recommend-guide-mask',
  '[data-e2e="recommend-guide-mask"]',
]

export const PLACEHOLDER_SELECTOR = '[data-dyc-placeholder="true"]'

export function routeFrom(pathname = '/', search = '') {
  const path = pathname.replace(/\/+$/, '') || '/'
  const params = new URLSearchParams(search)
  if (params.get('dyc') === 'off') return 'off'
  if (path === '/' || path === '/index' || path === '/jingxuan' || path === '/recommend') return 'home'
  if (path.startsWith('/search/') || path === '/search') return 'search'
  if (/^\/(video|note)\//.test(path) || params.has('modal_id')) return 'video'
  return 'other'
}

export function hiddenByRoute(route) {
  if (route === 'home') return 'home'
  if (route === 'off') return 'off'
  return 'on'
}

export function textOf(element) {
  if (!element) return ''
  const images = element.matches?.('img') ? [element] : [...(element.querySelectorAll?.('img') || [])]
  const alt = images.map((img) => img.getAttribute('alt') || '').join(' ')
  return `${String(element.textContent || '')} ${alt}`.replace(/\s+/g, ' ').trim()
}

export function isRecommendationText(text) {
  return RECOMMEND_RE.test(String(text || ''))
}

export function isBlockedEntry(text) {
  const value = String(text || '').replace(/\s+/g, '')
  return value.length > 0 && value.length <= 8 && ENTRY_RE.test(value)
}

export function matchesFilter(text, filters = []) {
  const haystack = String(text || '').toLowerCase()
  return (filters || []).some((word) => word && haystack.includes(String(word).toLowerCase()))
}

export function isSearchResultLink(element) {
  const href = String(element?.getAttribute?.('href') || '')
  if (!/\/(video|note)\/\d+/.test(href) && !/[?&]modal_id=\d+/.test(href)) return false
  if (element.closest?.(PLACEHOLDER_SELECTOR)) return false
  return true
}

export function cardForLink(element) {
  let node = element
  for (let depth = 0; node && node !== document.body && depth < 8; depth += 1, node = node.parentElement) {
    const text = textOf(node)
    const hasCover = Boolean(node.querySelector?.('img,video'))
    const links = node.querySelectorAll?.('a[href*="/video/"],a[href*="/note/"],a[href*="modal_id="]').length || 0
    if (links === 1 && text.length >= 2 && text.length <= 1600 && (hasCover || depth >= 2)) return node
  }
  return element
}

export function isVisible(element) {
  if (!element || element.hidden || element.getAttribute?.('aria-hidden') === 'true') return false
  const style = element.ownerDocument?.defaultView?.getComputedStyle(element)
  return !style || (style.display !== 'none' && style.visibility !== 'hidden')
}

export function containsVideo(element) {
  return Boolean(element?.querySelector?.('video, [data-e2e="feed-active-video"], [class*="video-container"], [id*="video-player"]'))
}

export function hideElement(element) {
  if (!element?.style || element.dataset.dycHidden === 'true') return
  element.dataset.dycHidden = 'true'
  element.style.setProperty('display', 'none', 'important')
}

export function restoreElement(element) {
  if (!element?.style) return
  element.style.removeProperty('display')
  delete element.dataset.dycHidden
  delete element.dataset.dycFilter
}

export function placeholder(title = '已隐藏推荐', detail = '去搜索你想看的内容') {
  const element = document.createElement('section')
  element.dataset.dycPlaceholder = 'true'
  element.className = 'dyc-placeholder'
  element.innerHTML = `<div class="dyc-placeholder-inner"><span class="dyc-placeholder-mark">◌</span><h2></h2><p></p></div>`
  element.querySelector('h2').textContent = title
  element.querySelector('p').textContent = detail
  return element
}

export function isDescendantOfHidden(element) {
  return Boolean(element?.closest?.('[data-dyc-hidden="true"]'))
}
