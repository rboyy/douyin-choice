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

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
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
