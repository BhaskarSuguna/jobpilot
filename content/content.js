/*
 * JobPilot content script. Reads the application form on the page and fills the fields the
 * side panel tells it to. It never submits a form, never ticks consent boxes, and never
 * answers diversity questions.
 */
(function () {
  'use strict';
  if (window.__JP_LOADED__) return;
  window.__JP_LOADED__ = true;

  const M = window.JPMatch;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let seq = 0;

  // ---------- reading labels ----------
  function clean(t) {
    return String(t || '')
      .replace(/\s+/g, ' ')
      .replace(/\s*\*\s*$/, '')
      .replace(/\(required\)|\brequired\b\s*$/i, '')
      .replace(/^\s*\*\s*/, '')
      .trim();
  }
  function textOf(el) {
    if (!el) return '';
    const c = el.cloneNode(true);
    c.querySelectorAll('input,select,textarea,button,svg,script,style,[aria-hidden="true"]').forEach((n) => n.remove());
    return clean(c.textContent);
  }
  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    const s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden') return false;
    return el.getClientRects().length > 0;
  }
  function labelFor(el) {
    const byIds = (ids) => ids.split(/\s+/).map((id) => document.getElementById(id)).filter(Boolean).map(textOf).join(' ');
    if (el.getAttribute('aria-labelledby')) {
      const t = byIds(el.getAttribute('aria-labelledby'));
      if (t) return t;
    }
    if (el.labels && el.labels.length) {
      const t = textOf(el.labels[0]);
      if (t) return t;
    }
    if (el.getAttribute('aria-label')) return clean(el.getAttribute('aria-label'));
    // Walk up a few levels and take the first label-like text in the field's container.
    let node = el.parentElement;
    for (let depth = 0; node && depth < 5; depth++, node = node.parentElement) {
      const cand = node.querySelector(':scope > label, :scope > legend, :scope > .application-label, :scope > [class*="label" i], :scope > h3, :scope > h4, :scope > p');
      if (cand && !cand.contains(el)) {
        const t = textOf(cand);
        if (t && t.length < 400) return t;
      }
      if (node.tagName === 'FIELDSET') {
        const lg = node.querySelector('legend');
        if (lg) return textOf(lg);
      }
    }
    return clean(el.getAttribute('placeholder') || el.getAttribute('name') || '');
  }
  function groupLabel(inputs) {
    const first = inputs[0];
    const fs = first.closest('fieldset');
    if (fs) {
      const lg = fs.querySelector('legend');
      if (lg) return textOf(lg);
    }
    const grp = first.closest('[role="radiogroup"],[role="group"]');
    if (grp && grp.getAttribute('aria-labelledby')) {
      const t = grp.getAttribute('aria-labelledby').split(/\s+/).map((id) => document.getElementById(id)).filter(Boolean).map(textOf).join(' ');
      if (t) return t;
    }
    if (grp && grp.getAttribute('aria-label')) return clean(grp.getAttribute('aria-label'));
    // Nearest ancestor that contains all inputs, then its first label-like child that is not an option label.
    let node = first.parentElement;
    for (let depth = 0; node && depth < 6; depth++, node = node.parentElement) {
      if (!inputs.every((i) => node.contains(i))) continue;
      const optionLabels = new Set(inputs.flatMap((i) => Array.from(i.labels || [])));
      const cands = node.querySelectorAll('label, legend, .application-label, [class*="label" i], h3, h4, p, div');
      for (const c of cands) {
        if (optionLabels.has(c) || inputs.some((i) => c.contains(i))) continue;
        const t = textOf(c);
        if (t && t.length > 2 && t.length < 400) return t;
      }
    }
    return clean(first.getAttribute('name') || '');
  }
  function optionLabel(input) {
    if (input.labels && input.labels.length) return textOf(input.labels[0]);
    if (input.getAttribute('aria-label')) return clean(input.getAttribute('aria-label'));
    const sib = input.nextElementSibling || input.parentElement;
    return textOf(sib) || input.value;
  }
  function limitHint(el, label) {
    const ml = parseInt(el.getAttribute('maxlength'), 10);
    if (ml > 0 && ml < 100000) return { maxChars: ml };
    const near = textOf(el.parentElement) + ' ' + label;
    let m = near.match(/(\d{2,5})\s*(characters|chars)/i);
    if (m) return { maxChars: parseInt(m[1], 10) };
    m = near.match(/(\d{2,4})\s*words/i);
    if (m) return { maxWords: parseInt(m[1], 10) };
    return {};
  }
  function isRequired(el, label) {
    return !!(el.required || el.getAttribute('aria-required') === 'true' || /\*\s*$/.test(label || '') || (el.closest('[class*="required" i]') !== null));
  }
  function tagId(els) {
    const id = 'jp-' + (++seq);
    els.forEach((e) => e.setAttribute('data-jp-id', id));
    return id;
  }

  // ---------- scanning ----------
  async function readComboOptions(el) {
    try {
      el.focus();
      el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40, bubbles: true }));
      await sleep(250);
      const lb = el.getAttribute('aria-controls') && document.getElementById(el.getAttribute('aria-controls'));
      const opts = Array.from((lb || document).querySelectorAll('[role="option"]')).filter(isVisible).map((o) => textOf(o)).filter(Boolean);
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
      el.blur();
      return opts.slice(0, 80);
    } catch (e) {
      return [];
    }
  }

  function formRoot() {
    const forms = Array.from(document.querySelectorAll('form')).filter((f) => f.querySelectorAll('input,textarea,select').length >= 3);
    if (forms.length === 1) return forms[0];
    if (forms.length > 1) return forms.sort((a, b) => b.querySelectorAll('input,textarea,select').length - a.querySelectorAll('input,textarea,select').length)[0];
    return document.body;
  }

  async function scan() {
    const root = formRoot();
    const fields = [];
    const seenGroups = new Set();
    const els = Array.from(root.querySelectorAll('input, textarea, select, [contenteditable="true"]'));
    for (const el of els) {
      if (el.closest('[data-jp-ignore]')) continue;
      const tag = el.tagName;
      const type = (el.getAttribute('type') || '').toLowerCase();
      if (tag === 'INPUT' && /^(hidden|submit|button|reset|image|password|search)$/.test(type)) continue;

      if (tag === 'INPUT' && (type === 'radio' || type === 'checkbox')) {
        const name = el.name || el.closest('[role="radiogroup"],[role="group"],fieldset')?.id || '';
        const key = type + ':' + name;
        if (name && seenGroups.has(key)) continue;
        let group = name ? Array.from(root.querySelectorAll(`input[type="${type}"][name="${CSS.escape(name)}"]`)) : [el];
        if (!name) {
          const box = el.closest('[role="radiogroup"],[role="group"],fieldset');
          if (box) group = Array.from(box.querySelectorAll(`input[type="${type}"]`));
        }
        seenGroups.add(key);
        if (type === 'checkbox' && group.length === 1) {
          const label = labelFor(el) || optionLabel(el);
          fields.push({ id: tagId(group), kind: 'checkbox-single', label, required: isRequired(el, label), options: [], value: el.checked });
          continue;
        }
        const label = groupLabel(group);
        fields.push({
          id: tagId(group),
          kind: type === 'radio' ? 'radio' : 'checkbox-group',
          label,
          required: group.some((g) => g.required) || /\*\s*$/.test(label),
          options: group.map(optionLabel),
          value: group.filter((g) => g.checked).map(optionLabel)
        });
        continue;
      }

      if (tag === 'INPUT' && type === 'file') {
        const label = labelFor(el) || textOf(el.closest('div'));
        fields.push({ id: tagId([el]), kind: 'file', label, required: isRequired(el, label), options: [], value: el.files && el.files.length ? el.files[0].name : '' });
        continue;
      }

      if (!isVisible(el)) continue;
      const label = labelFor(el);

      if (tag === 'SELECT') {
        fields.push({ id: tagId([el]), kind: 'select', label, required: isRequired(el, label), options: Array.from(el.options).map((o) => clean(o.textContent)), value: el.selectedIndex > 0 ? clean(el.options[el.selectedIndex].textContent) : '' });
        continue;
      }
      if (el.getAttribute('role') === 'combobox' || el.getAttribute('aria-autocomplete') === 'list') {
        const options = await readComboOptions(el);
        fields.push({ id: tagId([el]), kind: 'combobox', label, required: isRequired(el, label), options, value: '' });
        continue;
      }
      const kind = tag === 'TEXTAREA' || el.isContentEditable ? 'textarea' : 'text';
      fields.push({
        id: tagId([el]),
        kind,
        inputType: type || 'text',
        label,
        required: isRequired(el, label),
        options: [],
        value: el.isContentEditable ? el.textContent : el.value,
        ...limitHint(el, label)
      });
    }
    for (const f of fields) {
      const c = M.classify(f.label, f.kind);
      f.cat = c.cat;
      f.key = c.key;
    }
    return { url: location.href, frame: window === window.top ? 'top' : 'frame', fields, job: jobInfo() };
  }

  // ---------- job details ----------
  function atsOf(host) {
    if (/greenhouse\.io$/.test(host)) return 'greenhouse';
    if (host === 'jobs.lever.co') return 'lever';
    if (host === 'jobs.ashbyhq.com') return 'ashby';
    if (host === 'apply.workable.com') return 'workable';
    return 'other';
  }
  function jobInfo() {
    const host = location.hostname;
    const ats = atsOf(host);
    const parts = location.pathname.split('/').filter(Boolean);
    const og = (p) => document.querySelector(`meta[property="og:${p}"]`)?.content || '';
    let company = og('site_name');
    if (!company && ['greenhouse', 'lever', 'ashby', 'workable'].indexOf(ats) !== -1 && parts[0] && parts[0] !== 'embed') company = parts[0];
    const params = new URLSearchParams(location.search);
    if (!company && params.get('for')) company = params.get('for');
    const h1 = document.querySelector('h1, .posting-headline h2, .app-title, .job__title');
    const title = clean(h1 ? h1.textContent : (og('title') || document.title));
    const jdSel = {
      greenhouse: '.job__description, #content, .job-post-content, main',
      lever: '[data-qa="job-description"], .posting-page .section-wrapper, .content',
      ashby: '[class*="descriptionText" i], [class*="_description" i], main',
      workable: '[data-ui="job-description"], [data-ui="job-requirements"], main'
    }[ats] || 'main, article, [role="main"]';
    let jdText = '';
    const nodes = Array.from(document.querySelectorAll(jdSel));
    for (const n of nodes) {
      const t = textOf(n);
      if (t.length > jdText.length) jdText = t;
    }
    if (jdText.length < 400) {
      // Fall back to the largest block of text on the page outside the form.
      const blocks = Array.from(document.querySelectorAll('section, article, div')).filter((d) => !d.querySelector('form, input, textarea'));
      for (const b of blocks) {
        const t = textOf(b);
        if (t.length > jdText.length && t.length < 30000) jdText = t;
      }
    }
    return { url: location.href, host, ats, company: clean(company).replace(/[-_]/g, ' '), title, jdText: jdText.slice(0, 12000) };
  }

  // ---------- filling ----------
  function setNativeValue(el, value) {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && desc.set) desc.set.call(el, value);
    else el.value = value;
  }
  function fire(el, types) {
    for (const t of types) el.dispatchEvent(new Event(t, { bubbles: true }));
  }
  function nodesFor(id) {
    return Array.from(document.querySelectorAll(`[data-jp-id="${CSS.escape(id)}"]`));
  }
  function clickLike(el) {
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    el.click();
  }

  async function fillCombobox(el, value) {
    el.focus();
    clickLike(el);
    setNativeValue(el, String(value).slice(0, 60));
    fire(el, ['input']);
    await sleep(400);
    let opts = Array.from(document.querySelectorAll('[role="option"]')).filter(isVisible);
    if (!opts.length) {
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40, bubbles: true }));
      await sleep(300);
      opts = Array.from(document.querySelectorAll('[role="option"]')).filter(isVisible);
    }
    const idx = M.matchOption(opts.map(textOf), value);
    if (idx === -1) {
      // Clear what we typed so we don't leave half-filled text behind.
      setNativeValue(el, '');
      fire(el, ['input']);
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
      return { ok: false, msg: 'No matching option in the list. Pick it yourself.' };
    }
    clickLike(opts[idx]);
    await sleep(150);
    return { ok: true, msg: 'Picked "' + textOf(opts[idx]) + '"' };
  }

  async function fillOne(op) {
    const nodes = nodesFor(op.id);
    if (!nodes.length) return { id: op.id, ok: false, msg: 'Field not found (page changed?). Rescan.' };
    const el = nodes[0];
    try {
      if (op.kind === 'text' || op.kind === 'textarea') {
        if (el.isContentEditable) {
          el.focus();
          el.textContent = op.value;
          fire(el, ['input']);
        } else {
          el.focus();
          setNativeValue(el, op.value);
          fire(el, ['input', 'change']);
          el.blur();
          fire(el, ['blur']);
        }
        return { id: op.id, ok: true };
      }
      if (op.kind === 'select') {
        const labels = Array.from(el.options).map((o) => o.textContent);
        const idx = typeof op.optionIndex === 'number' ? op.optionIndex : M.matchOption(labels, op.value, op.key);
        if (idx < 0) return { id: op.id, ok: false, msg: 'No matching option.' };
        setNativeValue(el, el.options[idx].value);
        fire(el, ['input', 'change']);
        return { id: op.id, ok: true, msg: 'Chose "' + clean(labels[idx]) + '"' };
      }
      if (op.kind === 'radio') {
        const labels = nodes.map(optionLabel);
        const idx = typeof op.optionIndex === 'number' ? op.optionIndex : M.matchOption(labels, op.value, op.key);
        if (idx < 0) return { id: op.id, ok: false, msg: 'No matching option.' };
        const target = nodes[idx];
        if (!target.checked) {
          (target.labels && target.labels[0] && !isVisible(target) ? target.labels[0] : target).click();
          if (!target.checked) { target.checked = true; fire(target, ['input', 'change']); }
        }
        return { id: op.id, ok: true, msg: 'Chose "' + labels[idx] + '"' };
      }
      if (op.kind === 'checkbox-group') {
        const labels = nodes.map(optionLabel);
        const wanted = (Array.isArray(op.value) ? op.value : [op.value]).map((v) => M.matchOption(labels, v)).filter((i) => i >= 0);
        if (!wanted.length) return { id: op.id, ok: false, msg: 'No matching options.' };
        nodes.forEach((n, i) => {
          const want = wanted.indexOf(i) !== -1;
          if (n.checked !== want) n.click();
        });
        return { id: op.id, ok: true, msg: 'Ticked ' + wanted.map((i) => '"' + labels[i] + '"').join(', ') };
      }
      if (op.kind === 'combobox') {
        const r = await fillCombobox(el, op.value);
        return { id: op.id, ...r };
      }
      return { id: op.id, ok: false, msg: 'JobPilot does not fill this kind of field.' };
    } catch (e) {
      return { id: op.id, ok: false, msg: 'Error: ' + e.message };
    }
  }

  async function fill(ops) {
    const out = [];
    for (const op of ops) {
      if (op.kind === 'checkbox-single') { out.push({ id: op.id, ok: false, msg: 'Tick boxes are left to you.' }); continue; }
      out.push(await fillOne(op));
      await sleep(60);
    }
    return out;
  }

  async function attachFile(id, file) {
    const el = nodesFor(id)[0];
    if (!el) return { ok: false, msg: 'Upload field not found. Rescan.' };
    try {
      const res = await fetch(file.dataUrl);
      const blob = await res.blob();
      const f = new File([blob], file.name, { type: file.type || blob.type || 'application/pdf' });
      const dt = new DataTransfer();
      dt.items.add(f);
      el.files = dt.files;
      fire(el, ['input', 'change']);
      return { ok: true, msg: 'Attached ' + file.name };
    } catch (e) {
      return { ok: false, msg: 'Could not attach: ' + e.message };
    }
  }

  function highlight(id) {
    const el = nodesFor(id)[0];
    if (!el) return false;
    const box = el.closest('div') || el;
    box.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const old = box.style.outline;
    box.style.outline = '3px solid #0b57d0';
    setTimeout(() => { box.style.outline = old; }, 1800);
    return true;
  }

  window.JobPilot = { scan, fill, attachFile, highlight, jobInfo };
})();
