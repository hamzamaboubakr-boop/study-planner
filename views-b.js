/* Views: calendar, AI explanations. */
(function () {
  'use strict';
  const { esc, icon, api, $, $$ } = SP;
  const gid = () => SP.state.guideId;

  /* ================= Calendar ================= */
  const cal = { view: sessionStorage.getItem('calView') || 'month', date: SP.iso() };
  let events = [], exams = [], subjects = [];

  // settings store Python weekdays (Mon=0..Sun=6); JS getDay() is Sun=0..Sat=6
  const jsWs = () => (((SP.state.user.settings.week_start ?? 0) + 1) % 7);
  const range = () => {
    const d = SP.parse(cal.date), ws = jsWs();
    if (cal.view === 'day') return [d, d];
    if (cal.view === 'week') { const off = (d.getDay() - ws + 7) % 7; const s = SP.addDays(d, -off); return [s, SP.addDays(s, 6)]; }
    const first = new Date(d.getFullYear(), d.getMonth(), 1), last = new Date(d.getFullYear(), d.getMonth() + 1, 0);
    const off = (first.getDay() - ws + 7) % 7;
    const s = SP.addDays(first, -off);
    const total = Math.ceil((off + last.getDate()) / 7) * 7;
    return [s, SP.addDays(s, total - 1)];
  };
  const dayEvents = (iso) => events.filter((e) => e.date === iso);
  const dayExams = (iso) => exams.filter((e) => e.date === iso);

  async function loadCal() {
    const [a, b] = range();
    const [ev, ex] = await Promise.all([api(`/guides/${gid()}/events?from=${SP.iso(a)}&to=${SP.iso(b)}`), api(`/guides/${gid()}/exams`)]);
    events = ev.events; exams = ex.exams;
  }
  const evBtn = (e, big) => `<button class="ev ${e.kind} ${e.status === 'done' ? 'done' : ''} ${big ? 'big' : ''}" draggable="true" data-act="ev-open" data-id="${e.id}" title="${esc(e.title)} · ${SP.dur(e.duration)}"><span dir="auto">${esc(e.title)}</span>${big ? `<span class="tiny" style="opacity:.8">${SP.dur(e.duration)}</span>` : ''}</button>`;
  const examBtn = (e) => `<div class="ev exam" title="${esc(e.title)}"><span dir="auto">🎓 ${esc(e.title)}</span></div>`;

  function body() {
    const [a, b] = range(), today = SP.iso(), ws = jsWs();
    const dows = Array.from({ length: 7 }, (_, i) => SP.fmt(SP.addDays(new Date(2023, 0, 1 + ((ws + i) % 7)), 0), { weekday: 'short' }));
    if (cal.view === 'month') {
      const cur = SP.parse(cal.date).getMonth();
      let cells = '';
      for (let d = new Date(a); d <= b; d = SP.addDays(d, 1)) {
        const iso = SP.iso(d), evs = dayEvents(iso), ex = dayExams(iso), shown = evs.slice(0, 3);
        cells += `<div class="cell ${d.getMonth() !== cur ? 'out' : ''} ${iso === today ? 'today' : ''}" data-date="${iso}"><button class="dnum" data-act="cal-day" data-date="${iso}" aria-label="${SP.fmt(d, { dateStyle: 'full' })}">${d.getDate()}</button><div class="evs col" style="gap:3px">${ex.map(examBtn).join('')}${shown.map((e) => evBtn(e)).join('')}</div>${evs.length > 3 ? `<button class="more" data-act="cal-day" data-date="${iso}">+${evs.length - 3} more</button>` : ''}</div>`;
      }
      return `<div class="month">${dows.map((x) => `<div class="dow">${x}</div>`).join('')}${cells}</div>`;
    }
    if (cal.view === 'week') {
      let cols = '';
      for (let d = new Date(a); d <= b; d = SP.addDays(d, 1)) {
        const iso = SP.iso(d), evs = dayEvents(iso), mins = evs.reduce((s, e) => s + e.duration, 0);
        cols += `<div class="wcol ${iso === today ? 'today' : ''}" data-date="${iso}"><div class="whead"><div><div class="tiny muted" style="text-transform:uppercase;font-weight:650">${SP.fmt(d, { weekday: 'short' })}</div><b>${d.getDate()}</b></div><span class="tiny muted">${mins ? SP.dur(mins) : ''}</span></div>${dayExams(iso).map(examBtn).join('')}${evs.map((e) => evBtn(e, true)).join('') || '<span class="tiny faint">—</span>'}<button class="btn sm ghost" style="margin-top:auto" data-act="ev-new" data-date="${iso}">${icon('plus')}Add</button></div>`;
      }
      return `<div class="week">${cols}</div>`;
    }
    const iso = cal.date, evs = dayEvents(iso);
    return `<div class="daylist" data-date="${iso}">${dayExams(iso).map((e) => `<div class="banner" style="background:var(--rose-soft);color:var(--rose)">🎓 ${esc(e.title)}</div>`).join('')}
      ${evs.map((e) => `<div class="devent ${e.status === 'done' ? 'done' : ''}"><input type="checkbox" class="cb" data-act="ev-toggle-cal" data-id="${e.id}" ${e.status === 'done' ? 'checked' : ''} aria-label="Done"><div class="grow"><div class="title" style="font-weight:600" dir="auto">${esc(e.title)}</div><div class="tiny muted">${SP.dur(e.duration)}</div></div><span class="kind ${e.kind}">${e.kind}</span>${e.topic_id ? `<a class="explain-btn" href="#/explain/${e.topic_id}">${icon('sparkles')}Explain</a>` : ''}<button class="btn icon sm ghost" data-act="ev-open" data-id="${e.id}" aria-label="Edit">${icon('pencil')}</button></div>`).join('') || SP.empty('calendar', 'Free day', 'No sessions planned.')}
      <button class="btn" data-act="ev-new" data-date="${iso}">${icon('plus')}Add session</button></div>`;
  }
  const title = () => {
    const d = SP.parse(cal.date), [a, b] = range();
    if (cal.view === 'month') return SP.fmt(d, { month: 'long', year: 'numeric' });
    if (cal.view === 'day') return SP.fmt(d, { weekday: 'long', day: 'numeric', month: 'long' });
    return `${SP.fmt(a, { day: 'numeric', month: 'short' })} – ${SP.fmt(b, { day: 'numeric', month: 'short', year: 'numeric' })}`;
  };
  async function redraw() { await loadCal(); const el = $('#cal-body'); if (el) { el.innerHTML = body(); $('#cal-title').textContent = title(); $$('#cal-seg button').forEach((b) => b.classList.toggle('on', b.dataset.v === cal.view)); } }

  SP.views.calendar = async () => {
    const need = SP.needGuide();
    if (need) return `<div class="page-head"><div><h1>Calendar</h1></div></div><div class="card">${need}</div>`;
    const tree = await api(`/guides/${gid()}/tree`); subjects = tree.tree.subjects;
    await loadCal();
    const missed = (await api(`/guides/${gid()}/missed`)).missed;
    const s = SP.state.user.settings;
    const nextExams = exams.filter((e) => e.date >= SP.iso());
    return {
      html: `<div class="page-head"><div><h1>Calendar</h1><p>Your AI-built study schedule. Drag sessions to move them.</p></div>
        <div class="row wrap"><button class="btn" data-act="exams-modal">${icon('target')}Exams & availability</button><button class="btn primary" data-act="gen-schedule">${icon('sparkles')}${events.length || nextExams.length ? 'Regenerate schedule' : 'Generate schedule'}</button></div></div>
        ${missed.length ? `<div class="banner">${icon('alert')}<span>You missed ${SP.plural(missed.length, 'session')}. Want the AI to reorganize what's left?</span><button class="btn sm end" data-act="reorg">Reorganize schedule</button></div>` : ''}
        ${!nextExams.length ? `<div class="banner info">${icon('lightbulb')}<span>Add your exam dates so revision and practice tests land before them.</span><button class="btn sm end" data-act="exams-modal">Add exam</button></div>` : ''}
        <div class="cal-bar"><div class="row" style="gap:4px"><button class="btn icon" data-act="cal-nav" data-d="-1" aria-label="Previous">${icon('left')}</button><button class="btn icon" data-act="cal-nav" data-d="1" aria-label="Next">${icon('right')}</button></div>
          <button class="btn sm" data-act="cal-today">Today</button><div class="cal-title" id="cal-title">${title()}</div>
          <div class="seg end" id="cal-seg">${['month', 'week', 'day'].map((v) => `<button data-v="${v}" data-act="cal-view" class="${cal.view === v ? 'on' : ''}">${v[0].toUpperCase() + v.slice(1)}</button>`).join('')}</div></div>
        <div id="cal-body">${body()}</div>
        <div class="legend" style="margin-top:14px"><span><i style="background:var(--accent)"></i>Study</span><span><i style="background:var(--amber)"></i>Revision</span><span><i style="background:var(--rose)"></i>Practice test / exam</span><span><i style="background:var(--faint)"></i>Custom</span></div>`,
      after: () => bindCalDrag(),
    };
  };
  SP.actions['cal-nav'] = async (el) => {
    const d = SP.parse(cal.date), n = +el.dataset.d;
    cal.date = SP.iso(cal.view === 'month' ? new Date(d.getFullYear(), d.getMonth() + n, 1) : SP.addDays(d, n * (cal.view === 'week' ? 7 : 1)));
    await redraw();
  };
  SP.actions['cal-today'] = async () => { cal.date = SP.iso(); await redraw(); };
  SP.actions['cal-view'] = async (el) => { cal.view = el.dataset.v; sessionStorage.setItem('calView', cal.view); await redraw(); };
  SP.actions['cal-day'] = async (el) => { cal.date = el.dataset.date; cal.view = 'day'; sessionStorage.setItem('calView', 'day'); await redraw(); };

  function bindCalDrag() {
    const root = $('#cal-body'); if (!root) return;
    let dragId = null;
    root.addEventListener('dragstart', (e) => { const b = e.target.closest('.ev[data-id]'); if (!b) return; dragId = +b.dataset.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(dragId)); });
    root.addEventListener('dragend', () => { dragId = null; $$('.drop', root).forEach((x) => x.classList.remove('drop')); });
    root.addEventListener('dragover', (e) => { const c = e.target.closest('[data-date]'); if (!c || !dragId) return; e.preventDefault(); $$('.drop', root).forEach((x) => x !== c && x.classList.remove('drop')); c.classList.add('drop'); });
    root.addEventListener('drop', async (e) => {
      const c = e.target.closest('[data-date]'); if (!c || !dragId) return; e.preventDefault();
      const ev = events.find((x) => x.id === dragId);
      if (!ev || ev.date === c.dataset.date) return;
      try { await api(`/events/${dragId}`, { method: 'PATCH', json: { date: c.dataset.date } }); SP.toast('Session moved', 'ok'); await redraw(); } catch (err) { SP.fail(err); }
    });
  }

  SP.actions['ev-toggle-cal'] = async (el) => { await api(`/events/${el.dataset.id}/complete`, { method: 'POST', json: { done: el.checked } }); await redraw(); };
  SP.actions['ev-open'] = (el) => {
    const e = events.find((x) => x.id === +el.dataset.id); if (!e) return;
    SP.modal({ title: 'Study session', wide: false, submit: 'Save',
      body: `<div class="form"><label class="field">Title<input type="text" name="title" value="${esc(e.title)}" maxlength="200" required></label>
        <div class="form-row"><label class="field">Date<input type="date" name="date" value="${e.date}" required></label><label class="field">Duration (min)<input type="number" name="duration" min="5" max="240" step="5" value="${e.duration}"></label></div>
        <label class="field">Notes<textarea name="notes" maxlength="1000">${esc(e.notes || '')}</textarea></label>
        <div class="row wrap">${e.topic_id ? `<a class="explain-btn" href="#/explain/${e.topic_id}" data-act="close-modal">${icon('sparkles')}Explain with AI</a>` : ''}<button type="button" class="btn sm" data-act="ev-done-modal" data-id="${e.id}" data-done="${e.status === 'done' ? 0 : 1}">${icon('check')}${e.status === 'done' ? 'Mark as not done' : 'Mark as done'}</button><button type="button" class="btn sm danger ghost end" data-act="ev-del" data-id="${e.id}">${icon('trash')}Delete</button></div></div>`,
      onSubmit: async (f, fd) => { await api(`/events/${e.id}`, { method: 'PATCH', json: { title: fd.get('title'), date: fd.get('date'), duration: +fd.get('duration'), notes: fd.get('notes') } }); await redraw(); } });
  };
  SP.actions['ev-done-modal'] = async (el) => { await api(`/events/${el.dataset.id}/complete`, { method: 'POST', json: { done: el.dataset.done === '1' } }); el.closest('.modal-wrap').remove(); await redraw(); };
  SP.actions['ev-del'] = async (el) => { await api(`/events/${el.dataset.id}`, { method: 'DELETE' }); el.closest('.modal-wrap').remove(); await redraw(); };
  SP.actions['ev-new'] = (el) => {
    const topics = subjects.flatMap((s) => s.chapters.flatMap((c) => c.lessons.flatMap((l) => l.topics)));
    SP.modal({ title: 'Add session',
      body: `<div class="form"><label class="field">Title<input type="text" name="title" maxlength="200" required></label>
        <div class="form-row"><label class="field">Date<input type="date" name="date" value="${el.dataset.date || SP.iso()}" required></label><label class="field">Duration (min)<input type="number" name="duration" min="5" max="240" step="5" value="30"></label></div>
        <label class="field">Related topic (optional)<select name="topic_id"><option value="">None</option>${topics.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select></label></div>`,
      onSubmit: async (f, fd) => { await api(`/guides/${gid()}/events`, { method: 'POST', json: { title: fd.get('title'), date: fd.get('date'), duration: +fd.get('duration'), topic_id: fd.get('topic_id') ? +fd.get('topic_id') : null, kind: fd.get('topic_id') ? 'study' : 'custom' } }); await redraw(); } });
  };

  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  SP.actions['exams-modal'] = async () => {
    const s = SP.state.user.settings, ex = (await api(`/guides/${gid()}/exams`)).exams;
    const sel = new Set(s.study_days);
    const rows = () => ex.map((e) => `<div class="row" style="padding:8px 0;border-bottom:1px solid var(--border)"><div class="grow"><b dir="auto">${esc(e.title)}</b><div class="tiny muted">${SP.fmt(e.date, { dateStyle: 'medium' })}${e.subject_name ? ' · ' + esc(e.subject_name) : ' · all subjects'}</div></div><button type="button" class="btn icon sm ghost" data-act="exam-del" data-id="${e.id}" aria-label="Delete exam">${icon('trash')}</button></div>`).join('') || '<p class="muted small">No exams yet.</p>';
    const m = SP.modal({ title: 'Exams & availability', wide: true, submit: 'Save availability',
      body: `<h3 style="margin-bottom:8px">Exams</h3><div id="exam-list">${rows()}</div>
        <div class="form-row" style="margin:12px 0 4px"><label class="field">Exam name<input type="text" id="ex-title" placeholder="e.g. Biology final" maxlength="150"></label><label class="field">Date<input type="date" id="ex-date" min="${SP.iso()}"></label></div>
        <div class="row wrap"><label class="field grow" style="min-width:180px">Covers<select id="ex-subject"><option value="">All subjects</option>${subjects.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select></label><button type="button" class="btn" style="align-self:flex-end" data-act="exam-add">${icon('plus')}Add exam</button></div>
        <hr style="border:0;border-top:1px solid var(--border);margin:18px 0">
        <h3 style="margin-bottom:8px">Availability</h3>
        <div class="col"><div><div class="small muted" style="margin-bottom:6px;font-weight:550">Days I can study</div><div class="chips" id="days">${DAYS.map((d, i) => `<button type="button" class="chip-btn ${sel.has(i) ? 'on' : ''}" data-act="toggle-day" data-i="${i}">${d}</button>`).join('')}</div></div>
        <div class="form-row"><label class="field">Hours available per day<input type="number" name="hours" min="0.5" max="16" step="0.5" value="${s.hours_per_day}"></label><label class="field">Preferred session length (min)<input type="number" name="session" min="15" max="180" step="5" value="${s.session_minutes}"></label></div></div>
        <p class="tiny muted" style="margin-top:10px">After saving, press “Regenerate schedule” to apply your changes.</p>`,
      onSubmit: async (f, fd) => {
        const days = $$('#days .on', f).map((b) => +b.dataset.i);
        if (!days.length) throw new Error('Choose at least one study day.');
        const d = await api('/me', { method: 'PATCH', json: { settings: { study_days: days, hours_per_day: +fd.get('hours'), session_minutes: +fd.get('session') } } });
        SP.state.user = d.user; await redraw();
        SP.toast('Availability saved. Regenerate the schedule to apply it.', 'ok');
      } });
    m.form.__ex = ex; m.form.__rows = rows;
  };
  SP.actions['toggle-day'] = (el) => el.classList.toggle('on');
  SP.actions['exam-add'] = async (el) => {
    const f = el.closest('form'), t = $('#ex-title', f).value.trim(), d = $('#ex-date', f).value, s = $('#ex-subject', f).value;
    if (!t || !d) throw new Error('Enter the exam name and date.');
    await api(`/guides/${gid()}/exams`, { method: 'POST', json: { title: t, date: d, subject_id: s ? +s : null } });
    $('#ex-title', f).value = ''; $('#ex-date', f).value = '';
    await refreshExamList(f); await redraw();
  };
  SP.actions['exam-del'] = async (el) => { await api(`/exams/${el.dataset.id}`, { method: 'DELETE' }); await refreshExamList(el.closest('form')); await redraw(); };
  async function refreshExamList(f) {
    const ex = (await api(`/guides/${gid()}/exams`)).exams;
    $('#exam-list', f).innerHTML = ex.map((e) => `<div class="row" style="padding:8px 0;border-bottom:1px solid var(--border)"><div class="grow"><b dir="auto">${esc(e.title)}</b><div class="tiny muted">${SP.fmt(e.date, { dateStyle: 'medium' })}${e.subject_name ? ' · ' + esc(e.subject_name) : ' · all subjects'}</div></div><button type="button" class="btn icon sm ghost" data-act="exam-del" data-id="${e.id}" aria-label="Delete exam">${icon('trash')}</button></div>`).join('') || '<p class="muted small">No exams yet.</p>';
  }

  SP.actions['gen-schedule'] = async (el) => {
    const has = events.some((e) => e.status === 'pending');
    if (has && !(await SP.confirm('This replaces all AI-planned pending sessions from today on. Sessions you added yourself and completed sessions are kept.', { label: 'Regenerate', danger: false, title: 'Regenerate schedule?' }))) return;
    el.disabled = true; const old = el.innerHTML; el.innerHTML = '<span class="spinner sm"></span> Planning…';
    try { const r = await api(`/guides/${gid()}/schedule`, { method: 'POST' }); showScheduleResult(r); SP.render(); }
    finally { el.disabled = false; el.innerHTML = old; }
  };
  function showScheduleResult(r) {
    if (r.warnings && r.warnings.length) SP.modal({ title: 'Schedule created — with notes', foot: true, cancel: 'OK', body: `<p class="muted" style="margin-bottom:10px">${SP.plural(r.created, 'session')} planned.</p><ul class="points warn">${r.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` });
    else SP.toast(`${SP.plural(r.created, 'session')} planned`, 'ok');
  }
  SP.actions.reorg = async (el) => {
    if (!(await SP.confirm('Missed sessions will be dropped and everything still to learn will be re-planned from today, keeping your exam dates.', { label: 'Reorganize', danger: false, title: 'Reorganize schedule?' }))) return;
    const r = await api(`/guides/${gid()}/schedule`, { method: 'POST' });
    showScheduleResult(r); SP.render();
  };

  /* ================= AI Explanations ================= */
  let exState = { level: 'normal', topic: null, tree: null, editing: false, data: {}, loading: false };
  const LEVELS = [['easy', 'Easy', 'Like I’m a beginner'], ['normal', 'Normal', 'School level'], ['detailed', 'Detailed', 'Thorough']];

  SP.views.explain = async (r) => {
    const need = SP.needGuide();
    if (need) return `<div class="page-head"><div><h1>AI Explanations</h1></div></div><div class="card">${need}</div>`;
    const { tree } = await api(`/guides/${gid()}/tree`);
    exState.tree = tree; exState.editing = false;
    const all = tree.subjects.flatMap((s) => s.chapters.flatMap((c) => c.lessons.flatMap((l) => l.topics)));
    const want = +r.params[0] || exState.topic;
    exState.topic = (all.find((t) => t.id === want) || all[0] || {}).id || null;
    if (!exState.topic) return `<div class="page-head"><div><h1>AI Explanations</h1></div></div><div class="card">${SP.empty('sparkles', 'No topics yet', 'Add a task in the checklist first.')}</div>`;
    return {
      html: `<div class="page-head"><div><h1>AI Explanations</h1><p>Explained from your own study guide — at the level you choose.</p></div></div>
      <div class="explain-layout"><aside class="card topic-pick" id="picker">${pickerHtml()}</aside><section id="ex-main"></section></div>`,
      after: () => loadExplanation(),
    };
  };
  function pickerHtml() {
    return exState.tree.subjects.map((s) => `<div class="pick-sub" dir="auto">${esc(s.name)}</div>` + s.chapters.flatMap((c) => c.lessons.flatMap((l) => l.topics)).map((t) => `<button class="pick-item ${t.id === exState.topic ? 'on' : ''}" data-act="pick-topic" data-id="${t.id}"><span class="dot ${t.difficulty}"></span><span dir="auto" style="min-width:0">${esc(t.name)}</span>${t.completed ? icon('check', 'ck') : ''}</button>`).join('')).join('');
  }
  SP.actions['pick-topic'] = (el) => { exState.topic = +el.dataset.id; exState.editing = false; history.replaceState(null, '', '#/explain/' + exState.topic); $('#picker').innerHTML = pickerHtml(); loadExplanation(); };
  SP.actions['set-level'] = (el) => { exState.level = el.dataset.level; exState.editing = false; loadExplanation(); };

  const findT = (id) => exState.tree.subjects.flatMap((s) => s.chapters.flatMap((c) => c.lessons.flatMap((l) => l.topics))).find((t) => t.id === id);
  async function loadExplanation(opts = {}) {
    const main = $('#ex-main'); if (!main) return;
    const t = findT(exState.topic), tid = t.id, level = exState.level;
    main.innerHTML = headerHtml(t) + `<div class="col" style="gap:12px">${SP.skeleton(1)}</div>`;
    let ex = null;
    try {
      const saved = (await api(`/topics/${tid}/explanations`)).explanations;
      ex = saved[level] || null;
    } catch (e) { /* show empty state */ }
    if (tid !== exState.topic) return;
    if (!ex) {
      main.innerHTML = headerHtml(t) + `<div class="card">${SP.empty('sparkles', 'Explain with AI', `Get a ${level} explanation of “${esc(t.name)}” based on your study guide.`, `<button class="btn primary lg" data-act="gen-explain">${icon('sparkles')}Explain with AI</button>`)}</div>`;
      return;
    }
    exState.data = ex;
    main.innerHTML = headerHtml(t) + (exState.editing ? editHtml(ex.content) : contentHtml(ex));
  }
  function headerHtml(t) {
    return `<div class="card" style="margin-bottom:14px"><div class="row between wrap" style="align-items:flex-start"><div style="min-width:0"><h2 dir="auto" style="font-size:20px">${esc(t.name)}</h2>${t.summary ? `<p class="small muted" style="margin-top:4px" dir="auto">${esc(t.summary)}</p>` : ''}</div>
      <div class="row wrap"><label class="row small" style="gap:8px"><input type="checkbox" class="cb" data-act="ex-complete" data-id="${t.id}" ${t.completed ? 'checked' : ''}> Completed</label></div></div>
      <div class="row wrap between" style="margin-top:14px"><div class="seg" role="tablist">${LEVELS.map(([k, l, s]) => `<button role="tab" data-act="set-level" data-level="${k}" class="${exState.level === k ? 'on' : ''}" title="${s}">${l}</button>`).join('')}</div>
      <div class="row"><button class="btn sm" data-act="make-cards" data-id="${t.id}">${icon('layers')}Make flashcards</button><a class="btn sm" href="#/quizzes?topic=${t.id}">${icon('quiz')}Quiz me</a></div></div></div>`;
  }
  const sec = (ic, title, inner, cls = '') => `<div class="sec ${cls}"><h3>${icon(ic)}${title}</h3>${inner}</div>`;
  const list = (a, cls = '') => `<ul class="points ${cls}">${a.map((x) => `<li dir="auto">${esc(x)}</li>`).join('')}</ul>`;
  function contentHtml(ex) {
    const c = ex.content;
    return `<div class="row between" style="margin-bottom:10px"><span class="small muted">${ex.edited ? '✎ Edited by you' : 'AI-generated from your guide'}</span><div class="row"><button class="btn sm" data-act="edit-explain">${icon('pencil')}Edit</button><button class="btn sm" data-act="regen-explain">${icon('refresh')}Regenerate</button></div></div>
      ${c.simple ? sec('lightbulb', 'Simple explanation', SP.md(c.simple), 'hl') : ''}
      ${c.detailed ? sec('book', 'Detailed explanation', SP.md(c.detailed)) : ''}
      ${c.key_points.length ? sec('target', 'Important points to remember', list(c.key_points)) : ''}
      ${c.definitions.length ? sec('file', 'Definitions', c.definitions.map((d) => `<div class="def" dir="auto"><b>${esc(d.term)}</b> — ${esc(d.definition)}</div>`).join('')) : ''}
      ${c.examples.length ? sec('sparkles', 'Examples', list(c.examples)) : ''}
      ${c.steps.length ? sec('checklist', 'Step by step', list(c.steps, 'num')) : ''}
      ${c.common_mistakes.length ? sec('alert', 'Common mistakes', list(c.common_mistakes, 'warn')) : ''}
      ${c.summary ? sec('check', 'Short summary', SP.md(c.summary), 'hl') : ''}`;
  }
  const lines = (a) => (a || []).join('\n');
  function editHtml(c) {
    return `<form class="card form" data-form="save-explain"><div class="row between"><h3>Edit explanation</h3><span class="tiny muted">One item per line</span></div>
      <label class="field">Simple explanation<textarea name="simple">${esc(c.simple)}</textarea></label>
      <label class="field">Detailed explanation<textarea name="detailed" style="min-height:160px">${esc(c.detailed)}</textarea></label>
      <label class="field">Important points<textarea name="key_points">${esc(lines(c.key_points))}</textarea></label>
      <label class="field">Definitions (term: definition)<textarea name="definitions">${esc((c.definitions || []).map((d) => d.term + ': ' + d.definition).join('\n'))}</textarea></label>
      <label class="field">Examples<textarea name="examples">${esc(lines(c.examples))}</textarea></label>
      <label class="field">Steps<textarea name="steps">${esc(lines(c.steps))}</textarea></label>
      <label class="field">Common mistakes<textarea name="common_mistakes">${esc(lines(c.common_mistakes))}</textarea></label>
      <label class="field">Summary<textarea name="summary">${esc(c.summary)}</textarea></label>
      <div class="err" data-err></div><div class="row"><button class="btn primary" type="submit">Save changes</button><button class="btn" type="button" data-act="cancel-edit">Cancel</button></div></form>`;
  }
  SP.actions['edit-explain'] = () => { exState.editing = true; $('#ex-main').innerHTML = headerHtml(findT(exState.topic)) + editHtml(exState.data.content); };
  SP.actions['cancel-edit'] = () => { exState.editing = false; loadExplanation(); };
  SP.forms['save-explain'] = async (f) => {
    const L = (n) => f[n].value.split('\n').map((x) => x.trim()).filter(Boolean);
    const content = { simple: f.simple.value.trim(), detailed: f.detailed.value.trim(), summary: f.summary.value.trim(), key_points: L('key_points'), examples: L('examples'), steps: L('steps'), common_mistakes: L('common_mistakes'),
      definitions: L('definitions').map((x) => { const i = x.indexOf(':'); return i > 0 ? { term: x.slice(0, i).trim(), definition: x.slice(i + 1).trim() } : { term: x, definition: '' }; }) };
    await api(`/topics/${exState.topic}/explain`, { method: 'PUT', json: { level: exState.level, content } });
    exState.editing = false; SP.toast('Saved', 'ok'); loadExplanation();
  };
  async function generate(refresh, force) {
    const main = $('#ex-main'), t = findT(exState.topic);
    main.innerHTML = headerHtml(t) + `<div class="card analyze-card" style="margin-top:0"><div class="pulse">${icon('sparkles')}</div><h3>Reading your study guide…</h3><p class="muted small" style="margin-top:6px">Writing a ${exState.level} explanation of “${esc(t.name)}”.</p></div>`;
    try { await api(`/topics/${t.id}/explain`, { method: 'POST', json: { level: exState.level, refresh, force } }); }
    catch (e) {
      if (e.status === 409) { if (await SP.confirm(e.message, { label: 'Replace', danger: true, title: 'Replace your edits?' })) return generate(true, true); }
      else SP.fail(e);
    }
    loadExplanation();
  }
  SP.actions['gen-explain'] = () => generate(false);
  SP.actions['regen-explain'] = () => generate(true, false);
  SP.actions['ex-complete'] = async (el) => { await api(`/topics/${el.dataset.id}/toggle`, { method: 'POST', json: { completed: el.checked } }); findT(+el.dataset.id).completed = el.checked; $('#picker').innerHTML = pickerHtml(); };
  SP.actions['make-cards'] = async (el) => {
    el.disabled = true; const old = el.innerHTML; el.innerHTML = '<span class="spinner sm"></span> Creating…';
    try { const r = await api(`/topics/${el.dataset.id}/flashcards`, { method: 'POST' }); SP.toast(r.created ? `${SP.plural(r.created, 'flashcard')} added to your review deck` : 'Those flashcards already exist', 'ok'); }
    finally { el.disabled = false; el.innerHTML = old; }
  };
})();
