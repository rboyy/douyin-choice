// In-memory chrome.* mock injected into fixture pages and extension pages.
// Persists to localStorage so state survives navigations inside one browser context.
export const MOCK_CHROME = `
(() => {
  const KEY = '__dyc_mock_store__';
  const listeners = new Set();
  const read = () => {
    try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; }
  };
  const write = (value) => {
    try { localStorage.setItem(KEY, JSON.stringify(value)); } catch {}
  };
  const notify = (changes) => {
    if (!Object.keys(changes).length) return;
    for (const fn of listeners) {
      try { fn(changes, 'local'); } catch {}
    }
  };
  const local = {
    async get(keys) {
      const all = read();
      if (keys == null) return all;
      if (typeof keys === 'string') return { [keys]: all[keys] };
      if (Array.isArray(keys)) {
        const out = {};
        for (const k of keys) if (k in all) out[k] = all[k];
        return out;
      }
      const out = {};
      for (const k of Object.keys(keys)) out[k] = k in all ? all[k] : keys[k];
      return out;
    },
    async set(items) {
      const all = read();
      const changes = {};
      for (const [k, v] of Object.entries(items || {})) {
        changes[k] = { oldValue: all[k], newValue: v };
        all[k] = v;
      }
      write(all);
      await Promise.resolve();
      notify(changes);
    },
    async remove(keys) {
      const all = read();
      const list = Array.isArray(keys) ? keys : [keys];
      const changes = {};
      for (const k of list) {
        if (k in all) {
          changes[k] = { oldValue: all[k], newValue: undefined };
          delete all[k];
        }
      }
      write(all);
      await Promise.resolve();
      notify(changes);
    },
    async clear() {
      const all = read();
      const changes = {};
      for (const k of Object.keys(all)) changes[k] = { oldValue: all[k], newValue: undefined };
      write({});
      await Promise.resolve();
      notify(changes);
    },
  };
  const runtime = {
    lastError: undefined,
    id: 'mock-extension-id',
    sendMessage(message, callback) {
      window.__mockMessages = window.__mockMessages || [];
      window.__mockMessages.push(message);
      if (message && message.type === 'official-fetch') {
        return fetch(message.url, { ...(message.init || {}), credentials: 'include' })
          .then(async (response) => {
            if (!response.ok) return { ok: false, status: response.status };
            return { ok: true, status: response.status, data: await response.json() };
          })
          .catch(() => ({ ok: false, status: 0 }));
      }
      if (callback) callback();
      return Promise.resolve();
    },
    openOptionsPage() {
      window.__mockOpenedOptions = true;
    },
    getURL(path) {
      return 'chrome-extension://mock/' + path;
    },
  };
  const tabs = {
    create(options) {
      window.__mockTabs = window.__mockTabs || [];
      window.__mockTabs.push(options);
      return Promise.resolve({});
    },
  };
  window.chrome = {
    storage: {
      local,
      onChanged: {
        addListener(fn) { listeners.add(fn); },
        removeListener(fn) { listeners.delete(fn); },
      },
    },
    runtime,
    tabs,
  };
})();
`
