import { DEFAULT_SETTINGS, STORE_KEYS } from '../shared/storage.js'

const defaults = {
  settings: DEFAULT_SETTINGS,
  watchLater: [],
  history: [],
  filters: [],
}

chrome.storage.local.get(STORE_KEYS).then(async (data) => {
  const missing = Object.fromEntries(STORE_KEYS.filter((key) => !(key in data)).map((key) => [key, defaults[key]]))
  if (Object.keys(missing).length) await chrome.storage.local.set(missing)
})

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') {
    chrome.tabs.create({ url: chrome.runtime.getURL('src/choice/index.html#welcome') })
  }
})

const OFFICIAL_ENDPOINTS = {
  '/aweme/v1/web/history/read/': 'max_cursor',
  '/aweme/v1/web/aweme/listcollection/': 'cursor',
}

// Runs in the page's MAIN world so Douyin's own fetch wrapper (request signing)
// and cookies apply, exactly as when the official site loads these panels.
async function officialFetchInPage(url, init, cursorKey) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8000)
  try {
    const response = await fetch(url, {
      ...init,
      credentials: 'include',
      signal: controller.signal,
    })
    const body = await response.text()
    if (!response.ok) return { ok: false, status: response.status }
    let json
    try {
      json = JSON.parse(body)
    } catch {
      return { ok: true, status: response.status, data: null }
    }
    if (!json || typeof json !== 'object') {
      return { ok: true, status: response.status, data: null }
    }
    const list = Array.isArray(json.aweme_list)
      ? json.aweme_list.map((item) => ({
          aweme_id: item.aweme_id,
          desc: item.desc,
          aweme_type: item.aweme_type,
          author: { nickname: item.author?.nickname },
          video: {
            cover: { url_list: item.video?.cover?.url_list?.slice(0, 1) },
            origin_cover: { url_list: item.video?.origin_cover?.url_list?.slice(0, 1) },
          },
          images: Array.isArray(item.images)
            ? [{ url_list: item.images[0]?.url_list?.slice(0, 1) }]
            : undefined,
        }))
      : undefined
    const data = {
      status_code: json.status_code,
      has_more: json.has_more,
      aweme_list: list,
      [cursorKey]: json[cursorKey],
    }
    return { ok: true, status: response.status, data }
  } catch (error) {
    return { ok: false, status: 0, error: String(error) }
  } finally {
    clearTimeout(timer)
  }
}

async function handleOfficialFetch(message, sender) {
  const cursorKey = OFFICIAL_ENDPOINTS[message.path]
  if (!cursorKey) return { ok: false, status: 0 }
  if (!message.url?.startsWith(`https://www.douyin.com${message.path}?`)) return { ok: false, status: 0 }
  if (!sender.tab?.id || !String(sender.tab.url || '').startsWith('https://www.douyin.com/')) {
    return { ok: false, status: 0 }
  }
  const [result] = await chrome.scripting.executeScript({
    target: { tabId: sender.tab.id },
    world: 'MAIN',
    func: officialFetchInPage,
    args: [message.url, message.init || {}, cursorKey],
  })
  return result?.result || { ok: false, status: 0 }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === 'official-fetch') {
    handleOfficialFetch(message, _sender)
      .then(sendResponse)
      .catch((error) => sendResponse({ ok: false, status: 0, error: String(error) }))
    return true
  }
  if (message.type === 'open-choice') {
    chrome.tabs.create({ url: message.url || 'https://www.douyin.com/' }).then(() => sendResponse({ ok: true }))
    return true
  }
  if (message.type === 'open-settings') {
    chrome.tabs.create({ url: chrome.runtime.getURL('src/choice/index.html#settings') }).then(() => sendResponse({ ok: true }))
    return true
  }
  if (message.type === 'open-diagnostics') {
    chrome.tabs.create({ url: chrome.runtime.getURL('src/choice/index.html#diagnostics') }).then(() => sendResponse({ ok: true }))
    return true
  }
})
