import { PROVIDERS } from '../lib/llm.js';

const $ = (id) => document.getElementById(id);
function msg(id, text, ok) {
  const el = $(id);
  el.textContent = text;
  el.className = 'msg ' + (ok ? 'ok' : 'bad');
  if (ok) setTimeout(() => { if (el.textContent === text) el.textContent = ''; }, 4000);
}

const NOTES = {
  gemini: 'Get a free key at aistudio.google.com. Note: on the free tier, Google may use your prompts (your CV and stories) to improve its products.',
  groq: 'Get a free key at console.groq.com/keys. Runs open models such as Llama.',
  openrouter: 'Get a key at openrouter.ai. Models ending in ":free" cost nothing but have tight limits.',
  custom: 'Any API that speaks the OpenAI chat-completions format. Set the base URL (ending in /v1).',
  ollama: 'Runs on your own computer; nothing leaves it. Install Ollama, run "ollama pull llama3.1", and start it with OLLAMA_ORIGINS=chrome-extension://* so the extension may call it.',
  demo: 'No AI. Answers are placeholders, so you can try the panel before adding a key.'
};

async function load() {
  const s = await chrome.storage.local.get(['settings', 'profile', 'stories', 'cvTextBackend', 'cvTextFullstack', 'cvFiles', 'log']);
  const settings = s.settings || { provider: 'demo' };
  const sel = $('provider');
  sel.innerHTML = Object.entries(PROVIDERS).map(([k, p]) => `<option value="${k}">${p.label}</option>`).join('');
  sel.value = settings.provider || 'demo';
  $('model').value = settings.model || '';
  $('apiKey').value = settings.apiKey || '';
  $('baseUrl').value = settings.baseUrl || '';
  updateProviderUi();

  $('profile').value = JSON.stringify(s.profile || {}, null, 2);
  $('stories').value = s.stories || '';
  $('cvTextBackend').value = s.cvTextBackend || '';
  $('cvTextFullstack').value = s.cvTextFullstack || '';
  const files = s.cvFiles || {};
  $('cvBackendName').textContent = files.backend ? `Saved: ${files.backend.name}` : 'None yet';
  $('cvFullstackName').textContent = files.fullstack ? `Saved: ${files.fullstack.name}` : 'None yet';
  renderLearned(s.profile || {});
  renderLog(s.log || []);
}

function updateProviderUi() {
  const k = $('provider').value;
  const p = PROVIDERS[k];
  $('model').placeholder = p.defaultModel ? `Default: ${p.defaultModel}` : 'Model name';
  $('apiKey').disabled = !p.needsKey;
  $('baseUrl').placeholder = p.baseUrl ? `Default: ${p.baseUrl}` : (k === 'custom' ? 'https://…/v1' : 'Not needed');
  $('providerNote').textContent = NOTES[k] || '';
}

async function saveSettings() {
  const provider = $('provider').value;
  const settings = { provider, model: $('model').value.trim(), apiKey: $('apiKey').value.trim(), baseUrl: $('baseUrl').value.trim() };
  if (provider === 'custom' && settings.baseUrl) {
    // Custom APIs need permission for their host.
    const ok = await chrome.permissions.request({ origins: [new URL(settings.baseUrl).origin + '/*'] }).catch(() => false);
    if (!ok) return msg('settingsMsg', 'JobPilot needs permission to call that address.', false);
  }
  await chrome.storage.local.set({ settings });
  msg('settingsMsg', 'Saved.', true);
}

async function testAi() {
  await saveSettings();
  msg('settingsMsg', 'Testing…', true);
  const res = await chrome.runtime.sendMessage({ type: 'llm', system: 'You are a test.', user: 'Reply with exactly: JobPilot is connected.', opts: { maxTokens: 20 } });
  if (res && res.ok) msg('settingsMsg', 'Works: ' + res.text.slice(0, 80), true);
  else msg('settingsMsg', 'Failed: ' + (res ? res.error : 'no response'), false);
}

function readFile(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}
async function saveCvFile(which, input, nameEl) {
  const file = input.files[0];
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) return msg('cvMsg', 'That PDF is over 5 MB. Most job sites reject files that large.', false);
  const dataUrl = await readFile(file);
  const { cvFiles = {} } = await chrome.storage.local.get('cvFiles');
  cvFiles[which] = { name: file.name, type: file.type || 'application/pdf', dataUrl };
  await chrome.storage.local.set({ cvFiles });
  nameEl.textContent = `Saved: ${file.name}`;
  msg('cvMsg', 'CV saved.', true);
}

async function saveProfile() {
  let profile;
  try { profile = JSON.parse($('profile').value); } catch (e) { return msg('profileMsg', 'That is not valid JSON: ' + e.message, false); }
  await chrome.storage.local.set({ profile });
  renderLearned(profile);
  msg('profileMsg', 'Saved.', true);
}

function renderLearned(profile) {
  const ul = $('learned');
  const facts = profile.learnedFacts || [];
  ul.innerHTML = facts.length ? '' : '<li class="muted">None yet.</li>';
  facts.forEach((f, i) => {
    const li = document.createElement('li');
    li.textContent = `${f.q} → ${f.a} `;
    const b = document.createElement('button');
    b.textContent = 'Remove';
    b.onclick = async () => {
      const { profile } = await chrome.storage.local.get('profile');
      profile.learnedFacts.splice(i, 1);
      await chrome.storage.local.set({ profile });
      $('profile').value = JSON.stringify(profile, null, 2);
      renderLearned(profile);
    };
    li.appendChild(b);
    ul.appendChild(li);
  });
}

function renderLog(log) {
  const tb = $('logTable').querySelector('tbody');
  tb.innerHTML = log.length ? '' : '<tr><td colspan="6" class="muted">No applications logged yet.</td></tr>';
  log.forEach((e, i) => {
    const tr = document.createElement('tr');
    const cells = [e.date, e.company, e.title, e.cv, String(e.aiAnswers ?? '')];
    cells.forEach((c, j) => {
      const td = document.createElement('td');
      if (j === 2 && e.url) { const a = document.createElement('a'); a.href = e.url; a.target = '_blank'; a.textContent = c; td.appendChild(a); }
      else td.textContent = c;
      tr.appendChild(td);
    });
    const td = document.createElement('td');
    const b = document.createElement('button');
    b.textContent = 'Delete';
    b.onclick = async () => { const { log } = await chrome.storage.local.get('log'); log.splice(i, 1); await chrome.storage.local.set({ log }); renderLog(log); };
    td.appendChild(b);
    tr.appendChild(td);
    tb.appendChild(tr);
  });
}

async function exportCsv() {
  const { log = [] } = await chrome.storage.local.get('log');
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['Date', 'Company', 'Role', 'URL', 'CV', 'AI answers']].concat(log.map((e) => [e.date, e.company, e.title, e.url, e.cv, e.aiAnswers]));
  const csv = rows.map((r) => r.map(esc).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = `jobpilot-applications-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
}

$('provider').onchange = updateProviderUi;
$('saveSettings').onclick = saveSettings;
$('testAi').onclick = testAi;
$('cvBackend').onchange = () => saveCvFile('backend', $('cvBackend'), $('cvBackendName'));
$('cvFullstack').onchange = () => saveCvFile('fullstack', $('cvFullstack'), $('cvFullstackName'));
$('saveProfile').onclick = saveProfile;
$('saveStories').onclick = async () => { await chrome.storage.local.set({ stories: $('stories').value }); msg('storiesMsg', 'Saved.', true); };
$('saveCvText').onclick = async () => { await chrome.storage.local.set({ cvTextBackend: $('cvTextBackend').value, cvTextFullstack: $('cvTextFullstack').value }); msg('cvTextMsg', 'Saved.', true); };
$('exportCsv').onclick = exportCsv;
$('resetDefaults').onclick = async () => {
  if (!confirm('Replace your profile, stories and CV text with the originals? Your API key, CV files and log stay.')) return;
  await chrome.runtime.sendMessage({ type: 'resetDefaults' });
  await load();
  msg('resetMsg', 'Reset done.', true);
};
load();
