// Read the signed-in user's own history and collections from Douyin's official
// web endpoints. Requests are delegated to the page's own fetch through the
// background worker (MAIN world), so Douyin's normal request signing and the
// browser's existing Douyin session are used. Nothing is exported or sent
// anywhere else.
const HISTORY_PATH = '/aweme/v1/web/history/read/'
const COLLECTION_PATH = '/aweme/v1/web/aweme/listcollection/'
const BASE_PARAMS = {
  device_platform: 'webapp',
  aid: '6383',
  channel: 'channel_pc_web',
}

async function requestOfficial(path, params, options = {}) {
  const url = `${location.origin}${path}?${new URLSearchParams(params)}`
  const response = await chrome.runtime.sendMessage({
    type: 'official-fetch',
    path,
    url,
    init: options,
  })
  if (!response?.ok) throw new Error(`HTTP ${response?.status || 0}`)
  return response.data
}

export function normalizeOfficialItem(item) {
  const id = String(item?.aweme_id || '').trim()
  if (!id) return null
  const isNote = (Array.isArray(item.images) && item.images.length > 0) || item.aweme_type === 68
  const cover =
    item.video?.cover?.url_list?.[0] ||
    item.video?.origin_cover?.url_list?.[0] ||
    item.images?.[0]?.url_list?.[0] ||
    ''
  return {
    id,
    url: `/${isNote ? 'note' : 'video'}/${id}`,
    title: String(item.desc || '').replace(/\s+/g, ' ').trim() || '抖音作品',
    author: String(item.author?.nickname || '').trim(),
    cover,
  }
}

function parsePage(json, cursorKey) {
  if (!json || json.status_code !== 0 || !Array.isArray(json.aweme_list)) {
    return { items: [], hasMore: false, cursor: 0, loginRequired: json?.status_code !== 0 }
  }
  return {
    items: json.aweme_list.map(normalizeOfficialItem).filter(Boolean),
    hasMore: Boolean(json.has_more),
    cursor: Number(json[cursorKey] || 0),
    loginRequired: false,
  }
}

export async function fetchOfficialHistory(cursor = 0, count = 12) {
  const json = await requestOfficial(HISTORY_PATH, {
    ...BASE_PARAMS,
    max_cursor: String(cursor),
    count: String(count),
  })
  return parsePage(json, 'max_cursor')
}

export async function fetchOfficialCollection(cursor = 0, count = 12) {
  const json = await requestOfficial(
    COLLECTION_PATH,
    { ...BASE_PARAMS, publish_video_strategy_type: '2' },
    {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: `count=${count}&cursor=${cursor}`,
    },
  )
  return parsePage(json, 'cursor')
}
