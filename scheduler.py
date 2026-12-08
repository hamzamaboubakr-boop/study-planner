"""Study schedule generator.

Deterministic planner (so schedules are predictable and always realistic):
  * only uses the student's available weekdays and hours per day
  * splits long / hard topics into several sessions on different days
  * never puts more than MAX_TOPICS_PER_DAY different topics on one day
  * keeps roughly the last quarter of the window for revision + practice tests
  * leaves the final day before an exam for a light final review
"""
import datetime as dt
import math

MAX_TOPICS_PER_DAY = 3
MIN_CHUNK = 15


def _order(t):
    return t.get("order", (t["subject_id"], t["position"]))


def _d(s):
    return dt.date.fromisoformat(s)


def _iso(d):
    return d.isoformat()


def study_days(start, end_excl, weekdays):
    out, d = [], start
    while d < end_excl:
        if d.weekday() in weekdays:
            out.append(d)
        d += dt.timedelta(days=1)
    return out


def _chunks_for(topic, session):
    est = max(10, int(topic["est_minutes"]))
    hard = topic["difficulty"] == "hard"
    parts = max(1, math.ceil(est / max(session, MIN_CHUNK)))
    if hard and parts < 2 and est >= 2 * MIN_CHUNK:
        parts = 2
    size = int(math.ceil(est / parts / 5.0) * 5)
    chunks = []
    for i in range(parts):
        title = topic["name"] if parts == 1 else f"{topic['name']} (part {i + 1}/{parts})"
        chunks.append({"topic_id": topic["id"], "title": title, "kind": "study", "duration": max(10, size), "part": i, "parts": parts,
                       "hard": hard})
    return chunks


def _sequence(topics, session):
    """Course order, but later parts of split topics are pushed back by two topics so
    difficult material is spread over several days (spaced exposure)."""
    seq, delayed = [], []
    for t in topics:
        cs = _chunks_for(t, session)
        seq.append(cs[0])
        for c in cs[1:]:
            delayed.append([2, c])
        for item in list(delayed):
            if item[1]["topic_id"] == t["id"]:
                continue
            item[0] -= 1
            if item[0] <= 0:
                seq.append(item[1])
                delayed.remove(item)
    for _, c in delayed:
        seq.append(c)
    return seq


class Planner:
    def __init__(self, today, prefs, existing_load):
        self.today = today
        self.weekdays = set(prefs.get("study_days", [0, 1, 2, 3, 4, 5, 6]))
        self.cap = max(30, int(float(prefs.get("hours_per_day", 2)) * 60))
        self.session = max(15, int(prefs.get("session_minutes", 45)))
        self.load = dict(existing_load or {})     # iso -> minutes
        self.topics_on = {}                       # iso -> set(topic ids)
        self.events = []
        self.warnings = []

    def free(self, d, limit=None):
        return (limit or self.cap) - self.load.get(_iso(d), 0)

    def place(self, d, item):
        iso = _iso(d)
        ev = dict(item)
        ev["date"] = iso
        self.events.append(ev)
        self.load[iso] = self.load.get(iso, 0) + ev["duration"]
        if ev.get("topic_id") and ev["kind"] == "study":
            self.topics_on.setdefault(iso, set()).add(ev["topic_id"])

    def can_take(self, d, item, limit=None):
        iso = _iso(d)
        fits = self.free(d, limit) >= item["duration"] or self.load.get(iso, 0) == 0
        if item["kind"] == "study":
            on = self.topics_on.get(iso, set())
            if item["topic_id"] not in on and len(on) >= MAX_TOPICS_PER_DAY:
                return False
        return fits

    # ---- learning phase -------------------------------------------------
    def fill_learning(self, seq, days, overflow_days):
        if not days:
            return seq
        total = sum(c["duration"] for c in seq)
        room = sum(max(0, self.free(d)) for d in days)
        target = self.cap
        if room > 0 and total < room:
            # spread evenly instead of cramming the first days
            target = max(MIN_CHUNK * 2, min(self.cap, int(math.ceil(total / len(days) / 5.0) * 5) + 10))
        last_day_of_topic = {}
        di = 0
        left = []
        for item in seq:
            placed = False
            start = di
            if item["part"] > 0 and item["topic_id"] in last_day_of_topic:
                start = max(start, last_day_of_topic[item["topic_id"]] + 1)
            for j in range(start, len(days)):
                d = days[j]
                load = self.load.get(_iso(d), 0)
                if self.can_take(d, item) and (load + item["duration"] <= target or load == 0):
                    self.place(d, item)
                    last_day_of_topic[item["topic_id"]] = j
                    di = j
                    placed = True
                    break
            if not placed:
                left.append(item)
        # overflow: least-loaded eligible day, up to 1.4x capacity
        still = []
        for item in left:
            pool = sorted(overflow_days, key=lambda d: self.load.get(_iso(d), 0))
            ok = False
            for d in pool:
                if self.can_take(d, item, limit=int(self.cap * 1.4)):
                    self.place(d, item)
                    ok = True
                    break
            if not ok:
                still.append(item)
        return still

    # ---- revision phase -------------------------------------------------
    def fill_items(self, items, days, fallback_days=None):
        """Spread items (in order) across days respecting capacity."""
        if not items:
            return []
        if not days:
            days = fallback_days or []
        if not days:
            return items
        total = sum(i["duration"] for i in items)
        per_day = max(20, int(math.ceil(total / len(days) / 5.0) * 5))
        di, left = 0, []
        for item in items:
            placed = False
            for j in range(di, len(days)):
                d = days[j]
                load = self.load.get(_iso(d), 0)
                soft_limit = min(self.cap, max(per_day + 20, item["duration"]))
                if load == 0 or (load + item["duration"] <= soft_limit and self.free(d) >= item["duration"]):
                    self.place(d, item)
                    di = j
                    placed = True
                    break
            if not placed:
                # take the least loaded day within 1.3x capacity
                for d in sorted(days, key=lambda x: self.load.get(_iso(x), 0)):
                    if self.free(d, int(self.cap * 1.3)) >= item["duration"]:
                        self.place(d, item)
                        placed = True
                        break
            if not placed:
                left.append(item)
        return left


def build_schedule(topics, chapters, subjects, exams, prefs, today, existing_load=None):
    """
    topics:   [{id,name,est_minutes,difficulty,subject_id,chapter_id,position}] -- only topics still to learn
    chapters: [{id,name,subject_id}] ; subjects: [{id,name}]
    exams:    [{id,title,date,subject_id|None}]
    Returns (events, warnings).
    """
    pl = Planner(today, prefs, existing_load)
    exams = sorted([e for e in exams if _d(e["date"]) > today], key=lambda e: e["date"])
    # assign every topic to the earliest exam that covers it
    groups, loose = [], []
    assigned = set()
    for e in exams:
        ts = [t for t in topics if t["id"] not in assigned and (e["subject_id"] is None or t["subject_id"] == e["subject_id"])]
        for t in ts:
            assigned.add(t["id"])
        groups.append((e, ts))
    loose = [t for t in topics if t["id"] not in assigned]

    def window_start():
        if pl.weekdays and today.weekday() in pl.weekdays and pl.free(today) >= MIN_CHUNK:
            return today
        return today + dt.timedelta(days=1)

    start = window_start()

    def revision_items(ts, with_final_practice):
        chs = {}
        for t in ts:
            chs.setdefault(t["chapter_id"], []).append(t)
        ch_names = {c["id"]: c for c in chapters}
        sub_names = {s["id"]: s["name"] for s in subjects}
        rev = []
        for cid, tl in chs.items():
            c = ch_names.get(cid)
            if not c:
                continue
            mins = int(min(40, max(15, sum(t["est_minutes"] for t in tl) * 0.25) // 5 * 5))
            rev.append({"topic_id": None, "title": f"Revise: {c['name']}", "kind": "revision", "duration": mins,
                        "ref_type": "chapter", "ref_id": cid, "part": 0, "hard": False})
        practice = []
        by_sub = {}
        for t in ts:
            by_sub.setdefault(t["subject_id"], []).append(t)
        for sid, tl in by_sub.items():
            mins = 45 if len(tl) > 8 else 30
            practice.append({"topic_id": None, "title": f"Practice test: {sub_names.get(sid, 'Subject')}", "kind": "practice",
                             "duration": mins, "ref_type": "subject", "ref_id": sid, "part": 0, "hard": False})
        if with_final_practice and len(by_sub) > 1:
            practice.append({"topic_id": None, "title": "Mixed practice test (all subjects)", "kind": "practice", "duration": 45,
                             "ref_type": "subject", "ref_id": 0, "part": 0, "hard": False})
        return rev, practice

    for exam, ts in groups:
        days = study_days(start, _d(exam["date"]), pl.weekdays)
        if not days:
            if ts:
                pl.warnings.append(f"No study days are available before \"{exam['title']}\" ({exam['date']}). "
                                   "Pick more study days or move the exam date.")
            continue
        n = len(days)
        r = 0 if n < 2 else max(1, int(round(n * 0.25)))
        if n >= 3:
            r = max(r, 2)
        rev_preview, prac_preview = revision_items(ts, True)
        need = sum(i["duration"] for i in rev_preview + prac_preview)
        r_need = int(math.ceil(need / (pl.cap * 0.8))) + 1      # +1 = final review day
        r = min(max(r, r_need), max(1, n // 2)) if n >= 2 else r
        learn_days = days[: n - r] or days
        rev_days = days[n - r:] if r else []
        final_day = rev_days[-1] if rev_days else None
        mid_rev_days = rev_days[:-1] if len(rev_days) > 1 else []
        seq = _sequence(sorted(ts, key=_order), pl.session)
        rest = pl.fill_learning(seq, learn_days, learn_days + mid_rev_days)
        scheduled_ts = [t for t in ts]
        rev, practice = revision_items(scheduled_ts, True)
        items = rev + practice
        leftover = pl.fill_items(items, mid_rev_days or rev_days or learn_days[-2:] or learn_days)
        if final_day is not None:
            fin = {"topic_id": None, "title": f"Final review: {exam['title']}", "kind": "revision", "duration": min(30, pl.cap),
                   "ref_type": None, "ref_id": None, "part": 0, "hard": False}
            pl.place(final_day, fin)
        if rest or leftover:
            need = sum(i["duration"] for i in rest + leftover)
            pl.warnings.append(
                f"Not everything fits before \"{exam['title']}\": about {int(math.ceil(need / 60.0))} more study hour(s) are needed. "
                "Add study days, more hours per day, or a later exam date.")

    if loose:
        total = sum(t["est_minutes"] for t in loose)
        approx_days = max(1, int(math.ceil(total / (pl.cap * 0.85))))
        seqs = _sequence(sorted(loose, key=_order), pl.session)
        horizon = start + dt.timedelta(days=max(14, int(approx_days * 7 / max(1, len(pl.weekdays))) * 2 + 21))
        days = study_days(start, horizon, pl.weekdays)
        rest = pl.fill_learning(seqs, days, days)
        last_learning = max((e["date"] for e in pl.events if e["topic_id"] in {t["id"] for t in loose}), default=None)
        if last_learning:
            after = study_days(_d(last_learning) + dt.timedelta(days=1), _d(last_learning) + dt.timedelta(days=21), pl.weekdays)
            rev, practice = revision_items(loose, False)
            pl.fill_items(rev + practice, after[:6])
        if rest:
            pl.warnings.append("Some topics could not be scheduled in the next few weeks with your current availability.")

    # stable order within days: study first, then revision, practice
    order = {"study": 0, "revision": 1, "practice": 2}
    pl.events.sort(key=lambda e: (e["date"], order.get(e["kind"], 3)))
    pos = {}
    for e in pl.events:
        pos[e["date"]] = pos.get(e["date"], 0) + 1
        e["position"] = pos[e["date"]]
    return pl.events, pl.warnings
