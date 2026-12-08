/* Core: utilities, API client, modal/toast, router, app shell, auth. */
(function () {
  'use strict';
  const SP = (window.SP = { views: {}, actions: {}, forms: {}, state: { user: null, ai: null, guides: [], guideId: null }, cleanup: [], token: 0 });

  /* ---------- helpers ---------- */
  SP.$ = (s, r = document) => r.querySelector(s);
  SP.$$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (SP.esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
  const pad = (n) => String(n).padStart(2, '0');
  SP.iso = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  SP.parse = (s) => new Date(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
  SP.addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  SP.fmt = (d, opts) => new Intl.DateTimeFormat(undefined, opts).format(typeof d === 'string' ? SP.parse(d) : d);
  SP.dur = (m) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ' ' + (m % 60) + 'm' : ''}` : `${m} min`);
  SP.plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  SP.pct = (a, b) => (b ? Math.round((100 * a) / b) : 0);

  const ICONS = {
    dashboard: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
    book: '<path d="M4 19.5V5a2 2 0 0 1 2-2h13v15H6a2 2 0 0 0-2 2z"/><path d="M4 19.5A2 2 0 0 0 6 21h13"/>',
    checklist: '<path d="m3 7 2 2 4-4"/><path d="m3 17 2 2 4-4"/><path d="M13 6h8M13 12h8M13 18h8"/>',
    calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
    sparkles: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 3v4M17 5h4M5 17v4M3 19h4"/>',
    quiz: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7"/><path d="M12 17h.01"/>',
    chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L3 21l1.9-5.4A8 8 0 1 1 21 12z"/>',
    chart: '<path d="M3 3v18h18"/><path d="M8 17V9M13 17V5M18 17v-6"/>',
    settings: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
    upload: '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    trash: '<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v6M14 11v6"/>',
    pencil: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    down: '<path d="m6 9 6 6 6-6"/>', right: '<path d="m9 6 6 6-6 6"/>', left: '<path d="m15 6-6 6 6 6"/>', up: '<path d="m6 15 6-6 6 6"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    flame: '<path d="M12 3c1 3.5 5 5.5 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3-1-5 1-9z"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    download: '<path d="M12 4v12M7 11l5 5 5-5"/><path d="M4 20h16"/>',
    refresh: '<path d="M20 11a8 8 0 0 0-14-4L4 9"/><path d="M4 4v5h5"/><path d="M4 13a8 8 0 0 0 14 4l2-2"/><path d="M20 20v-5h-5"/>',
    grip: '<circle cx="9" cy="6" r="1.2"/><circle cx="9" cy="12" r="1.2"/><circle cx="9" cy="18" r="1.2"/><circle cx="15" cy="6" r="1.2"/><circle cx="15" cy="12" r="1.2"/><circle cx="15" cy="18" r="1.2"/>',
    check: '<path d="m5 12 5 5 9-10"/>',
    alert: '<path d="M12 3 2 20h20z"/><path d="M12 10v5M12 18h.01"/>',
    send: '<path d="m22 2-11 11M22 2l-7 20-4-9-9-4z"/>',
    layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
    target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/>',
    lightbulb: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/>',
    more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
    redo: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
  };
  SP.icon = (n, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ''}</svg>`;
  const icon = SP.icon;

  SP.md = (src) => {
    const inline = (t) => t.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*\w])\*(?!\s)([^*]+?)\*(?!\w)/g, '$1<em>$2</em>').replace(/`([^`]+)`/g, '<code>$1</code>');
    const lines = esc(src || '').split('\n');
    let out = '', list = null;
    const close = () => { if (list) { out += `</${list}>`; list = null; } };
    for (const line of lines) {
      let m;
      if ((m = line.match(/^\s*[-*•]\s+(.*)/))) { if (list !== 'ul') { close(); out += '<ul>'; list = 'ul'; } out += `<li>${inline(m[1])}</li>`; }
      else if ((m = line.match(/^\s*\d+[.)]\s+(.*)/))) { if (list !== 'ol') { close(); out += '<ol>'; list = 'ol'; } out += `<li>${inline(m[1])}</li>`; }
      else if ((m = line.match(/^#{1,4}\s+(.*)/))) { close(); out += `<p><strong>${inline(m[1])}</strong></p>`; }
      else if (!line.trim()) close();
      else { close(); out += `<p>${inline(line)}</p>`; }
    }
    close();
    return `<div class="prose" dir="auto">${out}</div>`;
  };

  SP.ring = (pct, size = 96, stroke = 9, label = '', sub = '') => {
    const r = (size - stroke) / 2, c = 2 * Math.PI * r, off = c * (1 - Math.min(100, Math.max(0, pct)) / 100);
    return `<div class="ring" style="width:${size}px;height:${size}px"><svg width="${size}" height="${size}"><circle class="trk" cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke-width="${stroke}"/><circle class="val" cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke-width="${stroke}" stroke-dasharray="${c}" stroke-dashoffset="${off}"/></svg><div class="lbl"><b>${label}</b>${sub ? `<span class="tiny muted">${sub}</span>` : ''}</div></div>`;
  };
  SP.bar = (pct, cls = '') => `<div class="bar ${cls}" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct}%"></i></div>`;
  SP.skeleton = (n = 3) => `<div class="col" style="gap:14px">${Array.from({ length: n }, () => '<div class="skeleton" style="height:84px"></div>').join('')}</div>`;
  SP.empty = (ic, title, text, btn = '') => `<div class="empty"><div class="big">${icon(ic)}</div><h3>${title}</h3><p>${text}</p>${btn ? `<div style="margin-top:16px">${btn}</div>` : ''}</div>`;

  /* ---------- API ---------- */
  SP.api = async (path, { method = 'GET', json, form } = {}) => {
    const headers = { 'X-Requested-With': 'StudyPlanner', 'X-Client-Date': SP.iso() };
    let body;
    if (json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
    if (form) body = form;
    let res;
    try { res = await fetch('/api' + path, { method, headers, body, credentials: 'same-origin' }); }
    catch (e) { throw new Error('Cannot reach the server. Check your connection and try again.'); }
    let data = null;
    try { data = await res.json(); } catch (e) { /* non-json */ }
    if (res.status === 401 && SP.state.user) { SP.state.user = null; SP.showAuth(); throw new Error('Your session expired. Please sign in again.'); }
    if (!res.ok) { const err = new Error((data && data.error) || `Request failed (${res.status}).`); err.code = data && data.code; err.status = res.status; throw err; }
    return data;
  };

  /* ---------- toast / modal ---------- */
  SP.toast = (msg, type = '') => {
    const t = document.createElement('div');
    t.className = 'toast ' + type;
    t.setAttribute('role', 'status');
    t.textContent = msg;
    SP.$('#toasts').appendChild(t);
    setTimeout(() => t.remove(), type === 'err' ? 6500 : 3200);
  };
  SP.fail = (e) => SP.toast(e.message || 'Something went wrong.', 'err');

  SP.modal = ({ title, body, submit = 'Save', cancel = 'Cancel', onSubmit, wide = false, danger = false, foot = true, onOpen }) => {
    const wrap = document.createElement('div');
    wrap.className = 'modal-wrap';
    wrap.innerHTML = `<form class="modal ${wide ? 'wide' : ''}" novalidate role="dialog" aria-modal="true" aria-label="${esc(title)}"><h2>${esc(title)}</h2><div class="modal-body">${body}</div><div class="err" data-err style="margin-top:8px"></div>${foot ? `<div class="modal-foot"><button type="button" class="btn" data-act="close-modal">${esc(cancel)}</button>${onSubmit ? `<button class="btn ${danger ? 'danger solid' : 'primary'}" type="submit">${esc(submit)}</button>` : ''}</div>` : ''}</form>`;
    document.body.appendChild(wrap);
    const form = wrap.querySelector('form');
    const close = () => wrap.remove();
    wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) close(); });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!onSubmit) return;
      const btn = form.querySelector('button[type=submit]');
      btn.disabled = true;
      try { const r = await onSubmit(form, new FormData(form), close); if (r !== false) close(); }
      catch (err) { form.querySelector('[data-err]').textContent = err.message; }
      finally { btn.disabled = false; }
    });
    const first = form.querySelector('input:not([type=hidden]),textarea,select');
    if (first) setTimeout(() => first.focus(), 30);
    if (onOpen) onOpen(form, close);
    return { wrap, form, close };
  };
  SP.confirm = (msg, { label = 'Delete', danger = true, title = 'Are you sure?' } = {}) => new Promise((resolve) => {
    let done = false;
    const m = SP.modal({ title, body: `<p class="muted">${esc(msg)}</p>`, submit: label, danger, onSubmit: async () => { done = true; resolve(true); } });
    const obs = new MutationObserver(() => { if (!document.body.contains(m.wrap)) { obs.disconnect(); if (!done) resolve(false); } });
    obs.observe(document.body, { childList: true });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { const m = SP.$$('.modal-wrap'); if (m.length) m[m.length - 1].remove(); else document.body.classList.remove('nav-open'); }
  });

  /* ---------- events ---------- */
  SP.actions['close-modal'] = (el) => el.closest('.modal-wrap').remove();
  document.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const fn = SP.actions[el.dataset.act];
    if (!fn) return;
    if (el.tagName === 'A' && el.getAttribute('href') === '#') e.preventDefault();
    try { await fn(el, e); } catch (err) { SP.fail(err); }
  });
  document.addEventListener('submit', async (e) => {
    const f = e.target.closest('[data-form]');
    if (!f) return;
    e.preventDefault();
    const fn = SP.forms[f.dataset.form];
    if (!fn) return;
    const btn = f.querySelector('button[type=submit]');
    if (btn) btn.disabled = true;
    try { await fn(f, e); } catch (err) { const box = f.querySelector('[data-err]'); if (box) box.textContent = err.message; else SP.fail(err); }
    finally { if (btn) btn.disabled = false; }
  });

  /* ---------- theme ---------- */
  SP.applyTheme = (t) => {
    try { localStorage.setItem('theme', t); } catch (e) { /* ignore */ }
    const dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  };
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if ((localStorage.getItem('theme') || 'system') === 'system') SP.applyTheme('system'); });
  SP.actions['toggle-theme'] = async () => {
    const dark = document.documentElement.dataset.theme === 'dark';
    const next = dark ? 'light' : 'dark';
    SP.applyTheme(next);
    SP.state.user.settings.theme = next;
    SP.api('/me', { method: 'PATCH', json: { settings: { theme: next } } }).catch(() => {});
    SP.renderNavFoot();
  };

  /* ---------- guides ---------- */
  SP.guide = () => SP.state.guides.find((g) => g.id === SP.state.guideId) || null;
  SP.loadGuides = async () => {
    const d = await SP.api('/guides');
    SP.state.guides = d.guides;
    let id = +localStorage.getItem('guideId') || null;
    if (!d.guides.find((g) => g.id === id)) id = (d.guides.find((g) => g.status === 'ready') || d.guides[0] || {}).id || null;
    SP.state.guideId = id;
    if (id) localStorage.setItem('guideId', id);
  };
  SP.setGuide = (id) => { SP.state.guideId = id; localStorage.setItem('guideId', id); };
  SP.needGuide = () => {
    const g = SP.guide();
    if (!g) return SP.empty('upload', 'Upload your first study guide', 'The AI will turn it into a checklist, a calendar, explanations and quizzes.', '<a class="btn primary" href="#/upload">' + icon('upload') + 'Upload study guide</a>');
    if (g.status === 'analyzing') return SP.empty('sparkles', 'Still analyzing…', 'Your study guide is being analyzed by AI.', '<a class="btn primary" href="#/upload/' + g.id + '">See progress</a>');
    if (g.status === 'error') return SP.empty('alert', 'This guide could not be analyzed', esc(g.error || ''), '<a class="btn primary" href="#/upload/' + g.id + '">Open</a>');
    return null;
  };

  /* ---------- router / shell ---------- */
  const NAV = [
    ['dashboard', 'Dashboard', 'dashboard'], ['guides', 'My Study Guides', 'book'], ['checklist', 'Checklist', 'checklist'], ['calendar', 'Calendar', 'calendar'],
    ['explain', 'AI Explanations', 'sparkles'], ['quizzes', 'Quizzes', 'quiz'], ['assistant', 'AI Assistant', 'chat'], ['progress', 'Progress', 'chart'], ['settings', 'Settings', 'settings'],
  ];
  const route = () => {
    const h = (location.hash || '#/dashboard').replace(/^#\/?/, '');
    const [name, ...params] = h.split('?')[0].split('/');
    return { name: name || 'dashboard', params, query: new URLSearchParams(h.split('?')[1] || '') };
  };
  SP.route = route;

  SP.renderShell = () => {
    const u = SP.state.user;
    SP.$('#app').innerHTML = `
      <div class="shell">
        <aside class="sidebar" id="sidebar">
          <div class="brand"><div class="logo">${icon('check')}</div><span>StudyPlanner</span></div>
          <div class="guide-switch" id="guide-switch"></div>
          <nav class="nav" id="nav" aria-label="Main"></nav>
          <div class="side-foot" id="side-foot"></div>
        </aside>
        <div class="scrim" data-act="close-nav"></div>
        <div class="main">
          <div class="topbar"><button class="btn icon ghost" data-act="open-nav" aria-label="Open menu">${icon('menu')}</button><div class="brand" style="padding:0"><div class="logo" style="width:26px;height:26px">${icon('check')}</div>StudyPlanner</div></div>
          <main id="view" class="view" tabindex="-1"></main>
        </div>
      </div>`;
    SP.renderNav(); SP.renderNavFoot(); SP.renderGuideSwitch();
  };
  SP.actions['open-nav'] = () => document.body.classList.add('nav-open');
  SP.actions['close-nav'] = () => document.body.classList.remove('nav-open');
  SP.renderNav = () => {
    const cur = route().name;
    const el = SP.$('#nav'); if (!el) return;
    el.innerHTML = NAV.map(([k, label, ic]) => `<a href="#/${k}" class="${cur === k || (k === 'guides' && cur === 'upload') ? 'active' : ''}">${icon(ic)}<span>${label}</span><span class="badge hidden" data-badge="${k}"></span></a>`).join('');
  };
  SP.renderNavFoot = () => {
    const u = SP.state.user; const el = SP.$('#side-foot'); if (!el || !u) return;
    const dark = document.documentElement.dataset.theme === 'dark';
    el.innerHTML = `<button class="btn ghost block" style="justify-content:flex-start" data-act="toggle-theme">${icon(dark ? 'sun' : 'moon')}${dark ? 'Light mode' : 'Dark mode'}</button>
      <div class="user-chip"><div class="avatar">${esc((u.name || '?')[0].toUpperCase())}</div><div class="grow"><div style="font-weight:600;font-size:13.5px;overflow:hidden;text-overflow:ellipsis" dir="auto">${esc(u.name)}</div><div class="tiny faint" style="overflow:hidden;text-overflow:ellipsis">${esc(u.email)}</div></div><button class="btn icon ghost" data-act="logout" aria-label="Sign out" title="Sign out">${icon('logout')}</button></div>`;
  };
  SP.renderGuideSwitch = () => {
    const el = SP.$('#guide-switch'); if (!el) return;
    const gs = SP.state.guides;
    el.innerHTML = gs.length ? `<select id="guide-select" aria-label="Active study guide">${gs.map((g) => `<option value="${g.id}" ${g.id === SP.state.guideId ? 'selected' : ''}>${esc(g.title)}</option>`).join('')}</select>` : '<div class="small muted" style="padding:0 6px">No study guide yet</div>';
  };
  document.addEventListener('change', (e) => {
    if (e.target.id === 'guide-select') { SP.setGuide(+e.target.value); SP.render(); }
  });
  SP.actions.logout = async () => { await SP.api('/auth/logout', { method: 'POST' }); SP.state.user = null; SP.state.guides = []; SP.showAuth(); };

  SP.render = async () => {
    if (!SP.state.user) return;
    SP.cleanup.splice(0).forEach((f) => { try { f(); } catch (e) { /* ignore */ } });
    document.body.classList.remove('nav-open');
    const tok = ++SP.token;
    const r = route();
    SP.renderNav();
    let name = r.name;
    if (!SP.views[name]) name = 'dashboard';
    const view = SP.$('#view');
    if (!view) return;
    view.innerHTML = SP.skeleton(3);
    try {
      const out = await SP.views[name](r, tok);
      if (tok !== SP.token || out === undefined) return;
      const html = typeof out === 'string' ? out : out.html;
      view.innerHTML = html;
      view.style.animation = 'none'; void view.offsetWidth; view.style.animation = '';
      window.scrollTo(0, 0);
      if (out.after) out.after(view);
    } catch (e) {
      if (tok !== SP.token) return;
      view.innerHTML = SP.empty('alert', 'Something went wrong', esc(e.message), '<button class="btn" data-act="reload-view">Try again</button>');
    }
  };
  SP.actions['reload-view'] = () => SP.render();
  SP.refresh = async () => { await SP.loadGuides(); SP.renderGuideSwitch(); };
  window.addEventListener('hashchange', SP.render);

  /* ---------- auth ---------- */
  SP.showAuth = (mode = 'login') => {
    document.body.classList.remove('nav-open');
    SP.$('#app').innerHTML = `
      <div class="auth"><div class="card auth-card">
        <div class="brand"><div class="logo">${icon('check')}</div><span>StudyPlanner</span></div>
        <h1 style="font-size:22px;margin-bottom:4px">${mode === 'login' ? 'Welcome back' : 'Create your account'}</h1>
        <p class="muted small" style="margin-bottom:20px">${mode === 'login' ? 'Sign in to continue studying.' : 'Turn any study guide into a personal study plan.'}</p>
        <form class="form" data-form="auth" data-mode="${mode}" novalidate>
          ${mode === 'register' ? '<label class="field">Name<input type="text" name="name" autocomplete="name" required></label>' : ''}
          <label class="field">Email<input type="email" name="email" autocomplete="email" required></label>
          <label class="field">Password<input type="password" name="password" autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}" ${mode === 'register' ? 'minlength="8" placeholder="At least 8 characters"' : ''} required></label>
          <div class="err" data-err></div>
          <button class="btn primary lg block" type="submit">${mode === 'login' ? 'Sign in' : 'Create account'}</button>
        </form>
        <p class="small muted" style="text-align:center;margin-top:16px">${mode === 'login' ? "New here? <a href='#' data-act='auth-mode' data-mode='register'>Create an account</a>" : "Already have an account? <a href='#' data-act='auth-mode' data-mode='login'>Sign in</a>"}</p>
      </div></div>`;
  };
  SP.actions['auth-mode'] = (el) => SP.showAuth(el.dataset.mode);
  SP.forms.auth = async (f) => {
    const mode = f.dataset.mode;
    const fd = Object.fromEntries(new FormData(f));
    const d = await SP.api(mode === 'login' ? '/auth/login' : '/auth/register', { method: 'POST', json: fd });
    await SP.start(d.user);
  };
  SP.start = async (user) => {
    SP.state.user = user;
    SP.applyTheme(user.settings.theme || 'system');
    const me = await SP.api('/me'); SP.state.ai = me.ai;
    await SP.loadGuides();
    SP.renderShell();
    if (!location.hash) location.hash = '#/dashboard';
    SP.render();
  };
})();
