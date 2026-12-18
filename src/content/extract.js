import { canonicalUrl, normalizeVideo, videoIdFromUrl } from '../shared/storage.js'

const LINK_SELECTOR = 'a[href*="/video/"], a[href*="/note/"], a[href*="modal_id="]'
const METRIC = /^[\d.,万wW亿kK+]+$|^(点赞|评论|收藏|分享|播放|关注|次播放|粉丝|获赞)$/

function absoluteUrl(raw = '') {
  const value = String(raw || '').trim()
  if (!value) return ''
  try {
    return new URL(value, location.href).href
  } catch {
    return ''
  }
}

function imgSource(img) {
  const candidates = [
    img.currentSrc,
    img.src,
    img.getAttribute('data-src'),
    img.getAttribute('data-original'),
    img.getAttribute('data-lazy-src'),
    img.getAttribute('data-url'),
  ]
  for (const raw of candidates) {
    const url = absoluteUrl(raw)
    if (url && !/^data:image\/(?:gif|svg)/i.test(url)) return url
  }
  const srcset = img.getAttribute('srcset') || ''
  const first = srcset.split(',')[0]?.trim().split(/\s+/)[0]
  if (first) {
    const url = absoluteUrl(first)
    if (url && !/^data:image\/(?:gif|svg)/i.test(url)) return url
  }
  for (const raw of candidates) {
    const url = absoluteUrl(raw)
    if (url) return url
  }
  return ''
}

function imageScore(img) {
  const rect = img.getBoundingClientRect?.()
  const area = rect ? rect.width * rect.height : 0
  const src = imgSource(img)
  const real = /^https?:/i.test(src) ? 100000 : 0
  const hint = (img.naturalWidth || 0) * (img.naturalHeight || 0) ? 10000 : 0
  return area + real + hint + (img.alt ? 100 : 0)
}

function backgroundSource(el) {
  const raw = el.getAttribute('style') || ''
  const match = raw.match(/background(?:-image)?\s*:[^;]*url\(\s*['"]?([^'")]+)['"]?\s*\)/i)
  return match ? absoluteUrl(match[1]) : ''
}

function pickCover(scope) {
  const images = [...(scope?.querySelectorAll?.('img') || [])]
  if (images.length) {
    const best = images.sort((a, b) => imageScore(b) - imageScore(a))[0]
    const src = imgSource(best)
    if (/^https?:/i.test(src) || src) return { src, alt: best.alt || '' }
  }
  const nodes = [...(scope?.querySelectorAll?.('[style*="background"]') || [])].slice(0, 60)
  for (const node of nodes) {
    const src = backgroundSource(node)
    if (src) return { src, alt: '' }
  }
  return null
}

function cardScope(anchor) {
  let el = anchor
  for (let depth = 0; el && el !== document.body && depth < 10; depth += 1, el = el.parentElement) {
    const links = el.querySelectorAll(LINK_SELECTOR)
    const ids = new Set([...links].map((link) => videoIdFromUrl(link.href)))
    if (ids.size > 1) break
    const hasMedia = el.querySelector('img') || el.querySelector('[style*="background"]')
    const text = (el.textContent || '').trim()
    if (ids.size === 1 && hasMedia && text.length < 900) return el
  }
  return anchor
}

function cleanLine(line = '') {
  return line.replace(/\s+/g, ' ').trim()
}

function textLines(scope) {
  const rendered = (scope.innerText || '').trim()
  const raw = rendered || scope.textContent || ''
  return raw.split('\n').map(cleanLine)
}

function pickTitle(scope, anchor, cover) {
  const alt = cleanLine(cover?.alt)
  if (alt.length >= 2 && !/^(图片|image|抖音)$/i.test(alt)) return alt

  const titleNode = scope.querySelector('[data-e2e*="title" i], [class*="title" i]')
  const nodeText = cleanLine(titleNode?.textContent)
  if (nodeText.length >= 2) return nodeText

  const attrTitle = cleanLine(scope.getAttribute('title') || anchor.getAttribute('title') || anchor.getAttribute('aria-label'))
  if (attrTitle.length >= 2) return attrTitle

  const lines = textLines(scope).filter(
    (line) => line.length >= 2 && !line.startsWith('@') && !METRIC.test(line) && !/^javascript:/i.test(line),
  )
  return lines[0] || ''
}

function pickAuthor(scope) {
  const node = scope.querySelector(
    '[data-e2e*="author" i], [data-e2e*="nickname" i], [class*="author" i], [class*="nickname" i]',
  )
  const fromNode = cleanLine(node?.textContent).replace(/^@/, '')
  if (fromNode && fromNode.length <= 80) return fromNode
  const lines = textLines(scope).filter((line) => line.startsWith('@') && line.length > 1 && line.length < 80)
  return lines[0] ? lines[0].slice(1).trim() : ''
}

function collectFromAnchors(root, found) {
  const anchors = [...root.querySelectorAll(LINK_SELECTOR)]
  for (const anchor of anchors) {
    const url = canonicalUrl(anchor.href)
    const id = videoIdFromUrl(url)
    if (!id) continue

    const scope = cardScope(anchor)
    const cover = pickCover(scope) || pickCover(anchor)
    const coverSrc = cover?.src || ''
    if (!coverSrc && found.has(id)) continue

    const title = pickTitle(scope, anchor, cover)
    if (!coverSrc && !title && scope === anchor) continue

    const candidate = normalizeVideo({
      url,
      title,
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
  return anchors.length
}

// Fallback for pages whose result cards expose the video id in data attributes
// instead of an <a href="/video/..."> link.
function collectFromDataNodes(root, found) {
  if (found.size) return
  const nodes = root.querySelectorAll('[data-e2e*="card" i], [data-e2e*="item" i], [data-aweme-id], [data-video-id]')
  for (const node of nodes) {
    let id = node.getAttribute('data-aweme-id') || node.getAttribute('data-video-id') || ''
    if (!/^\d{8,}$/.test(id)) {
      let html = ''
      for (const attr of node.attributes || []) html += ` ${attr.value}`
      const match = html.match(/(?:video\/|modal_id=|aweme_id["':=\s]+)(\d{8,})/)
      id = match ? match[1] : ''
    }
    if (!/^\d{8,}$/.test(id) || found.has(id)) continue
    const cover = pickCover(node)
    const title = pickTitle(node, node, cover)
    const candidate = normalizeVideo({
      url: `https://www.douyin.com/video/${id}`,
      title,
      author: pickAuthor(node),
      cover: cover?.src || '',
    })
    if (candidate) found.set(id, candidate)
  }
}

export function extractCards(root = document) {
  const found = new Map()
  collectFromAnchors(root, found)
  collectFromDataNodes(root, found)
  return [...found.values()]
}

export function extractDebug(root = document) {
  return {
    anchors: root.querySelectorAll(LINK_SELECTOR).length,
    anchorsWithImg: root.querySelectorAll(`${LINK_SELECTOR} img`).length,
    videos: root.querySelectorAll('video').length,
  }
}

export function hasCardAnchors(root = document) {
  return Boolean(root.querySelector(`${LINK_SELECTOR} img`))
}
