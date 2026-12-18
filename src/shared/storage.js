export const DEFAULT_SETTINGS = Object.freeze({
  enabled: true,
  theme: 'auto',
  motion: true,
  historyEnabled: true,
})

export const STORE_KEYS = ['settings', 'watchLater', 'history', 'filters']

const LIMITS = { watchLater: 200, history: 200, filters: 60 }
const memory = { settings: { ...DEFAULT_SETTINGS }, watchLater: [], history: [], filters: [] }

const hasStorage = () => Boolean(globalThis.chrome?.storage?.local)
const clone = (value) => JSON.parse(JSON.stringify(value))

export function normalizeSettings(value = {}) {
  return {
    enabled: value.enabled !== false,
    theme: ['auto', 'light', 'dark'].includes(value.theme) ? value.theme : 'auto',
    motion: value.motion !== false,
    historyEnabled: value.historyEnabled !== false,
  }
}

export function canonicalUrl(url) {
  if (typeof url !== 'string' || !url) return ''
  try {
    const parsed = new URL(url, 'https://www.douyin.com')
    const match = parsed.pathname.match(/\/(video|note)\/(\d+)/)
    if (match) return `https://www.douyin.com/${match[1]}/${match[2]}`
    const modal = parsed.searchParams.get('modal_id')
    if (/^\d+$/.test(modal || '')) return `https://www.douyin.com/video/${modal}`
    return parsed.href
  } catch {
    return ''
  }
}

export function videoIdFromUrl(url) {
  return canonicalUrl(url).match(/\/(?:video|note)\/(\d+)/)?.[1] || ''
}

export function normalizeVideo(item = {}) {
  const url = canonicalUrl(item.url)
  const id = videoIdFromUrl(url)
  if (!id) return null
  const rawCover = typeof item.cover === 'string' ? item.cover.trim() : ''
  const resolvedCover = rawCover.startsWith('//') ? `https:${rawCover}` : rawCover
  const cover = /^(https?:\/\/|data:image\/)/.test(resolvedCover) ? resolvedCover : ''
  return {
    id,
    url,
    title: String(item.title || '').trim().replace(/\s+/g, ' ').slice(0, 200),
    author: String(item.author || '').trim().replace(/^@/, '').slice(0, 80),
    cover,
  }
}

export function upsertVideo(list = [], item, { limit = 100, stamp = 'savedAt' } = {}) {
  const video = normalizeVideo(item)
  if (!video) return list
  const existing = list.find((entry) => entry.id === video.id) || {}
  const merged = { ...existing }
  for (const [key, value] of Object.entries(video)) {
    if (value !== '' || !(key in merged)) merged[key] = value
  }
  merged.id = video.id
  merged.url = video.url
  merged[stamp] = Date.now()
  return [merged, ...list.filter((entry) => entry.id !== video.id)].slice(0, limit)
}

export function removeVideo(list = [], id) {
  return list.filter((entry) => entry.id !== id)
}

export function cleanFilters(value = []) {
  if (!Array.isArray(value)) return []
  const seen = new Set()
  const result = []
  for (const raw of value) {
    const text = String(raw).trim().replace(/\s+/g, ' ').slice(0, 40)
    const key = text.toLowerCase()
    if (!text || seen.has(key)) continue
    seen.add(key)
    result.push(text)
    if (result.length >= LIMITS.filters) break
  }
  return result
}

export function isAllowed(video, filters = []) {
  if (!filters.length) return true
  const haystack = `${video?.title || ''} ${video?.author || ''}`.toLowerCase()
  return !filters.some((filter) => haystack.includes(String(filter).toLowerCase()))
}

export function filterVideos(videos = [], filters = []) {
  return filters.length ? videos.filter((video) => isAllowed(video, filters)) : videos
}

export function normalizeState(raw = {}) {
  const normalizeList = (value, limit) =>
    (Array.isArray(value) ? value : [])
      .map(normalizeVideo)
      .filter(Boolean)
      .slice(0, limit)
  return {
    settings: normalizeSettings(raw.settings),
    watchLater: normalizeList(raw.watchLater, LIMITS.watchLater),
    history: normalizeList(raw.history, LIMITS.history),
    filters: cleanFilters(raw.filters),
  }
}

export async function loadState() {
  if (!hasStorage()) return clone(memory)
  const raw = await chrome.storage.local.get(STORE_KEYS)
  return normalizeState(raw)
}

export async function saveState(partial = {}) {
  const next = {}
  if ('settings' in partial) next.settings = normalizeSettings(partial.settings)
  if ('watchLater' in partial) next.watchLater = normalizeState({ watchLater: partial.watchLater }).watchLater
  if ('history' in partial) next.history = normalizeState({ history: partial.history }).history
  if ('filters' in partial) next.filters = cleanFilters(partial.filters)
  if (!Object.keys(next).length) return {}
  if (!hasStorage()) {
    Object.assign(memory, clone(next))
    return next
  }
  await chrome.storage.local.set(next)
  return next
}

export async function resetStore() {
  memory.settings = { ...DEFAULT_SETTINGS }
  memory.watchLater = []
  memory.history = []
  memory.filters = []
  if (hasStorage()) await chrome.storage.local.clear()
}

export function onStoreChange(callback) {
  if (!globalThis.chrome?.storage?.onChanged) return () => {}
  const listener = (changes, area) => {
    if (area === 'local') callback(changes)
  }
  chrome.storage.onChanged.addListener(listener)
  return () => chrome.storage.onChanged.removeListener(listener)
}

export async function saveDiagnostics(entry = {}) {
  if (!hasStorage()) return
  try {
    const raw = await chrome.storage.local.get('dycDiagnostics')
    const list = Array.isArray(raw.dycDiagnostics) ? raw.dycDiagnostics : []
    list.push(entry)
    await chrome.storage.local.set({ dycDiagnostics: list.slice(-20) })
  } catch {
    /* ignore */
  }
}
