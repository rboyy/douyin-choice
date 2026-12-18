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
        <div class="power-sub">${enabled ? '精简抖音原版页面，隐藏推荐和无关模块。' : '打开开关后，刷新抖音页面即可恢复精简。'}</div>
      </div>
      <button class="switch" type="button" role="switch" aria-checked="${enabled}" aria-label="启用择映"></button>
    </section>
    <section class="stats">
      <div class="stat">
        ${icon('shield')}
        <span><span class="stat-num">原版</span><span class="stat-label" style="display:block">保留抖音搜索与播放</span></span>
      </div>
      <div class="stat">
        ${icon('leaf')}
        <span><span class="stat-num">${store.filters.length}</span><span class="stat-label" style="display:block">屏蔽词</span></span>
      </div>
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

app.addEventListener('click', (event) => {
  const toggle = event.target.closest('.switch')
  if (toggle) {
    const settings = normalizeSettings({ ...store.settings, enabled: !store.settings.enabled })
    store = { ...store, settings }
    void saveState({ settings })
    render()
    return
  }
  const act = event.target.closest('[data-act]')?.dataset.act
  if (act === 'open') openDouyin()
  else if (act === 'settings') openSettings()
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
