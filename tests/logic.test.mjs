import test from 'node:test'
import assert from 'node:assert/strict'
import {
  canonicalUrl,
  cleanFilters,
  DEFAULT_SETTINGS,
  filterVideos,
  isAllowed,
  normalizeSettings,
  normalizeState,
  normalizeVideo,
  removeVideo,
  upsertVideo,
  videoIdFromUrl,
} from '../src/shared/storage.js'

test('canonicalUrl normalizes video, note and modal links', () => {
  assert.equal(canonicalUrl('https://www.douyin.com/video/7412345678901234567?foo=1'), 'https://www.douyin.com/video/7412345678901234567')
  assert.equal(canonicalUrl('https://www.douyin.com/note/7412345678901234567'), 'https://www.douyin.com/note/7412345678901234567')
  assert.equal(canonicalUrl('https://www.douyin.com/?modal_id=7412345678901234567&x=1'), 'https://www.douyin.com/video/7412345678901234567')
  assert.equal(canonicalUrl('/video/123'), 'https://www.douyin.com/video/123')
  assert.equal(canonicalUrl(''), '')
  assert.equal(canonicalUrl(null), '')
})

test('videoIdFromUrl extracts only numeric ids', () => {
  assert.equal(videoIdFromUrl('https://www.douyin.com/video/7412345678901234567'), '7412345678901234567')
  assert.equal(videoIdFromUrl('https://www.douyin.com/user/abc'), '')
})

test('normalizeVideo sanitizes fields and rejects junk', () => {
  assert.equal(normalizeVideo({ url: 'https://www.douyin.com/user/abc' }), null)
  assert.equal(normalizeVideo({ title: 'no url' }), null)
  const video = normalizeVideo({
    url: 'https://www.douyin.com/video/42?from=search',
    title: '  多  空格 \n 标题  ',
    author: '@作者名',
    cover: 'javascript:alert(1)',
  })
  assert.deepEqual(video, {
    id: '42',
    url: 'https://www.douyin.com/video/42',
    title: '多 空格 标题',
    author: '作者名',
    cover: '',
  })
  const long = normalizeVideo({ url: '/video/7', title: 'x'.repeat(300), author: 'a'.repeat(100) })
  assert.equal(long.title.length, 200)
  assert.equal(long.author.length, 80)
  assert.equal(normalizeVideo({ url: '/video/7', cover: 'data:image/png;base64,AAA' }).cover, 'data:image/png;base64,AAA')
})

test('upsertVideo merges, moves to front and respects limit', () => {
  let list = []
  list = upsertVideo(list, { id: '1', url: '/video/1', title: 'first', cover: 'https://x/1.jpg' }, { stamp: 'savedAt' })
  list = upsertVideo(list, { id: '2', url: '/video/2', title: 'second' }, { stamp: 'savedAt' })
  assert.deepEqual(list.map((v) => v.id), ['2', '1'])
  list = upsertVideo(list, { id: '1', url: '/video/1', title: 'updated', author: 'a' }, { stamp: 'savedAt' })
  assert.deepEqual(list.map((v) => v.id), ['1', '2'])
  assert.equal(list[0].title, 'updated')
  assert.equal(list[0].cover, 'https://x/1.jpg', 'existing cover kept when new one is empty')
  assert.equal(typeof list[0].savedAt, 'number')

  let limited = []
  for (let i = 0; i < 8; i += 1) limited = upsertVideo(limited, { url: `/video/${i}`, title: `v${i}` }, { limit: 5 })
  assert.equal(limited.length, 5)
  assert.equal(limited[0].id, '7')
  assert.equal(limited.at(-1).id, '3')
})

test('removeVideo removes by id', () => {
  const list = [{ id: '1' }, { id: '2' }]
  assert.deepEqual(removeVideo(list, '1').map((v) => v.id), ['2'])
  assert.equal(removeVideo(list, 'missing').length, 2)
})

test('cleanFilters trims, dedupes case-insensitively and limits', () => {
  assert.deepEqual(cleanFilters(['  切片 ', '切片', 'ABC', 'abc', '', '  ', '直播']), ['切片', 'ABC', '直播'])
  const many = Array.from({ length: 100 }, (_, i) => `word${i}`)
  assert.equal(cleanFilters(many).length, 60)
  assert.equal(cleanFilters(['x'.repeat(100)])[0].length, 40)
  assert.deepEqual(cleanFilters('not array'), [])
})

test('isAllowed and filterVideos match title and author', () => {
  const videos = [
    { id: '1', title: '直播切片合集', author: '甲' },
    { id: '2', title: '登山记录', author: '直播小王' },
    { id: '3', title: '猫猫', author: '乙' },
  ]
  const filters = ['直播', '猫']
  assert.equal(isAllowed(videos[0], filters), false)
  assert.equal(isAllowed(videos[1], filters), false)
  assert.equal(isAllowed(videos[2], filters), false)
  assert.deepEqual(filterVideos(videos, ['直播']).map((v) => v.id), ['3'])
  assert.equal(filterVideos(videos, []).length, 3)
})

test('normalizeSettings and normalizeState apply defaults', () => {
  assert.deepEqual(normalizeSettings({}), DEFAULT_SETTINGS)
  assert.deepEqual(normalizeSettings({ enabled: false, theme: 'dark', motion: false, historyEnabled: false }), {
    enabled: false,
    theme: 'dark',
    motion: false,
    historyEnabled: false,
  })
  assert.equal(normalizeSettings({ theme: 'neon' }).theme, 'auto')
  const state = normalizeState({ watchLater: [{ url: '/video/1', title: 'a' }, { bad: true }], filters: [' 屏蔽 '] })
  assert.equal(state.watchLater.length, 1)
  assert.equal(state.watchLater[0].title, 'a')
  assert.deepEqual(state.filters, ['屏蔽'])
  assert.deepEqual(state.history, [])
})
