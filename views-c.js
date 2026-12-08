/* Views: quizzes + flashcards, AI assistant, progress, settings. */
(function () {
  'use strict';
  const { esc, icon, api, $, $$ } = SP;
  const gid = () => SP.state.guideId;

  /* ================= Quizzes ================= */
  let qz = { tab: 'quizzes', tree: null, quiz: null, answers: {}, result: null, cards: [], cardIdx: 0, flipped: false };

  SP.views.quizzes = async (r) => {
    const need = SP.needGuide();
    if (need) return `<div class="page-head"><div><h1>Quizzes</h1></div></div><div class="card">${need}</div>`;
    qz.tab = r.query.get('tab') === 'cards' ? 'cards' : 'quizzes';
    qz.quiz = null; qz.result = null; qz.answers = {};
    const [tree, list] = await Promise.all([api(`/guides/${gid()}/tree`), api(`/guides/${gid()}/quizzes`)]);
    qz.tree = tree.tree; qz.list = list.quizzes;
    const pre = +r.query.get('topic') || 0;
    return {
      html: `<div class="page-head"><div><h1>Quizzes</h1><p>Practice questions written from your study guide.</p></div><div class="seg" id="qz-tabs"><button data-act="qz-tab" data-t="quizzes" class="${qz.tab === 'quizzes' ? 'on' : ''}">Quizzes</button><button data-act="qz-tab" data-t="cards" class="${qz.tab === 'cards' ? 'on' : ''}">Flashcards</button></div></div><div id="qz-body"></div>`,
      after: () => { qz.pre = pre; drawQz(); },
    };
  };
  SP.actions['qz-tab'] = (el) => { qz.tab = el.dataset.t; qz.quiz = null; qz.result = null; $$('#qz-tabs button').forEach((b) => b.classList.toggle('on', b === el)); drawQz(); };
  function drawQz() { const b = $('#qz-body'); if (!b) return; if (qz.tab === 'cards') return drawCards(); if (qz.result) return drawResult(); if (qz.quiz) return drawQuiz(); drawSetup(); }

  function scopeOptions() {
    const t = qz.tree, o = [['guide:0', 'Entire study guide']];
    t.subjects.forEach((s) => { o.push([`subject:${s.id}`, `Subject — ${s.name}`]); s.chapters.forEach((c) => { o.push([`chapter:${c.id}`, `   Chapter — ${c.name}`]); c.lessons.forEach((l) => { o.push([`lesson:${l.id}`, `      Lesson — ${l.name}`]); l.topics.forEach((x) => o.push([`topic:${x.id}`, `         Topic — ${x.name}`])); }); }); });
    return o;
  }
  function drawSetup() {
    const types = [['mcq', 'Multiple choice', 5], ['tf', 'True / false', 3], ['fill', 'Fill in the blank', 3], ['short', 'Short answer', 2]];
    const prevList = qz.list.map((z) => `<div class="item"><div class="grow"><div class="title" dir="auto">${esc(z.title)}</div><div class="tiny muted">${z.n} questions · ${SP.plural(z.attempts, 'attempt')}${z.best != null ? ' · best ' + Math.round(z.best) + '%' : ''}</div></div><button class="btn sm primary" data-act="qz-open" data-id="${z.id}">${z.attempts ? 'Retake' : 'Start'}</button><button class="btn icon sm ghost" data-act="qz-del" data-id="${z.id}" aria-label="Delete">${icon('trash')}</button></div>`).join('');
    $('#qz-body').innerHTML = `<div class="grid main-side"><form class="card form" data-form="qz-make"><h2>Generate a new quiz</h2>
      <label class="field">What should it cover?<select name="scope">${scopeOptions().map(([v, l]) => `<option value="${v}" ${qz.pre && v === 'topic:' + qz.pre ? 'selected' : ''}>${esc(l.replace(/^ +/, (m) => ' '.repeat(m.length)))}</option>`).join('')}</select></label>
      <div class="form-row">${types.map(([k, l, d]) => `<label class="field">${l}<input type="number" name="${k}" min="0" max="15" value="${d}"></label>`).join('')}</div>
      <div class="err" data-err></div><div class="row"><button class="btn primary lg" type="submit" id="qz-go">${icon('sparkles')}Generate quiz</button></div></form>
      <div class="card"><h2>Your quizzes</h2>${prevList || '<p class="muted small">Nothing yet — generate your first quiz.</p>'}</div></div>`;
  }
  SP.forms['qz-make'] = async (f) => {
    const [scope, id] = f.scope.value.split(':');
    const btn = $('#qz-go'); btn.innerHTML = '<span class="spinner sm"></span> Writing questions…';
    try {
      const d = await api(`/guides/${gid()}/quizzes`, { method: 'POST', json: { scope, scope_id: +id, counts: { mcq: +f.mcq.value, tf: +f.tf.value, fill: +f.fill.value, short: +f.short.value } } });
      qz.quiz = d.quiz; qz.answers = {}; drawQz();
    } finally { if (btn.isConnected) btn.innerHTML = icon('sparkles') + 'Generate quiz'; }
  };
  SP.actions['qz-open'] = async (el) => { qz.quiz = (await api(`/quizzes/${el.dataset.id}`)).quiz; qz.answers = {}; drawQz(); };
  SP.actions['qz-del'] = async (el) => { if (!(await SP.confirm('Delete this quiz and its attempts?'))) return; await api(`/quizzes/${el.dataset.id}`, { method: 'DELETE' }); qz.list = (await api(`/guides/${gid()}/quizzes`)).quizzes; drawQz(); };

  const typeLabel = { mcq: 'Multiple choice', tf: 'True / false', fill: 'Fill in the blank', short: 'Short answer' };
  function drawQuiz() {
    const q = qz.quiz;
    $('#qz-body').innerHTML = `<div class="row between" style="margin-bottom:14px"><div><h2 dir="auto">${esc(q.title)}</h2><p class="small muted"><span id="qz-count">0</span> of ${q.questions.length} answered</p></div><button class="btn" data-act="qz-exit">Exit</button></div>
      <form data-form="qz-submit" novalidate>${q.questions.map((x, i) => `<div class="card q"><div class="qn"><span class="chip accent">Q${i + 1}</span><span class="chip">${typeLabel[x.type]}</span></div><div class="qtext" dir="auto">${esc(x.question)}</div>${answerInput(x)}</div>`).join('')}
      <div class="err" data-err></div><button class="btn primary lg" type="submit" id="qz-submit">${icon('check')}Submit answers</button></form>`;
    const upd = () => { $('#qz-count').textContent = Object.values(qz.answers).filter((v) => v !== '' && v != null).length; };
    $('#qz-body form').addEventListener('input', (e) => {
      const t = e.target, id = t.dataset.q; if (id == null) return;
      if (t.type === 'radio') { qz.answers[id] = t.dataset.type === 'tf' ? t.value === 'true' : +t.value; $$(`[name="q${id}"]`).forEach((r) => r.closest('.opt').classList.toggle('on', r.checked)); } else qz.answers[id] = t.value;
      upd();
    });
  }
  function answerInput(x) {
    if (x.type === 'mcq') return x.options.map((o, i) => `<label class="opt"><input type="radio" name="q${x.id}" data-q="${x.id}" data-type="mcq" value="${i}"><span dir="auto">${esc(o)}</span></label>`).join('');
    if (x.type === 'tf') return [['true', 'True'], ['false', 'False']].map(([v, l]) => `<label class="opt"><input type="radio" name="q${x.id}" data-q="${x.id}" data-type="tf" value="${v}">${l}</label>`).join('');
    if (x.type === 'fill') return `<input type="text" data-q="${x.id}" placeholder="Type your answer" autocomplete="off" dir="auto">`;
    return `<textarea data-q="${x.id}" placeholder="Write your answer in a few sentences" dir="auto"></textarea>`;
  }
  SP.actions['qz-exit'] = async () => { qz.quiz = null; qz.result = null; qz.list = (await api(`/guides/${gid()}/quizzes`)).quizzes; drawQz(); };
  SP.forms['qz-submit'] = async () => {
    const n = qz.quiz.questions.length, answered = Object.values(qz.answers).filter((v) => v !== '' && v != null).length;
    if (answered < n && !(await SP.confirm(`You answered ${answered} of ${n}. Unanswered questions count as wrong.`, { label: 'Submit anyway', danger: false, title: 'Submit quiz?' }))) return;
    const btn = $('#qz-submit'); btn.innerHTML = '<span class="spinner sm"></span> Grading…';
    try { qz.result = (await api(`/quizzes/${qz.quiz.id}/submit`, { method: 'POST', json: { answers: qz.answers } })).attempt; drawQz(); window.scrollTo(0, 0); }
    finally { if (btn.isConnected) btn.innerHTML = icon('check') + 'Submit answers'; }
  };
  function drawResult() {
    const a = qz.result, ok = (s) => (s >= 1 ? 'green' : s > 0 ? 'amber' : 'rose');
    const show = (r) => {
      if (r.type === 'mcq') return r.options.map((o, i) => `<div class="opt static ${i === r.correct_answer ? 'right' : i === r.your_answer ? 'wrong' : ''}"><span dir="auto">${esc(o)}</span>${i === r.correct_answer ? '<span class="chip green end">Correct</span>' : i === r.your_answer ? '<span class="chip rose end">Your answer</span>' : ''}</div>`).join('');
      const tf = (v) => (v === true ? 'True' : v === false ? 'False' : '—');
      if (r.type === 'tf') return `<p class="small">Your answer: <b>${tf(r.your_answer)}</b> · Correct: <b>${tf(r.correct_answer)}</b></p>`;
      return `<p class="small">Your answer: <b dir="auto">${esc(r.your_answer || '—')}</b></p><p class="small">${r.type === 'short' ? 'Model answer' : 'Correct answer'}: <b dir="auto">${esc(r.correct_answer)}</b></p>`;
    };
    $('#qz-body').innerHTML = `<div class="card" style="margin-bottom:16px"><div class="result-head">${SP.ring(a.pct, 120, 12, a.pct + '%', 'score')}<div class="grow"><h2>${a.pct >= 80 ? 'Excellent work!' : a.pct >= 60 ? 'Good effort' : 'Keep practicing'}</h2><p class="muted">You scored ${+a.score.toFixed(1)} out of ${a.total}.${a.graded_by === 'ai' ? ' Short answers were graded by AI.' : ''}</p>
      ${a.weak_topics.length ? `<div style="margin-top:12px"><div class="small" style="font-weight:600;margin-bottom:6px">Topics to revise</div><div class="chips">${a.weak_topics.map((w) => `<a class="chip rose" href="#/explain/${w.id}">${esc(w.name)} · ${w.pct}%</a>`).join('')}</div></div>` : '<p class="small" style="margin-top:10px;color:var(--green)">No weak topics — nice!</p>'}</div></div>
      <div class="row" style="margin-top:16px"><button class="btn primary" data-act="qz-retake">${icon('refresh')}Retake</button><button class="btn" data-act="qz-exit">Back to quizzes</button></div></div>
      ${a.results.map((r, i) => `<div class="card q"><div class="qn"><span class="chip ${ok(r.score)}">Q${i + 1} · ${r.score >= 1 ? 'Correct' : r.score > 0 ? 'Partly correct' : 'Incorrect'}</span><span class="chip" dir="auto">${esc(r.topic_name)}</span></div><div class="qtext" dir="auto">${esc(r.question)}</div>${show(r)}${r.feedback ? `<div class="expl"><b>Feedback:</b> ${esc(r.feedback)}</div>` : ''}${r.explanation ? `<div class="expl"><b>Why:</b> <span dir="auto">${esc(r.explanation)}</span></div>` : ''}</div>`).join('')}`;
  }
  SP.actions['qz-retake'] = () => { qz.result = null; qz.answers = {}; drawQz(); window.scrollTo(0, 0); };

  /* ---- flashcards (spaced repetition) ---- */
  async function drawCards() {
    const b = $('#qz-body'); b.innerHTML = SP.skeleton(1);
    const [due, all] = await Promise.all([api(`/guides/${gid()}/flashcards?due=1`), api(`/guides/${gid()}/flashcards`)]);
    qz.cards = due.cards; qz.cardIdx = 0; qz.flipped = false; qz.allCards = all.cards;
    cardView();
  }
  function cardView() {
    const b = $('#qz-body'); if (!b) return;
    const total = qz.allCards.length;
    if (!total) { b.innerHTML = `<div class="card">${SP.empty('layers', 'No flashcards yet', 'Open any topic in AI Explanations and press “Make flashcards”.', '<a class="btn primary" href="#/explain">Go to explanations</a>')}</div>`; return; }
    if (qz.cardIdx >= qz.cards.length) {
      const next = qz.allCards.filter((c) => c.due > SP.iso()).sort((a, b2) => (a.due < b2.due ? -1 : 1))[0];
      b.innerHTML = `<div class="card">${SP.empty('check', 'All caught up 🎉', next ? `Next review: ${SP.fmt(next.due, { weekday: 'long', day: 'numeric', month: 'short' })}. You have ${total} cards in total.` : 'No cards left to review.', `<button class="btn" data-act="cards-all">Browse all cards</button>`)}</div>`;
      return;
    }
    const c = qz.cards[qz.cardIdx];
    b.innerHTML = `<div class="col" style="align-items:center;gap:18px"><div class="small muted">${qz.cardIdx + 1} of ${qz.cards.length} due · <span dir="auto">${esc(c.topic_name)}</span></div>
      <div class="flash ${qz.flipped ? 'flipped' : ''}" id="flash" style="width:100%"><div class="flash-in" data-act="flip" tabindex="0" role="button" aria-label="Flip card"><div class="face"><small>Question</small><span dir="auto">${esc(c.front)}</span></div><div class="face back"><small>Answer</small><span dir="auto">${esc(c.back)}</span></div></div></div>
      ${qz.flipped ? `<div class="row wrap" style="justify-content:center">${[[1, 'Again', 'rose'], [2, 'Hard', 'amber'], [3, 'Good', 'sky'], [4, 'Easy', 'green']].map(([g, l, cl]) => `<button class="btn" data-act="grade" data-g="${g}"><span class="chip ${cl}">${l}</span></button>`).join('')}</div>` : `<button class="btn primary" data-act="flip">Show answer</button>`}
      <p class="tiny faint">Cards you find hard come back sooner — that's spaced repetition.</p></div>`;
  }
  SP.actions.flip = () => { qz.flipped = !qz.flipped; const f = $('#flash'); if (f && qz.flipped) { f.classList.add('flipped'); setTimeout(cardView, 420); } else cardView(); };
  SP.actions.grade = async (el) => { const c = qz.cards[qz.cardIdx]; await api(`/flashcards/${c.id}/review`, { method: 'POST', json: { grade: +el.dataset.g } }); qz.cardIdx++; qz.flipped = false; cardView(); };
  SP.actions['cards-all'] = () => {
    $('#qz-body').innerHTML = `<div class="card"><div class="card-head"><h2>All flashcards (${qz.allCards.length})</h2><button class="btn sm" data-act="qz-tab" data-t="cards">Back</button></div>${qz.allCards.map((c) => `<div class="item"><div class="grow"><div class="title" dir="auto">${esc(c.front)}</div><div class="tiny muted" dir="auto">${esc(c.back)} · due ${c.due}</div></div><button class="btn icon sm ghost" data-act="card-del" data-id="${c.id}" aria-label="Delete">${icon('trash')}</button></div>`).join('')}</div>`;
  };
  SP.actions['card-del'] = async (el) => { await api(`/flashcards/${el.dataset.id}`, { method: 'DELETE' }); qz.allCards = qz.allCards.filter((c) => c.id !== +el.dataset.id); SP.actions['cards-all'](); };

  /* ================= Assistant ================= */
  const SUGGEST = ['What should I study today?', 'What topics haven’t I completed?', 'Give me five practice questions', 'Help me revise for my next exam', 'Summarize my study guide'];
  SP.views.assistant = async () => {
    const need = SP.needGuide();
    if (need) return `<div class="page-head"><div><h1>AI Assistant</h1></div></div><div class="card">${need}</div>`;
    const { messages } = await api(`/guides/${gid()}/chat`);
    const bubble = (m) => `<div class="msg ${m.role}">${m.role === 'assistant' ? SP.md(m.content) : `<span dir="auto">${esc(m.content)}</span>`}</div>`;
    return {
      html: `<div class="page-head"><div><h1>AI Assistant</h1><p>Ask anything about “${esc(SP.guide().title)}”. It sees your material and your progress.</p></div>${messages.length ? `<button class="btn" data-act="chat-clear">${icon('trash')}Clear chat</button>` : ''}</div>
      <div class="card chat"><div class="msgs" id="msgs">${messages.length ? messages.map(bubble).join('') : `<div class="empty" style="margin:auto"><div class="big">${icon('chat')}</div><h3>How can I help you study?</h3><p>Try one of these:</p></div>`}</div>
        <div class="suggest" id="suggest">${SUGGEST.map((s) => `<button class="chip-btn" data-act="chat-suggest">${s}</button>`).join('')}</div>
        <form class="composer" data-form="chat" novalidate><textarea name="message" rows="1" placeholder="Ask a question…" aria-label="Message" dir="auto"></textarea><button class="btn primary" type="submit" aria-label="Send">${icon('send')}</button></form></div>`,
      after: () => { const m = $('#msgs'); m.scrollTop = m.scrollHeight; const ta = $('.composer textarea'); ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ta.form.requestSubmit(); } }); ta.addEventListener('input', () => { ta.style.height = 'auto'; ta.style.height = Math.min(160, ta.scrollHeight) + 'px'; }); },
    };
  };
  SP.actions['chat-suggest'] = (el) => { const ta = $('.composer textarea'); ta.value = el.textContent; ta.form.requestSubmit(); };
  SP.forms.chat = async (f) => {
    const msg = f.message.value.trim(); if (!msg) return;
    const box = $('#msgs'); const empty = $('.empty', box); if (empty) empty.remove();
    const sug = $('#suggest'); if (sug) sug.classList.add('hidden');
    box.insertAdjacentHTML('beforeend', `<div class="msg user"><span dir="auto">${esc(msg)}</span></div><div class="msg assistant" id="typing"><div class="typing"><i></i><i></i><i></i></div></div>`);
    f.message.value = ''; f.message.style.height = 'auto'; box.scrollTop = box.scrollHeight;
    try {
      const r = await api(`/guides/${gid()}/chat`, { method: 'POST', json: { message: msg } });
      $('#typing').outerHTML = `<div class="msg assistant">${SP.md(r.reply)}</div>`;
    } catch (e) {
      $('#typing').outerHTML = `<div class="msg assistant" style="color:var(--rose)">${esc(e.message)}</div>`;
    }
    box.scrollTop = box.scrollHeight; f.message.focus();
  };
  SP.actions['chat-clear'] = async () => { if (!(await SP.confirm('Clear this conversation?', { label: 'Clear' }))) return; await api(`/guides/${gid()}/chat`, { method: 'DELETE' }); SP.render(); };

  /* ================= Progress ================= */
  SP.views.progress = async () => {
    const need = SP.needGuide();
    if (need) return `<div class="page-head"><div><h1>Progress</h1></div></div><div class="card">${need}</div>`;
    const p = await api(`/guides/${gid()}/progress`);
    const o = p.overall, days = p.study_time.days, max = Math.max(30, ...days.map((d) => d.minutes));
    const last7 = days.slice(-7).reduce((s, d) => s + d.minutes, 0);
    const att = p.quiz.attempts;
    let line = '<p class="muted small">Take a quiz to see your scores here.</p>';
    if (att.length) {
      const W = 600, H = 150, n = att.length, x = (i) => (n === 1 ? W / 2 : 20 + (i * (W - 40)) / (n - 1)), y = (v) => H - 10 - (v / 100) * (H - 30);
      line = `<svg class="line-chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Quiz scores over time">${[0, 50, 100].map((g) => `<line x1="0" x2="${W}" y1="${y(g)}" y2="${y(g)}" stroke="var(--border)" stroke-dasharray="3 4"/>`).join('')}<polyline fill="none" stroke="var(--accent)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" points="${att.map((a, i) => `${x(i)},${y(a.pct)}`).join(' ')}"/>${att.map((a, i) => `<circle cx="${x(i)}" cy="${y(a.pct)}" r="5" fill="var(--surface)" stroke="var(--accent)" stroke-width="3"><title>${esc(a.title)}: ${a.pct}%</title></circle>`).join('')}</svg>`;
    }
    const topicList = (a, cls, empty) => a.length ? a.map((t) => `<div class="item"><div class="grow"><div class="title" dir="auto">${esc(t.name)}</div>${SP.bar(t.pct, cls)}</div><b>${t.pct}%</b><a class="btn sm" href="#/explain/${t.id}">${icon('sparkles')}</a></div>`).join('') : `<p class="muted small">${empty}</p>`;
    return `<div class="page-head"><div><h1>Progress</h1><p>${esc(SP.guide().title)}</p></div><a class="btn" href="/api/guides/${gid()}/export.pdf" download>${icon('download')}Export plan as PDF</a></div>
      <div class="grid c4" style="margin-bottom:16px">
        <div class="card"><div class="row" style="gap:14px">${SP.ring(o.pct, 80, 9, o.pct + '%')}<div class="stat"><b>${o.done}/${o.total}</b><span>topics done</span></div></div></div>
        <div class="card stat"><span>Lessons</span><b>${p.lessons_done}<small class="muted" style="font-size:15px"> / ${p.lessons_total}</small></b><span class="tiny">${p.lessons_total - p.lessons_done} remaining</span></div>
        <div class="card stat"><span>Study time</span><b>${SP.dur(p.study_time.total)}</b><span class="tiny">${SP.dur(last7)} in the last 7 days</span></div>
        <div class="card stat"><span>Avg quiz score</span><b>${p.quiz.average == null ? '—' : p.quiz.average + '%'}</b><span class="tiny">${icon('flame')} ${SP.plural(p.streak, 'day')} streak</span></div></div>
      <div class="grid c2" style="margin-bottom:16px">
        <div class="card"><div class="card-head"><h2>Subjects</h2></div>${p.subjects.map((s) => `<div class="subject-row"><div style="min-width:0"><div style="font-weight:600" dir="auto">${esc(s.name)}</div><div class="tiny muted">${s.done}/${s.total} topics · ${s.lessons_done}/${s.lessons_total} lessons</div></div>${SP.bar(s.pct, s.pct === 100 ? 'green' : '')}<b>${s.pct}%</b></div>`).join('') || '<p class="muted small">No subjects.</p>'}</div>
        <div class="card"><div class="card-head"><h2>Study time · last 14 days</h2></div><div class="bars">${days.map((d) => `<div class="b" title="${d.date}: ${SP.dur(d.minutes)}"><i class="${d.minutes ? '' : 'zero'}" style="height:${Math.max(2, (d.minutes / max) * 100)}%"></i><span>${SP.parse(d.date).getDate()}</span></div>`).join('')}</div></div></div>
      <div class="card" style="margin-bottom:16px"><div class="card-head"><h2>Quiz scores</h2></div>${line}</div>
      <div class="grid c2"><div class="card"><div class="card-head"><h2>💪 Strongest topics</h2></div>${topicList(p.strong, 'green', 'Strong topics appear after you take quizzes.')}</div><div class="card"><div class="card-head"><h2>🎯 Needs improvement</h2></div>${topicList(p.weak, '', 'Nothing flagged — or no quizzes taken yet.')}</div></div>`;
  };

  /* ================= Settings ================= */
  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  SP.views.settings = async () => {
    const u = SP.state.user, s = u.settings, ai = (await api('/ai/status'));
    SP.state.ai = ai;
    const sel = new Set(s.study_days);
    return {
      html: `<div class="page-head"><div><h1>Settings</h1></div></div>
      <div class="grid c2">
        <form class="card form" data-form="profile"><h2>Profile</h2><label class="field">Name<input type="text" name="name" value="${esc(u.name)}" maxlength="80" required></label><label class="field">Email<input type="email" value="${esc(u.email)}" disabled></label>
          <div><div class="small muted" style="font-weight:550;margin-bottom:6px">Appearance</div><div class="seg" id="theme-seg">${['system', 'light', 'dark'].map((t) => `<button type="button" data-act="set-theme" data-t="${t}" class="${(s.theme || 'system') === t ? 'on' : ''}">${t[0].toUpperCase() + t.slice(1)}</button>`).join('')}</div></div>
          <div class="err" data-err></div><div><button class="btn primary" type="submit">Save profile</button></div></form>
        <form class="card form" data-form="study-prefs"><h2>Study preferences</h2>
          <div><div class="small muted" style="font-weight:550;margin-bottom:6px">Days I can study</div><div class="chips" id="pref-days">${DAYS.map((d, i) => `<button type="button" class="chip-btn ${sel.has(i) ? 'on' : ''}" data-act="toggle-day" data-i="${i}">${d}</button>`).join('')}</div></div>
          <div class="form-row"><label class="field">Hours per day<input type="number" name="hours" min="0.5" max="16" step="0.5" value="${s.hours_per_day}"></label><label class="field">Session length (min)<input type="number" name="session" min="15" max="180" step="5" value="${s.session_minutes}"></label></div>
          <div class="form-row"><label class="field">Daily study goal (min)<input type="number" name="goal" min="15" max="960" step="5" value="${s.daily_goal_minutes}"></label><label class="field">Week starts on<select name="ws">${[[0, 'Monday'], [6, 'Sunday'], [5, 'Saturday']].map(([v, l]) => `<option value="${v}" ${s.week_start === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
          <div class="err" data-err></div><div><button class="btn primary" type="submit">Save preferences</button></div><p class="tiny muted">Regenerate your schedule from the Calendar page to apply changes.</p></form>
        <form class="card form" data-form="password"><h2>Change password</h2><label class="field">Current password<input type="password" name="current" autocomplete="current-password" required></label><label class="field">New password<input type="password" name="new" minlength="8" autocomplete="new-password" required></label><div class="err" data-err></div><div><button class="btn" type="submit">Update password</button></div></form>
        <div class="card form"><h2>AI connection</h2>
          <div class="row"><span class="chip ${ai.configured ? 'green' : 'rose'}">${ai.mock ? 'Test mode (mock AI)' : ai.configured ? 'Connected' : 'Not connected'}</span>${ai.configured && !ai.mock ? `<span class="small muted">Model: ${esc(ai.model)}</span>` : ''}</div>
          <p class="small muted">The API key lives only on the server in the <code>.env</code> file and is never sent to your browser. ${ai.configured ? '' : 'Add <code>ANTHROPIC_API_KEY=…</code> to <code>.env</code> and restart the server — see the README.'}</p></div>
      </div>`,
    };
  };
  SP.actions['set-theme'] = async (el) => {
    const t = el.dataset.t; SP.applyTheme(t); SP.state.user.settings.theme = t;
    $$('#theme-seg button').forEach((b) => b.classList.toggle('on', b === el)); SP.renderNavFoot();
    api('/me', { method: 'PATCH', json: { settings: { theme: t } } }).catch(SP.fail);
  };
  SP.forms.profile = async (f) => { const d = await api('/me', { method: 'PATCH', json: { name: f.name.value } }); SP.state.user = d.user; SP.renderNavFoot(); SP.toast('Profile saved', 'ok'); };
  SP.forms['study-prefs'] = async (f) => {
    const days = $$('#pref-days .on').map((b) => +b.dataset.i);
    const d = await api('/me', { method: 'PATCH', json: { settings: { study_days: days, hours_per_day: +f.hours.value, session_minutes: +f.session.value, daily_goal_minutes: +f.goal.value, week_start: +f.ws.value } } });
    SP.state.user = d.user; SP.toast('Preferences saved', 'ok');
  };
  SP.forms.password = async (f) => { await api('/me/password', { method: 'POST', json: { current: f.current.value, new: f.new.value } }); f.reset(); SP.toast('Password updated', 'ok'); };
})();
