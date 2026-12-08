/* Views: dashboard, study guides + upload, checklist. */
(function () {
  'use strict';
  const { esc, icon, api, $, $$ } = SP;
  const gid = () => SP.state.guideId;

  /* ================= Dashboard ================= */
  SP.views.dashboard = async () => {
    const need = SP.needGuide();
    const u = SP.state.user;
    const now = new Date();
    const hr = now.getHours();
    const greet = hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening';
    const head = (sub) => `<div class="page-head"><div><h1>${greet}, ${esc(u.name.split(' ')[0])} 👋</h1><p>${SP.fmt(now, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}${sub ? ' · ' + sub : ''}</p></div></div>`;
    if (need) return head('') + `<div class="card">${need}</div>`;
    const d = await api(`/guides/${gid()}/dashboard`);
    const st = d.stats, pct = SP.pct(st.done, st.total), left = st.total - st.done;
    const nextExam = d.exams[0];
    const goalPct = Math.min(100, SP.pct(d.studied_today, d.goal));
    const todayDone = d.today_events.filter((e) => e.status === 'done').length;

    const todayHtml = d.today_events.length ? `<div class="list">${d.today_events.map((e) => `
      <div class="item ${e.status === 'done' ? 'done' : ''}">
        <input type="checkbox" class="cb" data-act="ev-toggle" data-id="${e.id}" ${e.status === 'done' ? 'checked' : ''} aria-label="Mark done">
        <div class="grow"><div class="title" dir="auto">${esc(e.title)}</div><div class="tiny muted">${SP.dur(e.duration)}</div></div>
        <span class="kind ${e.kind}">${e.kind}</span>
        ${e.topic_id ? `<a class="explain-btn" href="#/explain/${e.topic_id}">${icon('sparkles')}Explain</a>` : ''}
      </div>`).join('')}</div>`
      : SP.empty('calendar', d.has_schedule ? 'Nothing planned today' : 'No schedule yet', d.has_schedule ? 'Enjoy the break, or study ahead from your checklist.' : 'Set your exam dates and availability, and the AI will plan your days.',
        d.has_schedule ? '' : '<a class="btn primary" href="#/calendar">' + icon('calendar') + 'Plan my schedule</a>');

    const examHtml = d.exams.length ? d.exams.slice(0, 3).map((e) => `
      <div class="row" style="padding:8px 0"><div class="ring" style="width:54px;height:54px;flex:none"><div class="lbl"><b style="font-size:20px">${e.days_left}</b></div></div>
      <div class="grow"><div style="font-weight:600" dir="auto">${esc(e.title)}</div><div class="tiny muted">${e.days_left === 0 ? 'Today' : e.days_left === 1 ? 'Tomorrow' : 'in ' + e.days_left + ' days'} · ${SP.fmt(e.date, { weekday: 'short', day: 'numeric', month: 'short' })}</div></div></div>`).join('')
      : '<p class="muted small">No upcoming exams. <a href="#/calendar">Add an exam date</a> to get a countdown and a realistic plan.</p>';

    const cont = d.continue_topics.map((t) => `
      <div class="item"><span class="dot ${t.difficulty}"></span>
        <div class="grow"><div class="title" dir="auto">${esc(t.name)}</div><div class="tiny muted" dir="auto">${esc(t.subject_name)} › ${esc(t.chapter_name)} · ${SP.dur(t.est_minutes)}</div></div>
        <a class="explain-btn" href="#/explain/${t.id}">${icon('sparkles')}Study</a>
        <button class="btn sm" data-act="topic-done" data-id="${t.id}">${icon('check')}Done</button></div>`).join('') || '<p class="muted small">All topics completed. 🎉</p>';

    const dl = d.deadlines.map((x) => `<div class="item"><span class="chip ${x.type === 'exam' ? 'rose' : 'amber'}">${x.type === 'exam' ? 'Exam' : 'Practice'}</span>
      <div class="grow"><div class="title" dir="auto">${esc(x.title)}</div></div><div class="tiny muted" style="text-align:right">${SP.fmt(x.date, { day: 'numeric', month: 'short' })}<br>${x.days_left === 0 ? 'today' : x.days_left + 'd'}</div></div>`).join('') || '<p class="muted small">Nothing due soon.</p>';

    const extra = [];
    if (d.missed) extra.push(`<div class="banner">${icon('alert')}<span>You have ${SP.plural(d.missed, 'missed session')}.</span><button class="btn sm end" data-act="reorg">Reorganize my schedule</button></div>`);
    if (d.cards_due) extra.push(`<div class="banner info">${icon('layers')}<span>${SP.plural(d.cards_due, 'flashcard')} due for review today.</span><a class="btn sm end" href="#/quizzes?tab=cards">Review now</a></div>`);
    if (d.review_topics.length) extra.push(`<div class="banner info">${icon('bell')}<span>Time to revise: ${d.review_topics.slice(0, 3).map((t) => esc(t.name)).join(', ')}${d.review_topics.length > 3 ? '…' : ''}</span><button class="btn sm end" data-act="mark-reviewed" data-ids="${d.review_topics.map((t) => t.id).join(',')}">Mark reviewed</button></div>`);

    return head(nextExam ? `${nextExam.days_left} days until ${esc(nextExam.title)}` : '') + extra.join('') + `
      <div class="grid c4" style="margin-bottom:16px">
        <div class="card"><div class="row" style="gap:16px">${SP.ring(pct, 84, 9, pct + '%')}<div class="stat"><b>${st.done}/${st.total}</b><span>topics completed</span></div></div></div>
        <div class="card stat"><span>${icon('check')} Completed</span><b>${st.done}</b>${SP.bar(pct, 'green')}</div>
        <div class="card stat"><span>${icon('layers')} Remaining</span><b>${left}</b><span class="tiny">≈ ${SP.dur(st.minutes - st.minutes_done)} of study left</span></div>
        <div class="card stat"><span>${icon('target')} Today's goal</span><b>${d.studied_today}<small class="muted" style="font-size:14px;font-weight:500"> / ${d.goal} min</small></b>${SP.bar(goalPct)}<span class="tiny">${icon('flame')} ${SP.plural(d.streak, 'day')} streak</span></div>
      </div>
      <div class="card" style="margin-bottom:16px"><div class="row between wrap"><div><h2>Overall progress</h2><p class="muted small">${esc(SP.guide().title)}</p></div><div style="font-weight:700;font-size:20px">${pct}%</div></div><div style="margin-top:12px">${SP.bar(pct)}</div></div>
      <div class="grid main-side">
        <div class="col" style="gap:16px">
          <div class="card"><div class="card-head"><h2>Today's study tasks</h2><span class="chip ${todayDone === d.today_events.length && d.today_events.length ? 'green' : ''}">${todayDone}/${d.today_events.length} done</span></div>${todayHtml}</div>
          <div class="card"><div class="card-head"><h2>Continue Studying</h2><a class="small" href="#/checklist">All topics</a></div>${cont}</div>
        </div>
        <div class="col" style="gap:16px">
          <div class="card"><div class="card-head"><h2>Exam countdown</h2><a class="small" href="#/calendar">Manage</a></div>${examHtml}</div>
          <div class="card"><div class="card-head"><h2>Upcoming Deadlines</h2></div>${dl}</div>
        </div>
      </div>`;
  };

  SP.actions['ev-toggle'] = async (el) => {
    await api(`/events/${el.dataset.id}/complete`, { method: 'POST', json: { done: el.checked } });
    SP.render();
  };
  SP.actions['topic-done'] = async (el) => {
    await api(`/topics/${el.dataset.id}/toggle`, { method: 'POST', json: { completed: true } });
    SP.toast('Nice work!', 'ok'); SP.render();
  };
  SP.actions['mark-reviewed'] = async (el) => {
    for (const id of el.dataset.ids.split(',')) await api(`/topics/${id}/reviewed`, { method: 'POST' });
    SP.toast('Review recorded', 'ok'); SP.render();
  };

  /* ================= Guides list ================= */
  SP.views.guides = async () => {
    await SP.refresh();
    const gs = SP.state.guides;
    const cards = gs.map((g) => {
      const pct = SP.pct(g.topics_done, g.topics_total);
      const badge = g.status === 'ready' ? '' : g.status === 'analyzing' ? '<span class="chip sky">Analyzing…</span>' : '<span class="chip rose">Needs attention</span>';
      return `<div class="card">
        <div class="row between" style="align-items:flex-start"><div class="row" style="gap:12px;min-width:0"><div class="avatar" style="border-radius:12px;width:40px;height:40px">${icon('book')}</div><div style="min-width:0"><h3 dir="auto">${esc(g.title)}</h3><div class="tiny muted">${SP.plural(g.files.length, 'file')} · ${SP.fmt(g.created_at.replace(' ', 'T').slice(0, 10), { day: 'numeric', month: 'short', year: 'numeric' })}</div></div></div>${badge}</div>
        ${g.summary ? `<p class="small muted" style="margin:12px 0" dir="auto">${esc(g.summary.slice(0, 160))}${g.summary.length > 160 ? '…' : ''}</p>` : '<div style="height:12px"></div>'}
        ${g.status === 'ready' ? `<div class="row small muted between" style="margin-bottom:6px"><span>${g.topics_done}/${g.topics_total} topics</span><span>${pct}%</span></div>${SP.bar(pct)}` : g.status === 'error' ? `<p class="small" style="color:var(--rose)">${esc(g.error || '')}</p>` : ''}
        <div class="row wrap" style="margin-top:14px">
          ${g.status === 'ready' ? `<button class="btn sm primary" data-act="open-guide" data-id="${g.id}">Open</button>` : `<a class="btn sm primary" href="#/upload/${g.id}">${g.status === 'error' ? 'Details / retry' : 'View progress'}</a>`}
          <button class="btn sm ghost" data-act="rename-guide" data-id="${g.id}">${icon('pencil')}Rename</button>
          <button class="btn sm ghost danger end" data-act="delete-guide" data-id="${g.id}">${icon('trash')}Delete</button>
        </div></div>`;
    }).join('');
    return `<div class="page-head"><div><h1>My Study Guides</h1><p>Everything is generated from the material you upload.</p></div><a class="btn primary" href="#/upload">${icon('plus')}Upload study guide</a></div>
      ${gs.length ? `<div class="grid c3">${cards}</div>` : `<div class="card">${SP.empty('upload', 'No study guides yet', 'Upload a PDF, Word document, PowerPoint or images.', '<a class="btn primary" href="#/upload">Upload study guide</a>')}</div>`}`;
  };
  SP.actions['open-guide'] = (el) => { SP.setGuide(+el.dataset.id); SP.renderGuideSwitch(); location.hash = '#/dashboard'; };
  SP.actions['rename-guide'] = (el) => {
    const g = SP.state.guides.find((x) => x.id === +el.dataset.id);
    SP.modal({ title: 'Rename study guide', body: `<label class="field">Title<input type="text" name="title" value="${esc(g.title)}" maxlength="120"></label>`, onSubmit: async (f, fd) => { await api(`/guides/${g.id}`, { method: 'PATCH', json: { title: fd.get('title') } }); await SP.refresh(); SP.render(); } });
  };
  SP.actions['delete-guide'] = async (el) => {
    const g = SP.state.guides.find((x) => x.id === +el.dataset.id);
    if (!(await SP.confirm(`Delete "${g.title}" and all its progress, schedule and quizzes? This cannot be undone.`))) return;
    await api(`/guides/${g.id}`, { method: 'DELETE' });
    await SP.refresh(); SP.toast('Study guide deleted'); SP.render();
  };

  /* ================= Upload ================= */
  let picked = [];
  const EXT_OK = ['.pdf', '.docx', '.pptx', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.tif', '.tiff', '.txt', '.md'];
  const okFile = (f) => EXT_OK.includes((f.name.match(/\.[^.]+$/) || [''])[0].toLowerCase());
  const sizeStr = (b) => (b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');

  SP.views.upload = async (r) => {
    const id = +r.params[0] || 0;
    if (id) { await SP.refresh(); SP.setGuide(id); return analyzingView(id); }
    picked = [];
    const aiOff = SP.state.ai && !SP.state.ai.configured;
    return {
      html: `<div class="page-head"><div><h1>Upload study guide</h1><p>Add everything for one course or exam — the AI reads it all together.</p></div></div>
      ${aiOff ? `<div class="banner">${icon('alert')}<span>AI is not connected yet. You can upload now, but analysis needs <code>ANTHROPIC_API_KEY</code> in the server's <code>.env</code> file (see README).</span></div>` : ''}
      <div class="card"><form class="form" data-form="upload" novalidate>
        <div class="drop" id="drop" tabindex="0" role="button" aria-label="Choose files to upload"><div class="big">${icon('upload')}</div><h3>Drop files here or click to browse</h3><p class="muted small" style="margin-top:6px">PDF, DOCX, PPTX, images (JPG, PNG…) and text · several files at once · up to 40 MB each</p></div>
        <input type="file" id="file-input" class="sr" multiple accept=".pdf,.docx,.pptx,image/*,.txt,.md" tabindex="-1">
        <div class="col" id="filelist" style="gap:8px"></div>
        <label class="field">Name (optional)<input type="text" name="title" maxlength="120" placeholder="e.g. Biology – Semester 1 (the AI will suggest one if empty)"></label>
        <div class="err" data-err></div>
        <div class="row"><button class="btn primary lg" type="submit" id="upload-btn" disabled>${icon('sparkles')}Analyze with AI</button><span class="small muted" id="upload-hint">Select at least one file.</span></div>
      </form></div>`,
      after: () => {
        const drop = $('#drop'), input = $('#file-input');
        const add = (files) => {
          const bad = [];
          for (const f of files) { if (!okFile(f)) bad.push(f.name); else if (!picked.some((p) => p.name === f.name && p.size === f.size)) picked.push(f); }
          if (bad.length) SP.toast(`Not supported: ${bad.join(', ')}`, 'err');
          drawList();
        };
        drop.addEventListener('click', () => input.click());
        drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
        input.addEventListener('change', () => { add(Array.from(input.files)); input.value = ''; });
        ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
        ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
        drop.addEventListener('drop', (e) => add(Array.from(e.dataTransfer.files)));
      },
    };
  };
  function drawList() {
    const el = $('#filelist'); if (!el) return;
    el.innerHTML = picked.map((f, i) => `<div class="fileline">${icon('file')}<div class="grow" style="min-width:0"><div style="font-weight:550;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" dir="auto">${esc(f.name)}</div><div class="tiny muted">${sizeStr(f.size)}</div></div><button type="button" class="btn icon sm ghost" data-act="rm-file" data-i="${i}" aria-label="Remove">${icon('x')}</button></div>`).join('');
    $('#upload-btn').disabled = !picked.length;
    $('#upload-hint').textContent = picked.length ? `${SP.plural(picked.length, 'file')} ready` : 'Select at least one file.';
  }
  SP.actions['rm-file'] = (el) => { picked.splice(+el.dataset.i, 1); drawList(); };
  SP.forms.upload = async (f) => {
    if (!picked.length) throw new Error('Choose at least one file.');
    const fd = new FormData();
    picked.forEach((p) => fd.append('files', p));
    fd.append('title', f.title.value);
    const btn = $('#upload-btn'); btn.innerHTML = '<span class="spinner sm"></span> Uploading…';
    try {
      const d = await api('/guides', { method: 'POST', form: fd });
      await SP.refresh(); SP.setGuide(d.guide.id); SP.renderGuideSwitch();
      location.hash = '#/upload/' + d.guide.id;
    } finally { btn.innerHTML = icon('sparkles') + 'Analyze with AI'; }
  };

  async function analyzingView(id) {
    const g = (await api(`/guides/${id}`)).guide;
    if (g.status === 'ready') { SP.toast('Your study plan is ready!', 'ok'); location.hash = '#/checklist'; return undefined; }
    const tok = SP.token;
    const draw = (g) => {
      const c = $('#analyze'); if (!c) return;
      if (g.status === 'error') {
        c.innerHTML = `<div class="pulse" style="background:var(--rose);animation:none">${icon('alert')}</div><h2>We couldn't finish the analysis</h2><p class="muted" style="margin:10px 0 18px" dir="auto">${esc(g.error || 'Unknown error')}</p>
          <div class="row" style="justify-content:center"><button class="btn primary" data-act="retry-analysis" data-id="${g.id}">${icon('refresh')}Retry analysis</button><a class="btn" href="#/upload">Upload different files</a></div>`;
        return;
      }
      const p = g.progress_pct;
      const steps = [['Reading your files', p >= 3], ['Finding subjects and chapters', p >= 20], ['Identifying lessons, topics and key terms', p >= 45], ['Building your checklist', p >= 90]];
      const nowIdx = steps.findIndex((s) => !s[1]);
      c.innerHTML = `<div class="pulse">${icon('sparkles')}</div><h2>Your study guide is being analyzed by AI...</h2><p class="muted" style="margin-top:6px" dir="auto">${esc(g.progress_note || '')}</p>
        <div class="steps">${steps.map((s, i) => `<div class="step ${nowIdx === -1 || i < nowIdx ? 'ok' : i === nowIdx ? 'now' : ''}"><div class="sd">${nowIdx === -1 || i < nowIdx ? icon('check') : ''}</div>${s[0]}</div>`).join('')}</div>
        ${SP.bar(Math.max(4, p))}<p class="tiny faint" style="margin-top:12px">Large guides can take a few minutes. You can leave this page — it keeps running.</p>`;
    };
    const timer = setInterval(async () => {
      if (tok !== SP.token) return clearInterval(timer);
      try {
        const x = (await api(`/guides/${id}`)).guide;
        if (x.status === 'ready') { clearInterval(timer); await SP.refresh(); SP.toast('Your study plan is ready!', 'ok'); location.hash = '#/checklist'; }
        else draw(x);
      } catch (e) { /* transient */ }
    }, 1500);
    SP.cleanup.push(() => clearInterval(timer));
    return { html: `<div class="card analyze-card" id="analyze"></div>`, after: () => draw(g) };
  }
  SP.actions['retry-analysis'] = async (el) => {
    await api(`/guides/${el.dataset.id}/reanalyze`, { method: 'POST' });
    SP.render();
  };

  /* ================= Checklist ================= */
  const collapsed = new Set(JSON.parse(sessionStorage.getItem('collapsed') || '[]'));
  const saveCollapsed = () => { try { sessionStorage.setItem('collapsed', JSON.stringify([...collapsed])); } catch (e) { /* ignore */ } };
  let ckFilter = { q: '', show: 'all' };
  let lastTree = null;

  function topicRow(t) {
    return `<div class="topic ${t.completed ? 'done' : ''}" draggable="true" data-topic="${t.id}" data-lesson="${t.lesson_id}">
      <span class="grip" title="Drag to reorder">${icon('grip')}</span>
      <input type="checkbox" class="cb" data-act="topic-check" data-id="${t.id}" ${t.completed ? 'checked' : ''} aria-label="Completed: ${esc(t.name)}">
      <div class="tname" dir="auto">${esc(t.name)}${t.custom ? ' <span class="chip">mine</span>' : ''}</div>
      <div class="tmeta"><span class="row" style="gap:5px" title="Difficulty"><span class="dot ${t.difficulty}"></span>${t.difficulty}</span><span class="row hide-sm" style="gap:4px">${icon('clock').replace('class="i "', 'class="i" style="width:14px;height:14px"')}${SP.dur(t.est_minutes)}</span></div>
      <a class="explain-btn" href="#/explain/${t.id}">${icon('sparkles')}<span class="hide-sm">Explain with AI</span></a>
      <div class="node-actions"><button class="btn icon sm ghost" data-act="edit-topic" data-id="${t.id}" aria-label="Edit">${icon('pencil')}</button><button class="btn icon sm ghost" data-act="del-topic" data-id="${t.id}" aria-label="Delete">${icon('trash')}</button></div></div>`;
  }
  function matches(t) {
    if (ckFilter.show === 'todo' && t.completed) return false;
    if (ckFilter.show === 'done' && !t.completed) return false;
    return !ckFilter.q || t.name.toLowerCase().includes(ckFilter.q);
  }
  function treeHtml(tree) {
    const filtering = ckFilter.q || ckFilter.show !== 'all';
    return tree.subjects.map((s) => {
      const chs = s.chapters.map((ch) => {
        const lessons = ch.lessons.map((l) => {
          const ts = l.topics.filter(matches);
          if (filtering && !ts.length) return '';
          return `<div class="lesson" data-lesson-box="${l.id}"><div class="lesson-title"><span class="grow" dir="auto">${esc(l.name)}</span><span class="tiny" style="text-transform:none;letter-spacing:0">${l.stats.done}/${l.stats.total}</span>
            <div class="node-actions"><button class="btn icon sm ghost" data-act="add-topic" data-lesson="${l.id}" aria-label="Add task">${icon('plus')}</button><button class="btn icon sm ghost" data-act="rename-node" data-kind="lessons" data-id="${l.id}" data-name="${esc(l.name)}" aria-label="Rename">${icon('pencil')}</button><button class="btn icon sm ghost" data-act="del-node" data-kind="lessons" data-id="${l.id}" aria-label="Delete lesson">${icon('trash')}</button></div></div>
            ${ts.map(topicRow).join('') || '<div class="tiny faint" style="padding:6px 4px">No topics</div>'}</div>`;
        }).join('');
        if (filtering && !lessons.trim()) return '';
        const key = 'c' + ch.id;
        return `<div class="chapter ${collapsed.has(key) && !filtering ? 'collapsed' : ''}" data-key="${key}"><div class="node-head" data-act="collapse" data-key="${key}">${icon('down', 'chev')}<span class="grow" dir="auto">${esc(ch.name)}</span><span class="small muted" style="font-weight:500">${ch.stats.done}/${ch.stats.total}</span>
          <div class="node-actions"><button class="btn icon sm ghost" data-act="rename-node" data-kind="chapters" data-id="${ch.id}" data-name="${esc(ch.name)}" aria-label="Rename">${icon('pencil')}</button><button class="btn icon sm ghost" data-act="del-node" data-kind="chapters" data-id="${ch.id}" aria-label="Delete chapter">${icon('trash')}</button></div></div><div class="node-body">${lessons}</div></div>`;
      }).join('');
      if (filtering && !chs.trim()) return '';
      const key = 's' + s.id, pct = SP.pct(s.stats.done, s.stats.total);
      return `<div class="card subject ${collapsed.has(key) && !filtering ? 'collapsed' : ''}" data-key="${key}">
        <div class="subject-head" data-act="collapse" data-key="${key}">${icon('down', 'chev')}<div class="grow"><div class="row between"><h2 dir="auto">${esc(s.name)}</h2><span class="small muted">${s.stats.done}/${s.stats.total} · ${pct}%</span></div><div style="margin-top:8px">${SP.bar(pct)}</div></div>
          <div class="node-actions"><button class="btn icon sm ghost" data-act="add-chapter" data-subject="${s.id}" aria-label="Add chapter">${icon('plus')}</button><button class="btn icon sm ghost" data-act="rename-node" data-kind="subjects" data-id="${s.id}" data-name="${esc(s.name)}" aria-label="Rename">${icon('pencil')}</button><button class="btn icon sm ghost" data-act="del-node" data-kind="subjects" data-id="${s.id}" aria-label="Delete subject">${icon('trash')}</button></div></div>
        <div class="node-body">${chs}</div></div>`;
    }).join('') || SP.empty('checklist', 'Nothing matches', 'Try a different search or filter.');
  }

  SP.views.checklist = async () => {
    const need = SP.needGuide();
    if (need) return `<div class="page-head"><div><h1>Checklist</h1></div></div><div class="card">${need}</div>`;
    const { tree } = await api(`/guides/${gid()}/tree`);
    lastTree = tree;
    const st = tree.stats, pct = SP.pct(st.done, st.total);
    return {
      html: `<div class="page-head"><div><h1>Checklist</h1><p>${esc(SP.guide().title)} · ${st.done} of ${st.total} topics done</p></div>
        <div class="row"><button class="btn" data-act="add-subject">${icon('plus')}Subject</button><button class="btn primary" data-act="add-topic">${icon('plus')}Add task</button></div></div>
        <div class="card pad-sm" style="margin-bottom:16px"><div class="row" style="gap:16px">${SP.ring(pct, 64, 7, pct + '%')}<div class="grow"><div class="row between small"><b>Entire study guide</b><span class="muted">${SP.dur(st.minutes_done)} / ${SP.dur(st.minutes)}</span></div><div style="margin-top:8px">${SP.bar(pct)}</div></div></div></div>
        <div class="toolbar"><div class="search">${icon('search') || ''}<svg class="i" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input type="text" id="ck-q" placeholder="Search topics…" value="${esc(ckFilter.q)}" aria-label="Search topics"></div>
          <div class="seg" id="ck-show">${[['all', 'All'], ['todo', 'To do'], ['done', 'Done']].map(([k, l]) => `<button data-show="${k}" class="${ckFilter.show === k ? 'on' : ''}">${l}</button>`).join('')}</div>
          <button class="btn ghost sm end" data-act="expand-all">Expand / collapse all</button></div>
        <div id="tree">${treeHtml(tree)}</div>`,
      after: () => {
        $('#ck-q').addEventListener('input', (e) => { ckFilter.q = e.target.value.trim().toLowerCase(); $('#tree').innerHTML = treeHtml(lastTree); });
        $('#ck-show').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; ckFilter.show = b.dataset.show; $$('#ck-show button').forEach((x) => x.classList.toggle('on', x === b)); $('#tree').innerHTML = treeHtml(lastTree); });
        bindDrag();
      },
    };
  };
  SP.actions.collapse = (el, e) => {
    if (e.target.closest('.node-actions') || e.target.closest('input,a')) return;
    const box = el.closest('[data-key]'), k = el.dataset.key;
    box.classList.toggle('collapsed');
    box.classList.contains('collapsed') ? collapsed.add(k) : collapsed.delete(k);
    saveCollapsed();
  };
  SP.actions['expand-all'] = () => {
    const any = $$('#tree .collapsed').length;
    $$('#tree [data-key]').forEach((b) => b.classList.toggle('collapsed', !any));
    collapsed.clear(); if (!any) $$('#tree [data-key]').forEach((b) => collapsed.add(b.dataset.key)); saveCollapsed();
  };
  SP.actions['topic-check'] = async (el) => {
    const row = el.closest('.topic'); row.classList.toggle('done', el.checked);
    try { await api(`/topics/${el.dataset.id}/toggle`, { method: 'POST', json: { completed: el.checked } }); }
    catch (e) { el.checked = !el.checked; row.classList.toggle('done', el.checked); throw e; }
    SP.render();
  };

  function lessonOptions(selected) {
    return lastTree.subjects.map((s) => `<optgroup label="${esc(s.name)}">${s.chapters.flatMap((c) => c.lessons.map((l) => `<option value="${l.id}" ${l.id === +selected ? 'selected' : ''}>${esc(c.name)} › ${esc(l.name)}</option>`)).join('')}</optgroup>`).join('');
  }
  const topicForm = (t = {}, lessonId) => `
    <div class="form"><label class="field">Task name<input type="text" name="name" value="${esc(t.name || '')}" maxlength="200" required></label>
    <div class="form-row"><label class="field">Estimated time (min)<input type="number" name="est_minutes" min="5" max="240" step="5" value="${t.est_minutes || 30}"></label>
    <label class="field">Difficulty<select name="difficulty">${['easy', 'medium', 'hard'].map((d) => `<option ${((t.difficulty || 'medium') === d) ? 'selected' : ''}>${d}</option>`).join('')}</select></label></div>
    <label class="field">Place in<select name="lesson_id"><option value="">My tasks (default)</option>${lessonOptions(lessonId || t.lesson_id)}</select></label></div>`;
  const findTopic = (id) => { for (const s of lastTree.subjects) for (const c of s.chapters) for (const l of c.lessons) for (const t of l.topics) if (t.id === +id) return t; };

  SP.actions['add-topic'] = (el) => {
    SP.modal({ title: 'Add task', body: topicForm({}, el.dataset.lesson), onSubmit: async (f, fd) => {
      await api(`/guides/${gid()}/topics`, { method: 'POST', json: { name: fd.get('name'), est_minutes: +fd.get('est_minutes'), difficulty: fd.get('difficulty'), lesson_id: fd.get('lesson_id') ? +fd.get('lesson_id') : null } });
      SP.render();
    } });
  };
  SP.actions['edit-topic'] = (el) => {
    const t = findTopic(el.dataset.id);
    SP.modal({ title: 'Edit task', body: topicForm(t), onSubmit: async (f, fd) => {
      await api(`/topics/${t.id}`, { method: 'PATCH', json: { name: fd.get('name'), est_minutes: +fd.get('est_minutes'), difficulty: fd.get('difficulty'), lesson_id: fd.get('lesson_id') ? +fd.get('lesson_id') : t.lesson_id } });
      SP.render();
    } });
  };
  SP.actions['del-topic'] = async (el) => {
    const t = findTopic(el.dataset.id);
    if (!(await SP.confirm(`Delete "${t.name}"? Its scheduled sessions and explanations are removed too.`))) return;
    await api(`/topics/${t.id}`, { method: 'DELETE' }); SP.render();
  };
  SP.actions['add-subject'] = () => SP.modal({ title: 'Add subject', body: '<label class="field">Name<input type="text" name="name" maxlength="150" required></label>', onSubmit: async (f, fd) => { await api(`/guides/${gid()}/subjects`, { method: 'POST', json: { name: fd.get('name') } }); SP.render(); } });
  SP.actions['add-chapter'] = (el) => SP.modal({ title: 'Add chapter', body: '<label class="field">Name<input type="text" name="name" maxlength="150" required></label>', onSubmit: async (f, fd) => { await api(`/guides/${gid()}/chapters`, { method: 'POST', json: { name: fd.get('name'), subject_id: +el.dataset.subject } }); SP.render(); } });
  SP.actions['rename-node'] = (el) => SP.modal({ title: 'Rename', body: `<label class="field">Name<input type="text" name="name" value="${el.dataset.name}" maxlength="150" required></label>`, onSubmit: async (f, fd) => { await api(`/nodes/${el.dataset.kind}/${el.dataset.id}`, { method: 'PATCH', json: { name: fd.get('name') } }); SP.render(); } });
  SP.actions['del-node'] = async (el) => {
    const what = { subjects: 'subject', chapters: 'chapter', lessons: 'lesson' }[el.dataset.kind];
    if (!(await SP.confirm(`Delete this ${what} and everything inside it?`))) return;
    await api(`/nodes/${el.dataset.kind}/${el.dataset.id}`, { method: 'DELETE' }); SP.render();
  };

  function bindDrag() {
    const tree = $('#tree'); if (!tree) return;
    let dragId = null, lesson = null;
    tree.addEventListener('dragstart', (e) => { const t = e.target.closest('.topic'); if (!t) return; dragId = t.dataset.topic; lesson = t.dataset.lesson; t.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragId); });
    tree.addEventListener('dragend', () => { $$('.dragging,.over', tree).forEach((x) => x.classList.remove('dragging', 'over')); dragId = null; });
    tree.addEventListener('dragover', (e) => { const t = e.target.closest('.topic'); if (!t || !dragId || t.dataset.lesson !== lesson) return; e.preventDefault(); $$('.over', tree).forEach((x) => x.classList.remove('over')); if (t.dataset.topic !== dragId) t.classList.add('over'); });
    tree.addEventListener('drop', async (e) => {
      const t = e.target.closest('.topic'); if (!t || !dragId || t.dataset.lesson !== lesson || t.dataset.topic === dragId) return;
      e.preventDefault();
      const box = t.closest('[data-lesson-box]');
      const rows = $$('.topic', box), from = rows.find((r) => r.dataset.topic === dragId);
      box.querySelector('.topic') && t.parentNode.insertBefore(from, t);
      const ids = $$('.topic', box).map((r) => +r.dataset.topic);
      try { await api(`/guides/${gid()}/reorder`, { method: 'POST', json: { kind: 'topics', ids } }); SP.toast('Order saved', 'ok'); } catch (err) { SP.fail(err); SP.render(); }
    });
  }
})();
