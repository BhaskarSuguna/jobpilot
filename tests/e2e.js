const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const SITE = path.join(__dirname, 'site');
const server = http.createServer((req, res) => { const f = path.join(SITE, req.url.split('?')[0]); if (fs.existsSync(f)) { res.writeHead(200, {'content-type':'text/html'}); res.end(fs.readFileSync(f)); } else { res.writeHead(404); res.end(); } }).listen(8765);
// Test copy of the extension that is also allowed on the local mock sites.
const EXT = require('os').tmpdir() + '/jp-ext-test';
fs.rmSync(EXT, { recursive: true, force: true }); fs.cpSync(path.join(__dirname, '..'), EXT, { recursive: true, filter: (s) => !s.includes('/tests') });
const m = JSON.parse(fs.readFileSync(EXT + '/manifest.json'));
m.host_permissions.push('http://localhost:8765/*', 'http://127.0.0.1:8765/*');
m.content_scripts[0].matches.push('http://localhost:8765/*');
fs.writeFileSync(EXT + '/manifest.json', JSON.stringify(m, null, 2));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function rows(panel) {
  return panel.$$eval('.field', els => els.map(e => ({ badge: e.querySelector('.badge').textContent, label: e.querySelector('.label').textContent, value: e.querySelector('.value').value.slice(0, 70), result: e.querySelector('.result').textContent, need: e.querySelector('.need').classList.contains('hidden') ? '' : e.querySelector('.need-q').textContent })));
}
(async () => {
  const ctx = await chromium.launchPersistentContext(require('os').tmpdir() + '/jp-profile-' + Date.now(), { channel: 'chromium', headless: true, args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`] });
  let sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
  const extId = sw.url().split('/')[2];
  await sleep(800);
  const pdf = 'data:application/pdf;base64,' + Buffer.from('%PDF-1.4\n%test\n').toString('base64');
  await sw.evaluate(async (pdf) => { await chrome.storage.local.set({ settings: { provider: 'demo' }, cvFiles: { backend: { name: 'Backend_CV.pdf', type: 'application/pdf', dataUrl: pdf }, fullstack: { name: 'Fullstack_CV.pdf', type: 'application/pdf', dataUrl: pdf } } }); }, pdf);
  const st = await sw.evaluate(async () => { const s = await chrome.storage.local.get(['profile','stories']); return [s.profile && s.profile.fullName, (s.stories||'').length]; });
  console.log('defaults loaded:', st);

  for (const [url, name] of [['http://localhost:8765/gh.html', 'GREENHOUSE-LIKE (content script auto)'], ['http://127.0.0.1:8765/ashby.html', 'ASHBY-LIKE (injected on demand)']]) {
    console.log('\n=====', name);
    const page = await ctx.newPage(); await page.goto(url);
    const tabId = await sw.evaluate(async (u) => (await chrome.tabs.query({ url: u }))[0].id, url);
    const panel = await ctx.newPage(); await panel.goto(`chrome-extension://${extId}/sidepanel/panel.html?tab=${tabId}`);
    panel.on('pageerror', e => console.log('PANEL ERROR', e.message));
    await panel.click('#scanBtn');
    await panel.waitForFunction(() => document.querySelectorAll('.field').length > 0 || /error/.test(document.getElementById('status').className), null, { timeout: 15000 }).catch(() => {});
    console.log('status:', await panel.textContent('#status'));
    console.log('job:', await panel.textContent('#jobTitle'), '|', await panel.textContent('#jobMeta'), '| CV:', await panel.$eval('#cvVariant', s => s.value), await panel.textContent('#cvReason'));
    console.table(await rows(panel));
    await panel.click('#fillBtn'); await sleep(2500);
    await panel.click('#draftBtn');
    await panel.waitForFunction(() => /Drafted|Nothing left/.test(document.getElementById('status').textContent), null, { timeout: 20000 }).catch(() => console.log('draft wait timeout'));
    await panel.click('#insertAllBtn'); await sleep(1500);
    console.table(await rows(panel));
    const vals = await page.evaluate(() => {
      const o = {};
      document.querySelectorAll('input,select,textarea').forEach(e => { const k = e.id || e.name + ':' + e.value; if (e.type === 'radio' || e.type === 'checkbox') o[k] = e.checked; else if (e.type === 'file') o[k] = e.files.length ? e.files[0].name : ''; else if (e.tagName === 'SELECT') o[k] = e.options[e.selectedIndex].text; else o[k] = (e.value || '').slice(0, 50); });
      o.SUBMITTED = !!window.SUBMITTED; o.PICKED = window.PICKED || ''; o.events = (window.events || []).join(',');
      return o;
    });
    console.log('PAGE VALUES:', JSON.stringify(vals, null, 1));
  }
  // Answer a "Needs you" question (Expected CTC) and check it's remembered.
  const panel = ctx.pages().find(p => p.url().includes('panel.html') && p.url().includes('tab='));
  await ctx.close(); server.close();
})().catch(e => { console.error(e); process.exit(1); });
