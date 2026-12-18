import {
  cleanFilters,
  loadState,
  normalizeSettings,
  onStoreChange,
  saveState,
} from '../shared/storage.js'
import { brand, escapeHtml, icon, toast } from '../shared/ui.js'

const REPO = 'https://github.com/rboyy/douyin-choice'
const app = document.getElementById('app')
let store = null
let diagnostics = []
let confirmKey = ''
let confirmTimer = null

const THEMES = [
  ['auto', '跟随系统'],
  ['light', '浅色'],
  ['dark', '深色'],
]

function applyTheme() {
  const theme = store?.settings.theme || 'auto'
  if (theme === 'auto') document.documentElement.removeAttribute('data-theme')
  else document.documentElement.dataset.theme = theme
}

function switchHtml(key, checked, label) {
  return `<button class="switch" type="button" role="switch" aria-checked="${checked}" aria-label="${label}" data-toggle="${key}"></button>`
}

function chipHtml(word) {
  return `<span class="chip">${escapeHtml(word)}<button type="button" data-remove-filter="${escapeHtml(word)}" aria-label="移除屏蔽词：${escapeHtml(word)}">${icon('close')}</button></span>`
}

function render() {
  if (!store) return
  applyTheme()
  const { settings, watchLater, history, filters } = store
  const hash = location.hash.replace('#', '')
  document.body.dataset.hash = hash
  const focusedFilter = document.activeElement?.id === 'filter-input' ? document.getElementById('filter-input')?.value || '' : ''
  if (hash === 'diagnostics') {
    renderDiagnostics()
    return
  }
  app.innerHTML = `<div class="page">
    <header class="top">
      <span class="brand">${brand()}</span>
      <span class="top-version">v0.1.0</span>
    </header>

    <section class="hero">
      <span class="eyebrow">${icon('leaf')}少一点算法，多一点选择</span>
      <h1>把选择留给自己。</h1>
      <p>择映帮你挡住抖音的无尽推荐，只留下你主动搜索、主动点开的视频。点开全屏播放，再点一下关闭，看完就结束。</p>
      <div class="hero-actions">
        <button class="btn primary" type="button" data-act="open-douyin">${icon('play')}打开抖音 · 开始选择</button>
        <a class="btn" href="${REPO}" target="_blank" rel="noopener">${icon('external')}GitHub 仓库</a>
      </div>
    </section>

    <section class="section" id="settings">
      <div class="section-title"><h2>常规</h2><span>所有设置即时生效，只保存在本机</span></div>
      <div class="card">
        <div class="row">
          <div class="row-text">
            <div class="row-title">启用择映</div>
            <div class="row-sub">打开抖音网页时，用择映的选择页替代推荐信息流。关闭后恢复原版页面。</div>
          </div>
          ${switchHtml('enabled', settings.enabled, '启用择映')}
        </div>
        <div class="row">
          <div class="row-text">
            <div class="row-title">外观</div>
            <div class="row-sub">决定择映首页和播放层的明暗风格。</div>
          </div>
          <div class="segmented" role="group" aria-label="外观">
            ${THEMES.map(([value, label]) => `<button type="button" data-theme="${value}" aria-pressed="${settings.theme === value}">${label}</button>`).join('')}
          </div>
        </div>
        <div class="row">
          <div class="row-text">
            <div class="row-title">流畅动画</div>
            <div class="row-sub">卡片展开成全屏、关闭时收回的过渡动画。关闭后立即切换，节省性能。</div>
          </div>
          ${switchHtml('motion', settings.motion, '流畅动画')}
        </div>
        <div class="row">
          <div class="row-text">
            <div class="row-title">记录观看历史</div>
            <div class="row-sub">在播放页停留片刻后记入历史。历史只保存在本机，可随时关闭或清空。</div>
          </div>
          ${switchHtml('historyEnabled', settings.historyEnabled, '记录观看历史')}
        </div>
      </div>
    </section>

    <section class="section">
      <div class="section-title"><h2>内容过滤</h2><span>标题或作者包含这些词的视频不会出现在搜索结果里</span></div>
      <div class="card">
        <div class="filters">
          <form class="filter-form" data-filter-form>
            <input id="filter-input" name="word" type="text" maxlength="40" placeholder="例如：直播切片、某个作者名…" autocomplete="off" aria-label="添加屏蔽词" value="${escapeHtml(focusedFilter)}">
            <button class="btn small primary" type="submit">${icon('plus')}添加</button>
          </form>
          ${filters.length ? `<div class="chips">${filters.map(chipHtml).join('')}</div>` : '<p class="hint">还没有屏蔽词。添加后，择映只会在搜索结果中隐藏命中标题或作者的卡片；不会修改抖音本身的数据。</p>'}
        </div>
      </div>
    </section>

    <section class="section">
      <div class="section-title"><h2>本地数据</h2><span>只存在这台电脑的浏览器里，不会上传</span></div>
      <div class="card">
        <div class="data-row">
          <div>
            <div class="data-num">${watchLater.length}</div>
            <div class="data-label">稍后看</div>
          </div>
          <div class="data-actions">
            ${watchLater.length ? `<button class="btn small danger" type="button" data-clear="watchLater">${confirmKey === 'watchLater' ? '再点一次清空' : '清空稍后看'}</button>` : ''}
          </div>
        </div>
        <div class="data-row">
          <div>
            <div class="data-num">${history.length}</div>
            <div class="data-label">观看历史</div>
          </div>
          <div class="data-actions">
            ${history.length ? `<button class="btn small danger" type="button" data-clear="history">${confirmKey === 'history' ? '再点一次清空' : '清空历史'}</button>` : ''}
          </div>
        </div>
      </div>
    </section>

    <section class="section">
      <div class="section-title"><h2>关于</h2></div>
      <div class="card about">
        <p><strong>择映不是抖音官方产品</strong>，与抖音、字节跳动没有任何关联。它是一个浏览器扩展：在抖音网页已经展示给你的画面上做整理，不使用抖音接口、不抓取数据、不绕过登录或风控。</p>
        <p>择映不下载、不缓存、不托管、不去水印任何视频；播放复用抖音官方视频页面。扩展不读取 Cookie 或登录凭据，没有遥测，也不加载远端代码。所有数据仅保存在浏览器本机存储中。</p>
        <p>代码以 MIT 协议开源，欢迎审查、反馈与改进。</p>
        <div class="about-links">
          <a href="${REPO}" target="_blank" rel="noopener">GitHub</a>
          <a href="${REPO}/blob/main/PRIVACY.md" target="_blank" rel="noopener">隐私说明</a>
          <a href="${REPO}/blob/main/LEGAL.md" target="_blank" rel="noopener">合规与免责声明</a>
          <a href="${REPO}/issues" target="_blank" rel="noopener">问题反馈</a>
        </div>
      </div>
    </section>

    <footer class="page-foot">
      <span>择映 · Douyin Choice · MIT License</span>
      <span>本地运行 · 无遥测 · 所有数据仅存本机</span>
    </footer>
  </div>`
  if (focusedFilter) {
    const input = document.getElementById('filter-input')
    if (input) {
      input.focus()
      input.setSelectionRange(input.value.length, input.value.length)
    }
  }
}

function updateStore(partial) {
  store = { ...store, ...partial }
  render()
}

function diagnosticsText() {
  return JSON.stringify(diagnostics, null, 2)
}

function renderDiagnostics() {
  applyTheme()
  document.body.dataset.hash = 'diagnostics'
  app.innerHTML = `<div class="page">
    <header class="top">
      <a class="brand" href="./index.html">${brand()}</a>
      <span class="top-version">v0.1.0</span>
    </header>
    <section class="section" id="diagnostics">
      <div class="section-title"><h2>页面诊断</h2><span>只在搜索提取失败时记录，保存在本机</span></div>
      <div class="card">
        <p class="hint">下面是抖音搜索页暴露给扩展的 DOM 摘要（链接、class、图片、文字片段），不含 Cookie 或登录凭据。用于定位为什么择映没有显示视频。</p>
        <div class="diag-actions">
          <button class="btn primary" type="button" data-diag="copy">复制诊断</button>
          <button class="btn" type="button" data-diag="download">下载 JSON</button>
          <button class="btn small danger" type="button" data-diag="clear">清空</button>
          <a class="btn small" href="./index.html#settings">返回设置</a>
        </div>
        <pre class="diag-pre">${escapeHtml(diagnosticsText())}</pre>
      </div>
    </section>
  </div>`
}

async function loadDiagnostics() {
  if (!globalThis.chrome?.storage?.local) {
    diagnostics = []
    return
  }
  try {
    const raw = await chrome.storage.local.get('dycDiagnostics')
    diagnostics = Array.isArray(raw.dycDiagnostics) ? raw.dycDiagnostics : []
  } catch {
    diagnostics = []
  }
}

function copyDiagnostics() {
  const text = diagnosticsText()
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(
      () => toast('已复制诊断，可直接粘贴给助手', app),
      () => fallbackCopy(text),
    )
    return
  }
  fallbackCopy(text)
}

function fallbackCopy(text) {
  const pre = app.querySelector('.diag-pre')
  if (!pre) return
  const range = document.createRange()
  range.selectNodeContents(pre)
  const sel = window.getSelection()
  sel.removeAllRanges()
  sel.addRange(range)
  toast('已选中诊断内容，按 Cmd+C 复制', app)
}

function downloadDiagnostics() {
  const blob = new Blob([diagnosticsText()], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `douyin-choice-diagnostics-${new Date().toISOString().slice(0, 10)}.json`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function clearDiagnostics() {
  diagnostics = []
  if (globalThis.chrome?.storage?.local) void chrome.storage.local.remove('dycDiagnostics')
  renderDiagnostics()
}

app.addEventListener('click', (event) => {
  const diag = event.target.closest('[data-diag]')?.dataset.diag
  if (!diag) return
  if (diag === 'copy') copyDiagnostics()
  else if (diag === 'download') downloadDiagnostics()
  else if (diag === 'clear') clearDiagnostics()
})

function setSettings(patch) {
  const settings = normalizeSettings({ ...store.settings, ...patch })
  updateStore({ settings })
  void saveState({ settings })
}

function openDouyin() {
  const url = 'https://www.douyin.com/'
  if (globalThis.chrome?.tabs?.create) chrome.tabs.create({ url })
  else window.open(url, '_blank', 'noopener')
}

function armConfirm(key) {
  if (confirmKey !== key) {
    confirmKey = key
    clearTimeout(confirmTimer)
    confirmTimer = setTimeout(() => {
      confirmKey = ''
      render()
    }, 3200)
    render()
    return false
  }
  confirmKey = ''
  clearTimeout(confirmTimer)
  return true
}

app.addEventListener('click', (event) => {
  const toggle = event.target.closest('[data-toggle]')
  if (toggle) {
    const key = toggle.dataset.toggle
    const current = store.settings[key]
    setSettings({ [key]: !current })
    return
  }
  const themeBtn = event.target.closest('button[data-theme]')
  if (themeBtn) {
    setSettings({ theme: themeBtn.dataset.theme })
    return
  }
  const removeBtn = event.target.closest('[data-remove-filter]')
  if (removeBtn) {
    const word = removeBtn.dataset.removeFilter
    const filters = cleanFilters(store.filters.filter((entry) => entry !== word))
    updateStore({ filters })
    void saveState({ filters })
    toast('已移除屏蔽词', app)
    return
  }
  const clearBtn = event.target.closest('[data-clear]')
  if (clearBtn) {
    const key = clearBtn.dataset.clear
    const labels = { watchLater: '稍后看', history: '观看历史' }
    if (!armConfirm(key)) return
    updateStore({ [key]: [] })
    void saveState({ [key]: [] })
    toast(`已清空${labels[key]}`, app)
    return
  }
  if (event.target.closest('[data-act="open-douyin"]')) openDouyin()
})

app.addEventListener('submit', (event) => {
  const form = event.target.closest('[data-filter-form]')
  if (!form) return
  event.preventDefault()
  const input = form.querySelector('input[name="word"]')
  const word = input?.value.trim()
  if (!word) {
    input?.focus()
    return
  }
  const filters = cleanFilters([...store.filters, word])
  if (filters.length === store.filters.length) {
    toast('这个屏蔽词已经在列表里了', app)
    return
  }
  updateStore({ filters })
  void saveState({ filters })
  toast('已添加屏蔽词', app)
  const next = document.getElementById('filter-input')
  if (next) next.focus()
})

onStoreChange(() => {
  void loadState().then((next) => {
    store = next
    render()
  })
})

loadState().then(async (next) => {
  store = next
  if (location.hash.replace('#', '') === 'diagnostics') await loadDiagnostics()
  render()
})
