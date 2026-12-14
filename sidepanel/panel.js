import { systemPrompt, answerPrompt, choicePrompt, needsInfo, trimToLimit } from '../lib/prompts.js';

const M = window.JPMatch;
const $ = (id) => document.getElementById(id);
const CHOICE_KINDS = ['select', 'radio', 'combobox', 'checkbox-group'];

const state = { tabId: null, frameId: 0, job: null, rows: [], store: {}, variant: 'backend' };

// ---------- storage ----------
async function loadStore() {
  state.store = await chrome.storage.local.get(['profile', 'stories', 'cvTextBackend', 'cvTextFullstack', 'cvFiles', 'settings', 'log', 'drafts']);
  state.store.profile = state.store.profile || {};
  state.store.drafts = state.store.drafts || {};
}
async function saveProfile() { await chrome.storage.local.set({ profile: state.store.profile }); }
let draftTimer = null;
function saveDrafts() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(async () => {
    if (!state.job) return;
    const key = state.job.url.split('#')[0];
    const map = {};
    for (const r of state.rows) if ((r.kindOfRow === 'ai' || r.kindOfRow === 'cover') && r.value) map[r.f.label] = r.value;
    const drafts = state.store.drafts;
    drafts[key] = { at: Date.now(), map };
    const keys = Object.keys(drafts).sort((a, b) => drafts[b].at - drafts[a].at);
    for (const k of keys.slice(30)) delete drafts[k];
    await chrome.storage.local.set({ drafts });
  }, 400);
}

// ---------- helpers ----------
function setStatus(msg, isError) {
  const s = $('status');
  s.textContent = msg || '';
  s.classList.toggle('error', !!isError);
}
async function targetTabId() {
  const p = new URLSearchParams(location.search);
  if (p.get('tab')) return parseInt(p.get('tab'), 10);
  const [t] = await chrome.tabs.query({ active: true, currentWindow: true });
  return t ? t.id : null;
}
async function inFrame(frameId, func, args) {
  const [res] = await chrome.scripting.executeScript({ target: { tabId: state.tabId, frameIds: [frameId] }, func, args: args || [] });
  return res ? res.result : null;
}
function cvText() { return state.variant === 'fullstack' ? state.store.cvTextFullstack : state.store.cvTextBackend; }
async function llm(system, user, opts) {
  const res = await chrome.runtime.sendMessage({ type: 'llm', system, user, opts });
  if (!res || !res.ok) throw new Error(res ? res.error : 'No response from JobPilot.');
  return res.text;
}

// ---------- scanning ----------
async function scanFrames() {
  const frames = await chrome.webNavigation.getAllFrames({ tabId: state.tabId });
  const results = [];
  for (const fr of frames || [{ frameId: 0 }]) {
    try {
      const r = await inFrame(fr.frameId, async () => (window.JobPilot ? await window.JobPilot.scan() : 'missing'));
      results.push({ frameId: fr.frameId, url: fr.url, result: r });
    } catch (e) {
      results.push({ frameId: fr.frameId, url: fr.url, error: e.message });
    }
  }
  return results;
}

async function injectInto(results) {
  for (const r of results) {
    if (r.result !== 'missing') continue;
    try {
      await chrome.scripting.executeScript({ target: { tabId: state.tabId, frameIds: [r.frameId] }, files: ['lib/fieldmatch.js', 'content/content.js'] });
    } catch (e) { /* no access to this frame */ }
  }
}

async function scan() {
  $('fields').innerHTML = '';
  $('permBox').classList.add('hidden');
  ['fillBtn', 'draftBtn', 'insertAllBtn'].forEach((id) => ($(id).disabled = true));
  setStatus('Reading the page…');
  await loadStore();
  state.tabId = await targetTabId();
  if (!state.tabId) return setStatus('No tab found.', true);
  const tab = await chrome.tabs.get(state.tabId);

  let results = await scanFrames();
  if (results.some((r) => r.result === 'missing')) {
    await injectInto(results);
    results = await scanFrames();
  }
  const good = results.filter((r) => r.result && typeof r.result === 'object');
  if (!good.length) {
    if (/^https:/.test(tab.url || '')) return showPermission(tab.url);
    return setStatus('JobPilot can only work on https job pages.', true);
  }
  const best = good.sort((a, b) => b.result.fields.length - a.result.fields.length)[0];
  if (!best.result.fields.length) {
    const hasPerm = await chrome.permissions.contains({ origins: [new URL(tab.url).origin + '/*'] }).catch(() => true);
    if (!hasPerm && /^https:/.test(tab.url)) return showPermission(tab.url);
    return setStatus('No application form found on this page. Open the "Apply" page and scan again.', true);
  }
  state.frameId = best.frameId;

  // Job details: the board's API has the full description; fall back to what the page shows.
  const top = good.find((r) => r.frameId === 0);
  const job = { ...(top ? top.result.job : best.result.job) };
  const formJob = best.result.job;
  for (const u of [formJob.url, job.url]) {
    const res = await chrome.runtime.sendMessage({ type: 'jd', url: u }).catch(() => null);
    if (res && res.jd && res.jd.text) {
      job.title = res.jd.title || job.title;
      job.company = res.jd.company || job.company;
      job.location = res.jd.location || '';
      job.jdText = res.jd.text;
      break;
    }
  }
  if (!job.jdText || job.jdText.length < formJob.jdText.length) job.jdText = formJob.jdText;
  state.job = job;

  const rec = M.recommendCv(job.title, job.jdText);
  state.variant = rec.variant;
  $('cvVariant').value = rec.variant;
  $('cvReason').textContent = rec.reason;
  $('jobTitle').textContent = job.title || 'Untitled job';
  $('jobMeta').textContent = [job.company, job.location, job.jdText ? `${job.jdText.split(/\s+/).length} words of job description` : 'no job description found'].filter(Boolean).join(' · ');
  $('jobBox').classList.remove('hidden');

  buildRows(best.result.fields);
  ['fillBtn', 'draftBtn', 'insertAllBtn'].forEach((id) => ($(id).disabled = false));
  $('footer').classList.remove('hidden');
  const counts = countBy(state.rows.map((r) => r.kindOfRow));
  setStatus(`Found ${state.rows.length} fields: ${counts.profile || 0} from your profile, ${(counts.ai || 0) + (counts.cover || 0)} for AI, ${counts.you || 0} for you.`);
}
function countBy(arr) { return arr.reduce((m, k) => ((m[k] = (m[k] || 0) + 1), m), {}); }

function showPermission(url) {
  const host = new URL(url).hostname;
  $('permHost').textContent = host;
  $('permBox').classList.remove('hidden');
  setStatus('');
  $('permBtn').onclick = async () => {
    const ok = await chrome.permissions.request({ origins: [new URL(url).origin + '/*'] });
    if (ok) scan();
  };
}

// ---------- rows ----------
function buildRows(fields) {
  const profile = state.store.profile;
  const saved = (state.store.drafts[state.job.url.split('#')[0]] || {}).map || {};
  state.rows = fields.map((f) => {
    const r = { f, value: '', optionIndex: undefined, kindOfRow: 'you', badge: 'For you', hint: '', editable: true };
    if (f.cat === 'profile') {
      const v = profile[f.key];
      if (!v) {
        r.badge = 'Needs you'; r.kindOfRow = 'you';
        r.need = `What should JobPilot answer for "${f.label}"? It will remember this.`;
      } else if (CHOICE_KINDS.indexOf(f.kind) !== -1 && f.options.length) {
        const idx = M.matchOption(f.options, v, f.key);
        if (idx >= 0) { r.value = f.options[idx]; r.optionIndex = f.kind === 'combobox' ? undefined : idx; r.kindOfRow = 'profile'; r.badge = 'Profile'; }
        else { r.kindOfRow = 'ai'; r.badge = 'AI'; r.hint = `Your profile says "${v}", which matches none of the options.`; }
      } else {
        r.value = v; r.kindOfRow = 'profile'; r.badge = 'Profile';
      }
      if (f.value && typeof f.value === 'string' && f.value.trim()) r.hint = (r.hint ? r.hint + ' ' : '') + `Already filled: "${f.value.slice(0, 60)}".`;
    } else if (f.cat === 'file') {
      r.editable = false;
      if (f.key === 'resume') {
        r.kindOfRow = 'file'; r.badge = 'CV';
        r.hint = 'Uses the CV picked above.';
      } else if (f.key === 'coverLetterFile') {
        r.kindOfRow = 'cover'; r.badge = 'AI'; r.editable = true;
        r.hint = 'Draft a letter, then Insert attaches it as a text file.';
      } else {
        r.badge = 'For you'; r.hint = 'Upload this file yourself.';
      }
    } else if (f.cat === 'eeo') {
      r.editable = false; r.badge = 'Your choice'; r.hint = 'Diversity questions are left to you.';
    } else if (f.cat === 'consent') {
      r.editable = false; r.badge = 'You tick'; r.hint = 'Read it and tick it yourself.';
    } else if (f.cat === 'ai' || f.cat === 'ai-choice') {
      r.kindOfRow = 'ai'; r.badge = 'AI';
      if (f.key === 'coverLetter') r.kindOfRow = 'cover';
      if (f.cat === 'ai-choice' && f.options.length) r.hint = `Options: ${f.options.filter(Boolean).slice(0, 8).join(' / ')}${f.options.length > 8 ? ' …' : ''}`;
    } else {
      r.badge = 'Check'; r.hint = 'Not sure what this asks. Type an answer, or use Redo with AI.';
    }
    if ((r.kindOfRow === 'ai' || r.kindOfRow === 'cover') && saved[f.label]) r.value = saved[f.label];
    if (f.maxChars) r.hint = (r.hint ? r.hint + ' ' : '') + `Limit: ${f.maxChars} characters.`;
    if (f.maxWords) r.hint = (r.hint ? r.hint + ' ' : '') + `Limit: ${f.maxWords} words.`;
    return r;
  });
  renderRows();
}

function renderRows() {
  const box = $('fields');
  box.innerHTML = '';
  const tpl = $('rowTpl');
  state.rows.forEach((r) => {
    const node = tpl.content.firstElementChild.cloneNode(true);
    r.el = node;
    const badge = node.querySelector('.badge');
    badge.textContent = r.badge;
    badge.className = 'badge ' + ({ profile: 'profile', ai: 'ai', cover: 'ai', file: 'file' }[r.kindOfRow] || 'you');
    node.querySelector('.label').textContent = (r.f.label || '(no label)') + (r.f.required ? ' *' : '');
    node.querySelector('.hint').textContent = r.hint;
    const ta = node.querySelector('.value');
    ta.value = r.value || '';
    ta.rows = r.f.kind === 'textarea' || r.kindOfRow === 'cover' ? 5 : 1;
    ta.addEventListener('input', () => { r.value = ta.value; r.optionIndex = undefined; saveDrafts(); });
    if (!r.editable) ta.classList.add('hidden');
    if (r.kindOfRow === 'file') {
      const file = (state.store.cvFiles || {})[state.variant];
      node.querySelector('.hint').textContent = file ? `Will attach ${file.name} (${state.variant} CV).` : `Add your ${state.variant} CV PDF in Settings so JobPilot can attach it.`;
    }
    const redo = node.querySelector('.redo');
    const insert = node.querySelector('.insert');
    const copy = node.querySelector('.copy');
    if (!r.editable && r.kindOfRow !== 'file') { insert.classList.add('hidden'); redo.classList.add('hidden'); copy.classList.add('hidden'); }
    if (r.kindOfRow === 'file') { redo.classList.add('hidden'); copy.classList.add('hidden'); insert.textContent = 'Attach CV'; }
    if (r.kindOfRow === 'profile') redo.classList.add('hidden');
    insert.onclick = () => insertRows([r]);
    redo.onclick = () => draftRows([r]);
    copy.onclick = () => navigator.clipboard.writeText(r.value || '');
    node.querySelector('.show').onclick = () => inFrame(state.frameId, (id) => window.JobPilot.highlight(id), [r.f.id]);
    if (r.need) showNeed(r, r.need);
    box.appendChild(node);
  });
}

function showNeed(r, question) {
  const box = r.el.querySelector('.need');
  box.classList.remove('hidden');
  box.querySelector('.need-q').textContent = question;
  r.el.classList.add('attention');
  const input = box.querySelector('.need-a');
  box.querySelector('.need-save').onclick = async () => {
    const a = input.value.trim();
    if (!a) return;
    const p = state.store.profile;
    if (r.f.cat === 'profile' && r.f.key) {
      p[r.f.key] = a;
      await saveProfile();
      box.classList.add('hidden');
      r.el.classList.remove('attention');
      r.need = null;
      if (CHOICE_KINDS.indexOf(r.f.kind) !== -1 && r.f.options.length) {
        const idx = M.matchOption(r.f.options, a, r.f.key);
        r.value = idx >= 0 ? r.f.options[idx] : a;
        r.optionIndex = idx >= 0 && r.f.kind !== 'combobox' ? idx : undefined;
      } else r.value = a;
      r.kindOfRow = 'profile';
      r.el.querySelector('.value').value = r.value;
      setResult(r, true, 'Saved to your profile.');
    } else {
      p.learnedFacts = (p.learnedFacts || []).concat([{ q: question, a }]);
      await saveProfile();
      box.classList.add('hidden');
      r.el.classList.remove('attention');
      draftRows([r]);
    }
  };
}

function setResult(r, ok, msg) {
  const el = r.el.querySelector('.result');
  el.textContent = msg || (ok ? 'Done' : 'Failed');
  el.className = 'result small ' + (ok ? 'ok' : 'bad');
  r.el.classList.toggle('done', !!ok);
}

// ---------- drafting ----------
async function draftOne(r) {
  const s = state.store;
  const args = { field: r.f, job: state.job, profile: s.profile, stories: s.stories || '', cvText: cvText() || '' };
  const sys = systemPrompt(s.profile);
  const isChoice = CHOICE_KINDS.indexOf(r.f.kind) !== -1 && r.f.options.length;
  const isLong = r.kindOfRow === 'cover' || r.f.kind === 'textarea';
  const text = await llm(sys, isChoice ? choicePrompt(args) : answerPrompt(args), { maxTokens: isLong ? 900 : 300 });
  const need = needsInfo(text);
  if (need) {
    r.value = '';
    r.el.querySelector('.value').value = '';
    showNeed(r, need);
    setResult(r, false, 'Needs one fact from you.');
    return;
  }
  if (isChoice) {
    const idx = M.matchOption(r.f.options, text);
    r.value = idx >= 0 ? r.f.options[idx] : text.trim();
    r.optionIndex = idx >= 0 && r.f.kind !== 'combobox' ? idx : undefined;
  } else {
    r.value = trimToLimit(text, r.f);
  }
  r.el.querySelector('.value').value = r.value;
  setResult(r, true, 'Draft ready. Read it, then Insert.');
  r.el.classList.remove('done');
  saveDrafts();
}

async function draftRows(rows) {
  rows = rows || state.rows.filter((r) => (r.kindOfRow === 'ai' || r.kindOfRow === 'cover') && !r.value);
  if (!rows.length) return setStatus('Nothing left to draft. Use Redo on a field to draft it again.');
  let done = 0;
  const queue = rows.slice();
  const worker = async () => {
    while (queue.length) {
      const r = queue.shift();
      setStatus(`Drafting ${done + 1} of ${rows.length}…`);
      try { await draftOne(r); } catch (e) {
        setResult(r, false, e.message);
        if (/API key|401|403|base URL/i.test(e.message)) { queue.length = 0; setStatus(e.message, true); return; }
      }
      done++;
    }
  };
  await Promise.all([worker(), worker()]);
  if (!$('status').classList.contains('error')) setStatus(`Drafted ${done} answers. Read each one, edit if needed, then Insert.`);
}

// ---------- inserting ----------
function opFor(r) {
  const f = r.f;
  if (f.kind === 'checkbox-group') return { id: f.id, kind: f.kind, value: String(r.value).split(/\s*[,;]\s*/) };
  return { id: f.id, kind: f.kind, key: f.key, value: r.value, optionIndex: r.optionIndex };
}

async function insertRows(rows) {
  const ops = [];
  for (const r of rows) {
    if (r.kindOfRow === 'file') {
      const file = (state.store.cvFiles || {})[state.variant];
      if (!file) { setResult(r, false, 'Add your CV PDF in Settings first.'); continue; }
      const res = await inFrame(state.frameId, (id, file) => window.JobPilot.attachFile(id, file), [r.f.id, file]);
      setResult(r, res && res.ok, res && res.msg);
      continue;
    }
    if (r.kindOfRow === 'cover' && r.f.kind === 'file') {
      if (!r.value) { setResult(r, false, 'Draft the letter first.'); continue; }
      const name = `Cover_Letter_${(state.job.company || 'Company').replace(/[^A-Za-z0-9]+/g, '_')}.txt`;
      const dataUrl = 'data:text/plain;base64,' + btoa(unescape(encodeURIComponent(r.value)));
      const res = await inFrame(state.frameId, (id, file) => window.JobPilot.attachFile(id, file), [r.f.id, { name, dataUrl, type: 'text/plain' }]);
      setResult(r, res && res.ok, res && res.msg);
      continue;
    }
    if (!r.editable || !r.value) continue;
    ops.push(opFor(r));
  }
  if (!ops.length) return;
  const results = await inFrame(state.frameId, (ops) => window.JobPilot.fill(ops), [ops]);
  for (const res of results || []) {
    const r = state.rows.find((x) => x.f.id === res.id);
    if (r) setResult(r, res.ok, res.msg || (res.ok ? 'Filled' : 'Failed'));
  }
}

async function fillProfile() {
  const rows = state.rows.filter((r) => (r.kindOfRow === 'profile' && r.value && !r.need) || r.kindOfRow === 'file');
  setStatus('Filling your details…');
  await insertRows(rows);
  const needs = state.rows.filter((r) => r.need).length;
  setStatus(`Filled ${rows.length} fields from your profile.` + (needs ? ` ${needs} need an answer from you (in yellow).` : ''));
}

async function insertAll() {
  const rows = state.rows.filter((r) => (r.kindOfRow === 'ai' || r.kindOfRow === 'cover') && r.value);
  if (!rows.length) return setStatus('No drafts to insert yet. Click Draft answers first.');
  await insertRows(rows);
  setStatus(`Inserted ${rows.length} answers. Check the page, then submit it yourself.`);
}

async function logApplied() {
  const { log = [] } = await chrome.storage.local.get('log');
  log.unshift({
    date: new Date().toISOString().slice(0, 10),
    company: state.job.company || '',
    title: state.job.title || '',
    url: state.job.url,
    cv: state.variant,
    aiAnswers: state.rows.filter((r) => (r.kindOfRow === 'ai' || r.kindOfRow === 'cover') && r.value).length
  });
  await chrome.storage.local.set({ log });
  setStatus('Logged. See all applications in Settings → Application log.');
}

// ---------- wiring ----------
$('scanBtn').onclick = () => scan().catch((e) => setStatus(e.message, true));
$('fillBtn').onclick = () => fillProfile().catch((e) => setStatus(e.message, true));
$('draftBtn').onclick = () => draftRows().catch((e) => setStatus(e.message, true));
$('insertAllBtn').onclick = () => insertAll().catch((e) => setStatus(e.message, true));
$('appliedBtn').onclick = () => logApplied().catch((e) => setStatus(e.message, true));
$('settingsBtn').onclick = () => chrome.runtime.openOptionsPage();
$('cvVariant').onchange = (e) => { state.variant = e.target.value; renderRows(); };
chrome.tabs.onActivated.addListener(() => setStatus('You switched tabs. Click "Scan this page" for the new page.'));
chrome.tabs.onUpdated.addListener((id, info) => { if (id === state.tabId && info.status === 'complete') setStatus('The page changed. Click "Scan this page" again.'); });
loadStore();
