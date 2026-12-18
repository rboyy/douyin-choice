import { loadState, normalizeSettings, onStoreChange, saveState } from '../shared/storage.js'
import { brand, icon } from '../shared/ui.js'

const app = document.getElementById('app')
let store = null

function render() {
  const enabled = store.settings.enabled
  app.innerHTML = `<main class="pop">
    <header class="pop-head">
      ${brand()}
      <span class="slogan">少一点算法<br>多一点选择</span>
    </header>
    <section class="card power">
      <div class="power-text">
        <div class="power-title"><span class="dot${enabled ? '' : ' off'}"></span>${enabled ? '正在挡住推荐流' : '已暂停，显示原版页面'}</div>
        <div class="power-sub">${enabled ? '在抖音网页上用择映首页替代推荐信息流。' : '打开开关后，刷新抖音页面即可恢复择映。'}</div>
      </div>
      <button class="switch" type="button" role="switch" aria-checked="${enabled}" aria-label="启用择映"></button>
    </section>
    <section class="stats">
      <button class="stat" type="button" data-go="watchlater" title="在择映中查看稍后看">
        ${icon('bookmark')}
        <span><span class="stat-num">${store.watchLater.length}</span><span class="stat-label" style="display:block">稍后看</span></span>
      </button>
      <button class="stat" type="button" data-go="history" title="在择映中查看历史">
        ${icon('clock')}
        <span><span class="stat-num">${store.history.length}</span><span class="stat-label" style="display:block">观看历史</span></span>
      </button>
    </section>
    <section class="actions">
      <button class="btn primary" type="button" data-act="open">${icon('play')}打开择映</button>
      <button class="btn icon" type="button" data-act="settings" aria-label="设置" title="设置">${icon('sliders')}</button>
    </section>
    <footer class="foot">${icon('shield')}数据只保存在本机 · 无遥测 <button class="foot-link" type="button" data-act="diagnostics">诊断</button></footer>
  </main>`
}

function openDouyin() {
  const url = 'https://www.douyin.com/'
  if (globalThis.chrome?.tabs?.create) chrome.tabs.create({ url }).then(() => window.close())
  else window.open(url, '_blank')
}

function openSettings() {
  if (globalThis.chrome?.runtime?.openOptionsPage) {
    chrome.runtime.openOptionsPage()
    window.close()
  } else {
    window.open(globalThis.chrome.runtime.getURL('src/choice/index.html#settings'), '_blank')
  }
}

function openDiagnostics() {
  const url = globalThis.chrome?.runtime?.getURL
    ? globalThis.chrome.runtime.getURL('src/choice/index.html#diagnostics')
    : '../choice/index.html#diagnostics'
  if (globalThis.chrome?.tabs?.create) chrome.tabs.create({ url }).then(() => window.close())
  else window.open(url, '_blank')
}

app.addEventListener('click', (event) => {
  const toggle = event.target.closest('.switch')
  if (toggle) {
    const settings = normalizeSettings({ ...store.settings, enabled: !store.settings.enabled })
    store = { ...store, settings }
    void saveState({ settings })
    render()
    return
  }
  const go = event.target.closest('[data-go]')
  if (go) {
    openDouyin(go.dataset.go)
    return
  }
  const act = event.target.closest('[data-act]')?.dataset.act
  if (act === 'open') openDouyin()
  else if (act === 'settings') openSettings()
  else if (act === 'diagnostics') openDiagnostics()
})

onStoreChange(() => {
  void loadState().then((next) => {
    store = next
    render()
  })
})

loadState().then((next) => {
  store = next
  render()
})

// Outside the extension (e.g. static preview) keep a usable snapshot.
if (!globalThis.chrome?.storage?.local) {
  setTimeout(() => {
    if (!store) {
      store = { settings: normalizeSettings({}), watchLater: [], history: [], filters: [] }
      render()
    }
  }, 50)
}
