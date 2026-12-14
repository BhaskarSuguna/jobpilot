import { complete } from './lib/llm.js';
import { fetchJobDescription } from './lib/jd.js';

// Your own data in data/personal/ (ignored by git) wins; otherwise the examples load.
const DEFAULT_FILES = {
  profile: ['data/personal/profile.json', 'data/profile.example.json'],
  stories: ['data/personal/stories.md', 'data/stories.example.md'],
  cvTextBackend: ['data/personal/cv_backend.txt', 'data/cv_backend.example.txt'],
  cvTextFullstack: ['data/personal/cv_fullstack.txt', 'data/cv_fullstack.example.txt']
};

async function readFirst(paths, asJson) {
  for (const p of paths) {
    try {
      const res = await fetch(chrome.runtime.getURL(p));
      if (res.ok) return asJson ? await res.json() : await res.text();
    } catch (e) { /* file not there: try the next one */ }
  }
  return asJson ? {} : '';
}

async function loadDefaults(force) {
  const have = await chrome.storage.local.get(Object.keys(DEFAULT_FILES).concat(['settings', 'log', 'cvFiles']));
  const out = {};
  for (const [key, paths] of Object.entries(DEFAULT_FILES)) {
    if (!force && have[key]) continue;
    out[key] = await readFirst(paths, key === 'profile');
  }
  if (!have.settings) out.settings = { provider: 'demo', apiKey: '', model: '', baseUrl: '' };
  if (!have.log) out.log = [];
  if (!have.cvFiles) out.cvFiles = {};
  if (Object.keys(out).length) await chrome.storage.local.set(out);
}

chrome.runtime.onInstalled.addListener(async () => {
  await loadDefaults(false);
  try { await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }); } catch (e) { /* older Chrome */ }
});
chrome.runtime.onStartup.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      if (msg.type === 'llm') {
        const { settings } = await chrome.storage.local.get('settings');
        const text = await complete(settings || {}, msg.system, msg.user, msg.opts || {});
        sendResponse({ ok: true, text });
      } else if (msg.type === 'jd') {
        const jd = await fetchJobDescription(msg.url).catch(() => null);
        sendResponse({ ok: true, jd });
      } else if (msg.type === 'resetDefaults') {
        await loadDefaults(true);
        sendResponse({ ok: true });
      } else {
        sendResponse({ ok: false, error: 'Unknown message' });
      }
    } catch (e) {
      sendResponse({ ok: false, error: e.message || String(e) });
    }
  })();
  return true;
});
