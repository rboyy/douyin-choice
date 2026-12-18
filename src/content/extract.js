import { canonicalUrl, normalizeVideo, videoIdFromUrl } from '../shared/storage.js'

const LINK_SELECTOR = 'a[href*="/video/"], a[href*="/note/"]'
const METRIC = /^[\d.,万wW亿kK+]+$|^(点赞|评论|收藏|分享|播放|关注|次播放|粉丝|获赞)$/

function imageScore(img) {
  const rect = img.getBoundingClientRect?.()
  const area = rect ? rect.width * rect.height : 0
  const src = img.currentSrc || img.src || ''
  return area + (/^data:image\/(?:gif|svg)/.test(src) ? -100000 : 0) + (img.alt ? 100 : 0)
}

function pickCover(scope) {
  const images = [...(scope?.querySelectorAll?.('img') || [])]
  if (!images.length) return null
  return images.sort((a, b) => imageScore(b) - imageScore(a))[0]
}

function cardScope(anchor) {
  let el = anchor
  for (let depth = 0; el && el !== document.body && depth < 7; depth += 1, el = el.parentElement) {
    const links = el.querySelectorAll(LINK_SELECTOR)
    const ids = new Set([...links].map((link) => videoIdFromUrl(link.href)))
    if (ids.size > 1) break
    const image = el.querySelector('img')
    const text = (el.textContent || '').trim()
    if (ids.size === 1 && image && text.length < 600) return el
  }
  return anchor
}

function cleanLine(line = '') {
  return line.replace(/\s+/g, ' ').trim()
}

function pickTitle(scope, anchor, cover) {
  const alt = cleanLine(cover?.alt)
  if (alt.length >= 2 && !/^(图片|image|抖音)$/i.test(alt)) return alt

  const titleNode = scope.querySelector('[data-e2e*="title" i], [class*="title" i]')
  const nodeText = cleanLine(titleNode?.textContent)
  if (nodeText.length >= 2) return nodeText

  const attrTitle = cleanLine(scope.getAttribute('title') || anchor.getAttribute('title') || anchor.getAttribute('aria-label'))
  if (attrTitle.length >= 2) return attrTitle

  const lines = (scope.innerText || scope.textContent || '')
    .split('\n')
    .map(cleanLine)
    .filter((line) => line.length >= 2 && !line.startsWith('@') && !METRIC.test(line) && !/^javascript:/i.test(line))
  return lines[0] || ''
}

function pickAuthor(scope) {
  const node = scope.querySelector('[data-e2e*="author" i], [data-e2e*="nickname" i], [class*="author" i], [class*="nickname" i]')
  const fromNode = cleanLine(node?.textContent).replace(/^@/, '')
  if (fromNode && fromNode.length <= 80) return fromNode
  const lines = (scope.innerText || '')
    .split('\n')
    .map(cleanLine)
    .filter((line) => line.startsWith('@') && line.length > 1 && line.length < 80)
  return lines[0] ? lines[0].slice(1).trim() : ''
}

export function extractCards(root = document) {
  const found = new Map()
  const anchors = [...root.querySelectorAll(LINK_SELECTOR)]
  for (const anchor of anchors) {
    const url = canonicalUrl(anchor.href)
    const id = videoIdFromUrl(url)
    if (!id) continue

    const scope = cardScope(anchor)
    const cover = pickCover(scope) || pickCover(anchor)
    const coverSrc = cover?.currentSrc || cover?.src || ''
    if (!coverSrc && found.has(id)) continue

    const candidate = normalizeVideo({
      url,
      title: pickTitle(scope, anchor, cover),
      author: pickAuthor(scope),
      cover: coverSrc,
    })
    if (!candidate) continue

    const existing = found.get(id)
    if (!existing) {
      found.set(id, candidate)
      continue
    }
    for (const key of ['title', 'author', 'cover']) {
      if (!existing[key] && candidate[key]) existing[key] = candidate[key]
    }
  }
  return [...found.values()]
}

export function hasCardAnchors(root = document) {
  return Boolean(root.querySelector(`${LINK_SELECTOR} img`))
}
