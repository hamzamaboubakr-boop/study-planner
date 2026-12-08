"""AI Study Planner - Flask backend.

Run:  python app.py      (see README.md)
"""
import datetime as dt
import json
import os
import re
import secrets
import threading
import time
import uuid
from collections import defaultdict

from flask import Flask, g, jsonify, request, send_file, send_from_directory, session
from werkzeug.exceptions import HTTPException
from werkzeug.security import check_password_hash, generate_password_hash
from werkzeug.utils import secure_filename

import ai
import db
import extract
import retrieval
import scheduler

BASE_DIR = os.path.dirname(os.path.abspath(__file__))


# --------------------------------------------------------------------------- config
def load_env():
    path = os.path.join(BASE_DIR, ".env")
    if not os.path.exists(path):
        return
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            v = v.strip().strip('"').strip("'")
            os.environ.setdefault(k.strip(), v)


load_env()
db.init()


def secret_key():
    if os.environ.get("SECRET_KEY"):
        return os.environ["SECRET_KEY"]
    p = os.path.join(db.DATA_DIR, "secret_key")
    if os.path.exists(p):
        return open(p).read().strip()
    k = secrets.token_hex(32)
    with open(p, "w") as f:
        f.write(k)
    os.chmod(p, 0o600)
    return k


app = Flask(__name__, static_folder="static", static_url_path="/static")
app.config.update(
    SECRET_KEY=secret_key(),
    MAX_CONTENT_LENGTH=int(os.environ.get("MAX_UPLOAD_MB", "100")) * 1024 * 1024,
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=os.environ.get("COOKIE_SECURE", "0") == "1",
    PERMANENT_SESSION_LIFETIME=dt.timedelta(days=30),
    JSON_AS_ASCII=False,
)

DEFAULT_SETTINGS = {
    "theme": "system", "study_days": [0, 1, 2, 3, 4, 5, 6], "hours_per_day": 2, "session_minutes": 45,
    "daily_goal_minutes": 120, "week_start": 0, "notifications": False,
}
REVIEW_STEPS = [1, 3, 7, 14, 30]


# --------------------------------------------------------------------------- helpers
def conn():
    if "db" not in g:
        g.db = db.connect()
    return g.db


@app.teardown_appcontext
def close_db(_):
    c = g.pop("db", None)
    if c is not None:
        c.close()


def q(sql, args=()):
    return [dict(r) for r in conn().execute(sql, args).fetchall()]


def q1(sql, args=()):
    r = conn().execute(sql, args).fetchone()
    return dict(r) if r else None


def run(sql, args=()):
    cur = conn().execute(sql, args)
    conn().commit()
    return cur.lastrowid


class ApiError(Exception):
    def __init__(self, msg, code=400):
        self.msg, self.code = msg, code


def uid():
    u = session.get("uid")
    if not u:
        raise ApiError("Please sign in.", 401)
    return u


def body():
    d = request.get_json(silent=True)
    return d if isinstance(d, dict) else {}


def today():
    h = request.headers.get("X-Client-Date", "")
    try:
        return dt.date.fromisoformat(h)
    except Exception:
        return dt.date.today()


def parse_date(s, field="date"):
    try:
        return dt.date.fromisoformat(str(s)[:10]).isoformat()
    except Exception:
        raise ApiError(f"Invalid {field}.")


def clean_str(v, field, maxlen=300, required=True):
    v = (v or "").strip() if isinstance(v, str) else ""
    if required and not v:
        raise ApiError(f"{field} is required.")
    return v[:maxlen]


def get_guide(gid):
    gd = q1("SELECT * FROM guides WHERE id=? AND user_id=?", (gid, uid()))
    if not gd:
        raise ApiError("Study guide not found.", 404)
    return gd


def get_topic(tid):
    t = q1("""SELECT t.* FROM topics t JOIN guides g ON g.id=t.guide_id WHERE t.id=? AND g.user_id=?""", (tid, uid()))
    if not t:
        raise ApiError("Topic not found.", 404)
    return t


def get_event(eid):
    e = q1("SELECT * FROM events WHERE id=? AND user_id=?", (eid, uid()))
    if not e:
        raise ApiError("Event not found.", 404)
    return e


def user_settings():
    u = q1("SELECT settings FROM users WHERE id=?", (uid(),))
    s = dict(DEFAULT_SETTINGS)
    try:
        s.update(json.loads(u["settings"] or "{}"))
    except Exception:
        pass
    return s


def jload(s, default):
    try:
        return json.loads(s)
    except Exception:
        return default


def topic_view(t):
    t = dict(t)
    t["completed"] = bool(t["completed"])
    t["custom"] = bool(t["custom"])
    t["key_terms"] = jload(t.get("key_terms", "[]"), [])
    t["objectives"] = jload(t.get("objectives", "[]"), [])
    return t


def breadcrumb(t):
    r = q1("""SELECT s.name sn, c.name cn, l.name ln FROM lessons l JOIN chapters c ON c.id=l.chapter_id
              JOIN subjects s ON s.id=c.subject_id WHERE l.id=?""", (t["lesson_id"],))
    return f"{r['sn']} › {r['cn']} › {r['ln']}" if r else ""


# --------------------------------------------------------------------------- security / errors
@app.before_request
def guard():
    if request.path.startswith("/api/") and request.method not in ("GET", "HEAD", "OPTIONS"):
        # custom header forces a CORS preflight for cross-site requests (CSRF protection)
        if request.headers.get("X-Requested-With") != "StudyPlanner":
            return jsonify(error="Invalid request."), 403


@app.after_request
def headers(resp):
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["X-Frame-Options"] = "DENY"
    resp.headers["Referrer-Policy"] = "same-origin"
    resp.headers["Content-Security-Policy"] = ("default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; "
                                               "script-src 'self'; frame-ancestors 'none'")
    if request.path.startswith("/static") or request.path == "/":
        resp.headers["Cache-Control"] = "no-cache"
    return resp


@app.errorhandler(ApiError)
def on_api_error(e):
    return jsonify(error=e.msg), e.code


@app.errorhandler(ai.AINotConfigured)
def on_ai_missing(e):
    return jsonify(error=str(e), code="ai_not_configured"), 503


@app.errorhandler(ai.AIError)
def on_ai_error(e):
    return jsonify(error=str(e), code="ai_error"), 502


@app.errorhandler(413)
def on_too_big(e):
    return jsonify(error="Upload too large. Reduce the number or size of files."), 413


@app.errorhandler(HTTPException)
def on_http(e):
    if request.path.startswith("/api/"):
        return jsonify(error=e.description), e.code
    return e


@app.errorhandler(Exception)
def on_exception(e):
    app.logger.exception("Unhandled error")
    return jsonify(error="Something went wrong on the server. Please try again."), 500


# --------------------------------------------------------------------------- pages
@app.get("/")
def index():
    return send_from_directory(app.static_folder, "index.html")


# --------------------------------------------------------------------------- auth
_attempts = defaultdict(list)


def throttle(key, limit=10, window=600):
    now = time.time()
    _attempts[key] = [t for t in _attempts[key] if now - t < window]
    if len(_attempts[key]) >= limit:
        raise ApiError("Too many attempts. Please wait a few minutes and try again.", 429)
    _attempts[key].append(now)


def user_view(u):
    s = dict(DEFAULT_SETTINGS)
    s.update(jload(u["settings"], {}))
    return {"id": u["id"], "name": u["name"], "email": u["email"], "settings": s}


@app.post("/api/auth/register")
def register():
    d = body()
    email = clean_str(d.get("email"), "Email", 200).lower()
    name = clean_str(d.get("name"), "Name", 80)
    pw = d.get("password") or ""
    if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", email):
        raise ApiError("Enter a valid email address.")
    if len(pw) < 8:
        raise ApiError("Password must be at least 8 characters.")
    throttle("reg:" + (request.remote_addr or ""), 20)
    if q1("SELECT id FROM users WHERE email=?", (email,)):
        raise ApiError("An account with this email already exists.", 409)
    uid_ = run("INSERT INTO users(email,name,pw_hash,settings) VALUES(?,?,?,?)",
               (email, name, generate_password_hash(pw), json.dumps({"theme": "system"})))
    session.clear()
    session["uid"] = uid_
    session.permanent = True
    return jsonify(user=user_view(q1("SELECT * FROM users WHERE id=?", (uid_,))))


@app.post("/api/auth/login")
def login():
    d = body()
    email = (d.get("email") or "").strip().lower()
    throttle(f"login:{request.remote_addr}:{email}")
    u = q1("SELECT * FROM users WHERE email=?", (email,))
    if not u or not check_password_hash(u["pw_hash"], d.get("password") or ""):
        raise ApiError("Incorrect email or password.", 401)
    session.clear()
    session["uid"] = u["id"]
    session.permanent = True
    return jsonify(user=user_view(u))


@app.post("/api/auth/logout")
def logout():
    session.clear()
    return jsonify(ok=True)


@app.get("/api/me")
def me():
    u = q1("SELECT * FROM users WHERE id=?", (session.get("uid") or 0,))
    if not u:
        return jsonify(user=None)
    return jsonify(user=user_view(u), ai=ai.status())


@app.patch("/api/me")
def update_me():
    uid()
    d = body()
    u = q1("SELECT * FROM users WHERE id=?", (uid(),))
    name = clean_str(d["name"], "Name", 80) if "name" in d else u["name"]
    s = user_settings()
    inc = d.get("settings") or {}
    if "theme" in inc and inc["theme"] in ("system", "light", "dark"):
        s["theme"] = inc["theme"]
    if "study_days" in inc:
        days = sorted({int(x) for x in inc["study_days"] if str(x).isdigit() and 0 <= int(x) <= 6})
        if not days:
            raise ApiError("Choose at least one study day.")
        s["study_days"] = days
    for key, lo, hi, cast in (("hours_per_day", 0.5, 16, float), ("session_minutes", 15, 180, int),
                              ("daily_goal_minutes", 15, 960, int)):
        if key in inc:
            try:
                v = cast(inc[key])
            except Exception:
                raise ApiError(f"Invalid {key}.")
            if not lo <= v <= hi:
                raise ApiError(f"{key.replace('_', ' ').capitalize()} must be between {lo} and {hi}.")
            s[key] = v
    if "week_start" in inc and inc["week_start"] in (0, 5, 6):
        s["week_start"] = inc["week_start"]
    if "notifications" in inc:
        s["notifications"] = bool(inc["notifications"])
    run("UPDATE users SET name=?, settings=? WHERE id=?", (name, json.dumps(s), uid()))
    return jsonify(user=user_view(q1("SELECT * FROM users WHERE id=?", (uid(),))))


@app.post("/api/me/password")
def change_password():
    d = body()
    u = q1("SELECT * FROM users WHERE id=?", (uid(),))
    if not check_password_hash(u["pw_hash"], d.get("current") or ""):
        raise ApiError("Current password is incorrect.", 403)
    if len(d.get("new") or "") < 8:
        raise ApiError("New password must be at least 8 characters.")
    run("UPDATE users SET pw_hash=? WHERE id=?", (generate_password_hash(d["new"]), uid()))
    return jsonify(ok=True)


@app.get("/api/ai/status")
def ai_status():
    uid()
    return jsonify(ai.status())


# --------------------------------------------------------------------------- guides & analysis
def guide_view(gd):
    out = {k: gd[k] for k in ("id", "title", "status", "progress_note", "progress_pct", "error", "summary", "created_at")}
    out["files"] = q("SELECT id, filename, size, chars, note FROM files WHERE guide_id=?", (gd["id"],))
    st = q1("""SELECT COUNT(*) total, COALESCE(SUM(completed),0) done FROM topics WHERE guide_id=?""", (gd["id"],))
    out["topics_total"], out["topics_done"] = st["total"], st["done"]
    return out


@app.get("/api/guides")
def list_guides():
    rows = q("SELECT * FROM guides WHERE user_id=? ORDER BY id DESC", (uid(),))
    return jsonify(guides=[guide_view(r) for r in rows])


@app.get("/api/guides/<int:gid>")
def get_guide_route(gid):
    return jsonify(guide=guide_view(get_guide(gid)))


@app.post("/api/guides")
def upload_guide():
    user = uid()
    files = [f for f in request.files.getlist("files") if f and f.filename]
    if not files:
        raise ApiError("Choose at least one file to upload.")
    if len(files) > 20:
        raise ApiError("Please upload at most 20 files at a time.")
    for f in files:
        ext = os.path.splitext(f.filename)[1].lower()
        if ext not in extract.ALLOWED_EXT:
            raise ApiError(f"'{f.filename}' is not supported. Use PDF, DOCX, PPTX, images, or text files.")
    title = (request.form.get("title") or "").strip()[:120]
    if not title:
        title = os.path.splitext(files[0].filename)[0][:120] or "Untitled study guide"
    gid = run("INSERT INTO guides(user_id,title,status,progress_note) VALUES(?,?,?,?)",
              (user, title, "pending", "Uploaded"))
    per_file_max = 40 * 1024 * 1024
    for f in files:
        orig = secure_filename(f.filename) or "file"
        ext = os.path.splitext(f.filename)[1].lower()
        stored = f"{uuid.uuid4().hex}{ext}"
        path = os.path.join(db.UPLOAD_DIR, stored)
        f.save(path)
        size = os.path.getsize(path)
        if size > per_file_max:
            os.remove(path)
            run("DELETE FROM guides WHERE id=?", (gid,))
            raise ApiError(f"'{f.filename}' is larger than 40 MB.")
        run("INSERT INTO files(guide_id,filename,stored_name,mime,size) VALUES(?,?,?,?,?)",
            (gid, f.filename[:200] or orig, stored, f.mimetype or "", size))
    run("UPDATE guides SET status='analyzing', progress_note='Starting…', progress_pct=2 WHERE id=?", (gid,))
    threading.Thread(target=analyze_guide, args=(gid, not request.form.get("title")), daemon=True).start()
    return jsonify(guide=guide_view(get_guide(gid))), 201


@app.post("/api/guides/<int:gid>/reanalyze")
def reanalyze(gid):
    gd = get_guide(gid)
    if gd["status"] == "analyzing":
        raise ApiError("This guide is already being analyzed.")
    if not ai.configured():
        raise ai.AINotConfigured("AI is not configured. Add ANTHROPIC_API_KEY to the server's .env file and restart.")
    run("UPDATE guides SET status='analyzing', progress_note='Starting…', progress_pct=2, error=NULL WHERE id=?", (gid,))
    threading.Thread(target=analyze_guide, args=(gid, False), daemon=True).start()
    return jsonify(guide=guide_view(get_guide(gid)))


@app.patch("/api/guides/<int:gid>")
def rename_guide(gid):
    get_guide(gid)
    run("UPDATE guides SET title=? WHERE id=?", (clean_str(body().get("title"), "Title", 120), gid))
    return jsonify(guide=guide_view(get_guide(gid)))


@app.delete("/api/guides/<int:gid>")
def delete_guide(gid):
    get_guide(gid)
    for f in q("SELECT stored_name FROM files WHERE guide_id=?", (gid,)):
        try:
            os.remove(os.path.join(db.UPLOAD_DIR, f["stored_name"]))
        except OSError:
            pass
    run("DELETE FROM guides WHERE id=?", (gid,))
    return jsonify(ok=True)


def split_text(text, size=22000):
    paras = re.split(r"\n\s*\n", text)
    chunks, cur = [], ""
    for p in paras:
        if len(p) > size:
            for i in range(0, len(p), size):
                if cur:
                    chunks.append(cur)
                    cur = ""
                chunks.append(p[i:i + size])
            continue
        if len(cur) + len(p) + 2 > size and cur:
            chunks.append(cur)
            cur = p
        else:
            cur = (cur + "\n\n" + p) if cur else p
    if cur:
        chunks.append(cur)
    return chunks


def norm(s):
    return re.sub(r"\s+", " ", (s or "").strip().lower())


def analyze_chunk_safe(text, outline, names, depth=0):
    try:
        return [ai.analyze_chunk(text, outline, names)]
    except ai.AITruncated:
        if depth >= 2 or len(text) < 3000:
            raise ai.AIError("The material is too dense to analyze in one pass. Try splitting the file.")
        mid = text.rfind("\n\n", 0, len(text) // 2 + 2000)
        mid = mid if mid > 500 else len(text) // 2
        return analyze_chunk_safe(text[:mid], outline, names, depth + 1) + \
            analyze_chunk_safe(text[mid:], outline, names, depth + 1)


def outline_text(struct):
    lines = []
    for s in struct["subjects"]:
        lines.append(f"Subject: {s['name']}")
        for c in s["chapters"]:
            lines.append(f"  Chapter: {c['name']}")
    return "\n".join(lines)[:3000]


def merge_result(struct, res):
    if not isinstance(res, dict):
        return
    if res.get("title") and not struct["title"]:
        struct["title"] = str(res["title"])[:120]
    if res.get("summary"):
        struct["summary"] = (struct["summary"] + " " + str(res["summary"])).strip()[:1200] if struct["summary"] else str(res["summary"])[:1200]
    for s in res.get("subjects") or []:
        sname = str(s.get("name") or "General")[:150]
        so = next((x for x in struct["subjects"] if norm(x["name"]) == norm(sname)), None)
        if not so:
            so = {"name": sname, "chapters": []}
            struct["subjects"].append(so)
        for c in s.get("chapters") or []:
            cname = str(c.get("name") or "Overview")[:150]
            co = next((x for x in so["chapters"] if norm(x["name"]) == norm(cname)), None)
            if not co:
                co = {"name": cname, "lessons": []}
                so["chapters"].append(co)
            for l in c.get("lessons") or []:
                lname = str(l.get("name") or cname)[:150]
                lo = next((x for x in co["lessons"] if norm(x["name"]) == norm(lname)), None)
                if not lo:
                    lo = {"name": lname, "topics": []}
                    co["lessons"].append(lo)
                for t in l.get("topics") or []:
                    tname = str(t.get("name") or "").strip()[:200]
                    if not tname or any(norm(x["name"]) == norm(tname) for x in lo["topics"]):
                        continue
                    lo["topics"].append(t)


def analyze_guide(gid, auto_title):
    """Background job: extract text -> AI analysis -> persist structure."""
    c = db.connect()

    def upd(note, pct, status="analyzing", error=None):
        c.execute("UPDATE guides SET progress_note=?, progress_pct=?, status=?, error=? WHERE id=?",
                  (note, pct, status, error, gid))
        c.commit()

    try:
        files = [dict(r) for r in c.execute("SELECT * FROM files WHERE guide_id=?", (gid,)).fetchall()]
        texts, notes = [], []
        for i, f in enumerate(files):
            upd(f"Reading {f['filename']}…", 3 + int(15 * i / max(1, len(files))))
            path = os.path.join(db.UPLOAD_DIR, f["stored_name"])
            try:
                text, note = extract.extract_file(path, f["filename"])
                if len(text.strip()) < 40 and os.path.splitext(f["filename"])[1].lower() in extract.IMAGE_EXT and ai.configured():
                    text = ai.transcribe_image(path, f["mime"]).strip()
                    note = "Image read by AI vision."
            except extract.ExtractError as e:
                text, note = "", str(e)
            except ai.AIError as e:
                text, note = "", f"Could not read image: {e}"
            if not text.strip() and not note:
                note = "No readable text found in this file."
            c.execute("UPDATE files SET chars=?, note=? WHERE id=?", (len(text), note, f["id"]))
            c.commit()
            if text.strip():
                texts.append(f"=== File: {f['filename']} ===\n{text}")
        full = "\n\n".join(texts)
        if len(full.strip()) < 50:
            raise ai.AIError("No readable text was found in the uploaded files. If they are scans, make sure they are "
                             "clear, or upload a text-based PDF/DOCX.")
        limit = 1_500_000
        if len(full) > limit:
            full = full[:limit]
        c.execute("UPDATE guides SET source_text=? WHERE id=?", (full, gid))
        c.commit()
        if not ai.configured():
            raise ai.AINotConfigured("AI is not configured. Add ANTHROPIC_API_KEY to the server's .env file, restart, "
                                     "then press Retry analysis. Your files are saved.")
        chunks = split_text(full)
        names = [f["filename"] for f in files]
        struct = {"title": "", "summary": "", "subjects": []}
        for i, ch in enumerate(chunks):
            upd(f"AI is analyzing the material (part {i + 1} of {len(chunks)})…", 20 + int(65 * i / len(chunks)))
            for res in analyze_chunk_safe(ch, outline_text(struct), names):
                merge_result(struct, res)
        if not any(t for s in struct["subjects"] for ch in s["chapters"] for l in ch["lessons"] for t in l["topics"]):
            raise ai.AIError("The AI could not find any study topics in this material.")
        upd("Building your checklist…", 90)
        c.execute("DELETE FROM subjects WHERE guide_id=?", (gid,))
        for si, s in enumerate(struct["subjects"]):
            sid = c.execute("INSERT INTO subjects(guide_id,name,position) VALUES(?,?,?)", (gid, s["name"], si)).lastrowid
            for ci, ch in enumerate(s["chapters"]):
                cid = c.execute("INSERT INTO chapters(guide_id,subject_id,name,position) VALUES(?,?,?,?)",
                                (gid, sid, ch["name"], ci)).lastrowid
                for li, l in enumerate(ch["lessons"]):
                    lid = c.execute("INSERT INTO lessons(guide_id,chapter_id,name,position) VALUES(?,?,?,?)",
                                    (gid, cid, l["name"], li)).lastrowid
                    for ti, t in enumerate(l["topics"]):
                        try:
                            est = int(max(5, min(180, int(t.get("est_minutes", 30)))))
                        except Exception:
                            est = 30
                        diff = str(t.get("difficulty", "medium")).lower()
                        diff = diff if diff in ("easy", "medium", "hard") else "medium"
                        terms = [{"term": str(k.get("term", ""))[:120], "definition": str(k.get("definition", ""))[:600]}
                                 for k in (t.get("key_terms") or []) if isinstance(k, dict) and k.get("term")][:8]
                        objs = [str(o)[:300] for o in (t.get("objectives") or [])][:6]
                        c.execute("""INSERT INTO topics(guide_id,subject_id,chapter_id,lesson_id,name,summary,est_minutes,difficulty,
                                     position,key_terms,objectives) VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
                                  (gid, sid, cid, lid, str(t["name"])[:200], str(t.get("summary", ""))[:600], est, diff, ti,
                                   json.dumps(terms, ensure_ascii=False), json.dumps(objs, ensure_ascii=False)))
        if auto_title and struct["title"]:
            c.execute("UPDATE guides SET title=? WHERE id=?", (struct["title"], gid))
        c.execute("UPDATE guides SET summary=? WHERE id=?", (struct["summary"], gid))
        c.commit()
        upd("Done", 100, "ready")
    except ai.AIError as e:
        upd("Analysis stopped", 0, "error", str(e))
    except Exception as e:  # noqa
        app.logger.exception("analysis failed")
        upd("Analysis failed", 0, "error", "Something went wrong while analyzing. Please retry.")
    finally:
        c.close()


def recover_interrupted():
    c = db.connect()
    c.execute("UPDATE guides SET status='error', error='Analysis was interrupted by a server restart. Press Retry.' "
              "WHERE status='analyzing'")
    c.commit()
    c.close()


recover_interrupted()


# --------------------------------------------------------------------------- structure / checklist
def build_tree(gid):
    subjects = q("SELECT * FROM subjects WHERE guide_id=? ORDER BY position,id", (gid,))
    chapters = q("SELECT * FROM chapters WHERE guide_id=? ORDER BY position,id", (gid,))
    lessons = q("SELECT * FROM lessons WHERE guide_id=? ORDER BY position,id", (gid,))
    topics = [topic_view(t) for t in q("SELECT * FROM topics WHERE guide_id=? ORDER BY position,id", (gid,))]
    by_lesson = defaultdict(list)
    for t in topics:
        by_lesson[t["lesson_id"]].append(t)
    by_ch = defaultdict(list)
    for l in lessons:
        l["topics"] = by_lesson[l["id"]]
        by_ch[l["chapter_id"]].append(l)
    by_sub = defaultdict(list)
    for ch in chapters:
        ch["lessons"] = by_ch[ch["id"]]
        by_sub[ch["subject_id"]].append(ch)

    def stats(ts):
        total = len(ts)
        done = sum(1 for t in ts if t["completed"])
        return {"total": total, "done": done, "minutes": sum(t["est_minutes"] for t in ts),
                "minutes_done": sum(t["est_minutes"] for t in ts if t["completed"])}

    for s in subjects:
        s["chapters"] = by_sub[s["id"]]
        for ch in s["chapters"]:
            for l in ch["lessons"]:
                l["stats"] = stats(l["topics"])
            ch["stats"] = stats([t for l in ch["lessons"] for t in l["topics"]])
        s["stats"] = stats([t for ch in s["chapters"] for l in ch["lessons"] for t in l["topics"]])
    return {"subjects": subjects, "stats": stats(topics)}


@app.get("/api/guides/<int:gid>/tree")
def tree(gid):
    get_guide(gid)
    return jsonify(tree=build_tree(gid))


def ensure_default_lesson(gid):
    s = q1("SELECT id FROM subjects WHERE guide_id=? AND name='My tasks'", (gid,))
    sid = s["id"] if s else run("INSERT INTO subjects(guide_id,name,position) VALUES(?,?,999)", (gid, "My tasks"))
    ch = q1("SELECT id FROM chapters WHERE subject_id=?", (sid,))
    cid = ch["id"] if ch else run("INSERT INTO chapters(guide_id,subject_id,name,position) VALUES(?,?,?,0)", (gid, sid, "General"))
    l = q1("SELECT id FROM lessons WHERE chapter_id=?", (cid,))
    return l["id"] if l else run("INSERT INTO lessons(guide_id,chapter_id,name,position) VALUES(?,?,?,0)", (gid, cid, "Tasks"))


def valid_difficulty(v):
    return v if v in ("easy", "medium", "hard") else "medium"


def valid_minutes(v, default=30):
    try:
        return max(5, min(240, int(v)))
    except Exception:
        return default


@app.post("/api/guides/<int:gid>/topics")
def add_topic(gid):
    get_guide(gid)
    d = body()
    name = clean_str(d.get("name"), "Task name", 200)
    lid = d.get("lesson_id")
    if lid:
        l = q1("SELECT * FROM lessons WHERE id=? AND guide_id=?", (lid, gid))
        if not l:
            raise ApiError("Lesson not found.", 404)
    else:
        lid = ensure_default_lesson(gid)
        l = q1("SELECT * FROM lessons WHERE id=?", (lid,))
    ch = q1("SELECT * FROM chapters WHERE id=?", (l["chapter_id"],))
    pos = (q1("SELECT COALESCE(MAX(position),-1)+1 p FROM topics WHERE lesson_id=?", (lid,)) or {"p": 0})["p"]
    tid = run("""INSERT INTO topics(guide_id,subject_id,chapter_id,lesson_id,name,summary,est_minutes,difficulty,position,custom)
                 VALUES(?,?,?,?,?,?,?,?,?,1)""",
              (gid, ch["subject_id"], ch["id"], lid, name, clean_str(d.get("summary"), "", 600, False),
               valid_minutes(d.get("est_minutes")), valid_difficulty(d.get("difficulty")), pos))
    return jsonify(topic=topic_view(q1("SELECT * FROM topics WHERE id=?", (tid,)))), 201


@app.patch("/api/topics/<int:tid>")
def edit_topic(tid):
    t = get_topic(tid)
    d = body()
    name = clean_str(d["name"], "Task name", 200) if "name" in d else t["name"]
    summary = clean_str(d["summary"], "", 600, False) if "summary" in d else t["summary"]
    est = valid_minutes(d["est_minutes"], t["est_minutes"]) if "est_minutes" in d else t["est_minutes"]
    diff = valid_difficulty(d["difficulty"]) if "difficulty" in d else t["difficulty"]
    lid, cid, sid = t["lesson_id"], t["chapter_id"], t["subject_id"]
    if "lesson_id" in d and d["lesson_id"] != lid:
        l = q1("SELECT * FROM lessons WHERE id=? AND guide_id=?", (d["lesson_id"], t["guide_id"]))
        if not l:
            raise ApiError("Lesson not found.", 404)
        ch = q1("SELECT * FROM chapters WHERE id=?", (l["chapter_id"],))
        lid, cid, sid = l["id"], ch["id"], ch["subject_id"]
    run("UPDATE topics SET name=?,summary=?,est_minutes=?,difficulty=?,lesson_id=?,chapter_id=?,subject_id=? WHERE id=?",
        (name, summary, est, diff, lid, cid, sid, tid))
    return jsonify(topic=topic_view(q1("SELECT * FROM topics WHERE id=?", (tid,))))


@app.delete("/api/topics/<int:tid>")
def delete_topic(tid):
    get_topic(tid)
    run("DELETE FROM topics WHERE id=?", (tid,))
    return jsonify(ok=True)


def set_topic_completed(t, done, log_extra):
    t_day = today().isoformat()
    if done:
        nxt = (today() + dt.timedelta(days=REVIEW_STEPS[0])).isoformat()
        run("UPDATE topics SET completed=1, completed_at=?, review_count=0, next_review=? WHERE id=?", (t_day, nxt, t["id"]))
        if log_extra:
            logged = q1("SELECT COALESCE(SUM(minutes),0) m FROM study_log WHERE topic_id=?", (t["id"],))["m"]
            extra = max(0, t["est_minutes"] - logged)
            if extra:
                run("INSERT INTO study_log(user_id,guide_id,topic_id,minutes,date,source) VALUES(?,?,?,?,?,?)",
                    (uid(), t["guide_id"], t["id"], extra, t_day, f"topic:{t['id']}"))
            # the planned sessions for this topic are now redundant
            run("UPDATE events SET status='done' WHERE topic_id=? AND kind='study' AND status='pending'", (t["id"],))
    else:
        run("UPDATE topics SET completed=0, completed_at=NULL, next_review=NULL, review_count=0 WHERE id=?", (t["id"],))
        run("DELETE FROM study_log WHERE source=?", (f"topic:{t['id']}",))


@app.post("/api/topics/<int:tid>/toggle")
def toggle_topic(tid):
    t = get_topic(tid)
    d = body()
    done = bool(d["completed"]) if "completed" in d else not t["completed"]
    set_topic_completed(t, done, True)
    return jsonify(topic=topic_view(q1("SELECT * FROM topics WHERE id=?", (tid,))))


@app.post("/api/topics/<int:tid>/reviewed")
def topic_reviewed(tid):
    t = get_topic(tid)
    rc = t["review_count"] + 1
    nxt = None if rc >= len(REVIEW_STEPS) else (today() + dt.timedelta(days=REVIEW_STEPS[rc])).isoformat()
    run("UPDATE topics SET review_count=?, next_review=? WHERE id=?", (rc, nxt, tid))
    return jsonify(topic=topic_view(q1("SELECT * FROM topics WHERE id=?", (tid,))))


KINDS = {"subjects": "subjects", "chapters": "chapters", "lessons": "lessons"}


@app.post("/api/guides/<int:gid>/<kind>")
def add_node(gid, kind):
    if kind not in KINDS:
        raise ApiError("Not found.", 404)
    get_guide(gid)
    d = body()
    name = clean_str(d.get("name"), "Name", 150)
    if kind == "subjects":
        pos = q1("SELECT COALESCE(MAX(position),-1)+1 p FROM subjects WHERE guide_id=?", (gid,))["p"]
        nid = run("INSERT INTO subjects(guide_id,name,position) VALUES(?,?,?)", (gid, name, pos))
    elif kind == "chapters":
        s = q1("SELECT id FROM subjects WHERE id=? AND guide_id=?", (d.get("subject_id"), gid))
        if not s:
            raise ApiError("Subject not found.", 404)
        pos = q1("SELECT COALESCE(MAX(position),-1)+1 p FROM chapters WHERE subject_id=?", (s["id"],))["p"]
        nid = run("INSERT INTO chapters(guide_id,subject_id,name,position) VALUES(?,?,?,?)", (gid, s["id"], name, pos))
    else:
        ch = q1("SELECT id FROM chapters WHERE id=? AND guide_id=?", (d.get("chapter_id"), gid))
        if not ch:
            raise ApiError("Chapter not found.", 404)
        pos = q1("SELECT COALESCE(MAX(position),-1)+1 p FROM lessons WHERE chapter_id=?", (ch["id"],))["p"]
        nid = run("INSERT INTO lessons(guide_id,chapter_id,name,position) VALUES(?,?,?,?)", (gid, ch["id"], name, pos))
    return jsonify(id=nid), 201


def get_node(kind, nid):
    if kind not in KINDS:
        raise ApiError("Not found.", 404)
    n = q1(f"SELECT x.* FROM {KINDS[kind]} x JOIN guides g ON g.id=x.guide_id WHERE x.id=? AND g.user_id=?", (nid, uid()))
    if not n:
        raise ApiError("Not found.", 404)
    return n


@app.patch("/api/nodes/<kind>/<int:nid>")
def rename_node(kind, nid):
    get_node(kind, nid)
    run(f"UPDATE {KINDS[kind]} SET name=? WHERE id=?", (clean_str(body().get("name"), "Name", 150), nid))
    return jsonify(ok=True)


@app.delete("/api/nodes/<kind>/<int:nid>")
def delete_node(kind, nid):
    get_node(kind, nid)
    run(f"DELETE FROM {KINDS[kind]} WHERE id=?", (nid,))
    return jsonify(ok=True)


@app.post("/api/guides/<int:gid>/reorder")
def reorder(gid):
    """body: {kind: topics|lessons|chapters|subjects, ids: [...]}  (ids in the new order; same parent)."""
    get_guide(gid)
    d = body()
    kind, ids = d.get("kind"), d.get("ids") or []
    table = {"topics": "topics", "lessons": "lessons", "chapters": "chapters", "subjects": "subjects"}.get(kind)
    if not table or not isinstance(ids, list):
        raise ApiError("Invalid reorder request.")
    for pos, i in enumerate(ids):
        run(f"UPDATE {table} SET position=? WHERE id=? AND guide_id=?", (pos, int(i), gid))
    return jsonify(ok=True)


# --------------------------------------------------------------------------- exams
@app.get("/api/guides/<int:gid>/exams")
def list_exams(gid):
    get_guide(gid)
    return jsonify(exams=q("SELECT e.*, s.name subject_name FROM exams e LEFT JOIN subjects s ON s.id=e.subject_id "
                           "WHERE e.guide_id=? ORDER BY e.date", (gid,)))


@app.post("/api/guides/<int:gid>/exams")
def add_exam(gid):
    get_guide(gid)
    d = body()
    sid = d.get("subject_id") or None
    if sid and not q1("SELECT id FROM subjects WHERE id=? AND guide_id=?", (sid, gid)):
        raise ApiError("Subject not found.", 404)
    eid = run("INSERT INTO exams(user_id,guide_id,subject_id,title,date) VALUES(?,?,?,?,?)",
              (uid(), gid, sid, clean_str(d.get("title"), "Exam name", 150), parse_date(d.get("date"))))
    return jsonify(id=eid), 201


@app.patch("/api/exams/<int:eid>")
def edit_exam(eid):
    e = q1("SELECT * FROM exams WHERE id=? AND user_id=?", (eid, uid()))
    if not e:
        raise ApiError("Exam not found.", 404)
    d = body()
    title = clean_str(d["title"], "Exam name", 150) if "title" in d else e["title"]
    date = parse_date(d["date"]) if "date" in d else e["date"]
    run("UPDATE exams SET title=?, date=? WHERE id=?", (title, date, eid))
    return jsonify(ok=True)


@app.delete("/api/exams/<int:eid>")
def delete_exam(eid):
    if not q1("SELECT id FROM exams WHERE id=? AND user_id=?", (eid, uid())):
        raise ApiError("Exam not found.", 404)
    run("DELETE FROM exams WHERE id=?", (eid,))
    return jsonify(ok=True)


# --------------------------------------------------------------------------- schedule / events
def event_view(e):
    e = dict(e)
    e["auto"] = bool(e["auto"])
    return e


@app.get("/api/guides/<int:gid>/events")
def list_events(gid):
    get_guide(gid)
    a, b = request.args.get("from"), request.args.get("to")
    sql = """SELECT e.*, t.name topic_name, t.completed topic_completed FROM events e
             LEFT JOIN topics t ON t.id=e.topic_id WHERE e.guide_id=?"""
    args = [gid]
    if a:
        sql += " AND e.date>=?"
        args.append(parse_date(a, "from"))
    if b:
        sql += " AND e.date<=?"
        args.append(parse_date(b, "to"))
    sql += " ORDER BY e.date, e.position, e.id"
    return jsonify(events=[event_view(e) for e in q(sql, args)])


@app.post("/api/guides/<int:gid>/schedule")
def make_schedule(gid):
    """(Re)generate the study schedule from today for all topics not yet completed."""
    gd = get_guide(gid)
    if gd["status"] != "ready":
        raise ApiError("The study guide is not ready yet.")
    prefs = user_settings()
    t0 = today()
    run("DELETE FROM events WHERE guide_id=? AND auto=1 AND status='pending'", (gid,))
    topics = q("""SELECT t.* FROM topics t JOIN subjects s ON s.id=t.subject_id JOIN chapters c ON c.id=t.chapter_id
                   JOIN lessons l ON l.id=t.lesson_id WHERE t.guide_id=? AND t.completed=0
                   ORDER BY s.position, s.id, c.position, c.id, l.position, l.id, t.position, t.id""", (gid,))
    for i, t in enumerate(topics):
        t["order"] = i
    done_min = {r["topic_id"]: r["m"] for r in q(
        "SELECT topic_id, SUM(duration) m FROM events WHERE guide_id=? AND kind='study' AND status='done' AND topic_id IS NOT NULL "
        "GROUP BY topic_id", (gid,))}
    for t in topics:
        t["est_minutes"] = max(10, t["est_minutes"] - done_min.get(t["id"], 0))
    load = {r["date"]: r["m"] for r in q(
        "SELECT date, SUM(duration) m FROM events WHERE user_id=? AND date>=? GROUP BY date", (uid(), t0.isoformat()))}
    exams = q("SELECT * FROM exams WHERE guide_id=?", (gid,))
    chapters = q("SELECT id,name,subject_id FROM chapters WHERE guide_id=?", (gid,))
    subjects = q("SELECT id,name FROM subjects WHERE guide_id=?", (gid,))
    events, warnings = scheduler.build_schedule(topics, chapters, subjects, exams, prefs, t0, load)
    c = conn()
    for e in events:
        c.execute("""INSERT INTO events(user_id,guide_id,topic_id,title,kind,date,duration,status,position,auto,ref_type,ref_id)
                     VALUES(?,?,?,?,?,?,?,'pending',?,1,?,?)""",
                  (uid(), gid, e.get("topic_id"), e["title"], e["kind"], e["date"], e["duration"], e["position"],
                   e.get("ref_type"), e.get("ref_id")))
    c.commit()
    if not topics:
        warnings.append("All topics are completed - nothing left to schedule.")
    return jsonify(created=len(events), warnings=warnings)


@app.get("/api/guides/<int:gid>/missed")
def missed(gid):
    get_guide(gid)
    rows = q("""SELECT e.*, t.name topic_name FROM events e LEFT JOIN topics t ON t.id=e.topic_id
                WHERE e.guide_id=? AND e.status='pending' AND e.date<? ORDER BY e.date""", (gid, today().isoformat()))
    return jsonify(missed=[event_view(r) for r in rows])


@app.post("/api/guides/<int:gid>/events")
def add_event(gid):
    get_guide(gid)
    d = body()
    tid = d.get("topic_id") or None
    if tid and not q1("SELECT id FROM topics WHERE id=? AND guide_id=?", (tid, gid)):
        raise ApiError("Topic not found.", 404)
    date = parse_date(d.get("date"))
    pos = q1("SELECT COALESCE(MAX(position),0)+1 p FROM events WHERE user_id=? AND date=?", (uid(), date))["p"]
    kind = d.get("kind") if d.get("kind") in ("study", "revision", "practice", "custom") else "custom"
    eid = run("""INSERT INTO events(user_id,guide_id,topic_id,title,kind,date,duration,status,position,auto,notes)
                 VALUES(?,?,?,?,?,?,?,'pending',?,0,?)""",
              (uid(), gid, tid, clean_str(d.get("title"), "Title", 200), kind, date, valid_minutes(d.get("duration"), 30), pos,
               clean_str(d.get("notes"), "", 1000, False)))
    return jsonify(event=event_view(q1("SELECT * FROM events WHERE id=?", (eid,)))), 201


@app.patch("/api/events/<int:eid>")
def edit_event(eid):
    e = get_event(eid)
    d = body()
    title = clean_str(d["title"], "Title", 200) if "title" in d else e["title"]
    date = parse_date(d["date"]) if "date" in d else e["date"]
    dur = valid_minutes(d["duration"], e["duration"]) if "duration" in d else e["duration"]
    notes = clean_str(d["notes"], "", 1000, False) if "notes" in d else e["notes"]
    pos = e["position"]
    if date != e["date"] or "position" in d:
        pos = int(d.get("position") or (q1("SELECT COALESCE(MAX(position),0)+1 p FROM events WHERE user_id=? AND date=?",
                                           (uid(), date))["p"]))
    run("UPDATE events SET title=?, date=?, duration=?, notes=?, position=? WHERE id=?", (title, date, dur, notes, pos, eid))
    return jsonify(event=event_view(q1("SELECT * FROM events WHERE id=?", (eid,))))


@app.delete("/api/events/<int:eid>")
def delete_event(eid):
    get_event(eid)
    run("DELETE FROM events WHERE id=?", (eid,))
    return jsonify(ok=True)


@app.post("/api/events/<int:eid>/complete")
def complete_event(eid):
    e = get_event(eid)
    done = bool(body().get("done", True))
    run("UPDATE events SET status=? WHERE id=?", ("done" if done else "pending", eid))
    src = f"event:{eid}"
    run("DELETE FROM study_log WHERE source=?", (src,))
    if done:
        run("INSERT INTO study_log(user_id,guide_id,topic_id,minutes,date,source) VALUES(?,?,?,?,?,?)",
            (uid(), e["guide_id"], e["topic_id"], e["duration"], today().isoformat(), src))
    t = q1("SELECT * FROM topics WHERE id=?", (e["topic_id"],)) if e["topic_id"] else None
    if t and e["kind"] == "study":
        pending = q1("SELECT COUNT(*) n FROM events WHERE topic_id=? AND kind='study' AND status='pending'", (t["id"],))["n"]
        if done and pending == 0 and not t["completed"]:
            set_topic_completed(t, True, False)
        elif not done and t["completed"]:
            set_topic_completed(t, False, False)
    return jsonify(ok=True)


@app.post("/api/guides/<int:gid>/log")
def log_time(gid):
    get_guide(gid)
    d = body()
    tid = d.get("topic_id") or None
    if tid and not q1("SELECT id FROM topics WHERE id=? AND guide_id=?", (tid, gid)):
        raise ApiError("Topic not found.", 404)
    run("INSERT INTO study_log(user_id,guide_id,topic_id,minutes,date,source) VALUES(?,?,?,?,?,'manual')",
        (uid(), gid, tid, valid_minutes(d.get("minutes"), 15), today().isoformat()))
    return jsonify(ok=True)


# --------------------------------------------------------------------------- AI: explanations
def topic_excerpts(gd, t, limit=6000, max_chunks=5):
    terms = " ".join(k.get("term", "") for k in jload(t.get("key_terms", "[]"), []))
    lesson = q1("SELECT l.name ln, c.name cn FROM lessons l JOIN chapters c ON c.id=l.chapter_id WHERE l.id=?", (t["lesson_id"],)) or {}
    query = f"{t['name']} {t['name']} {t.get('summary', '')} {terms} {lesson.get('ln', '')} {lesson.get('cn', '')}"
    return retrieval.search(gd["id"], gd["source_text"], query, limit, max_chunks)


def explanation_view(row):
    c = jload(row["content"], {})
    return {"level": row["level"], "content": c, "edited": bool(row["edited"]), "created_at": row["created_at"]}


@app.get("/api/topics/<int:tid>/explanations")
def get_explanations(tid):
    get_topic(tid)
    rows = q("SELECT * FROM explanations WHERE topic_id=?", (tid,))
    return jsonify(explanations={r["level"]: explanation_view(r) for r in rows})


@app.post("/api/topics/<int:tid>/explain")
def explain_topic(tid):
    t = get_topic(tid)
    d = body()
    level = d.get("level", "normal")
    if level not in ai.LEVELS:
        raise ApiError("Invalid level.")
    ex = q1("SELECT * FROM explanations WHERE topic_id=? AND level=?", (tid, level))
    if ex and not d.get("refresh"):
        return jsonify(explanation=explanation_view(ex))
    if ex and ex["edited"] and not d.get("force"):
        raise ApiError("This explanation has your edits. Confirm to replace it with a new AI version.", 409)
    gd = q1("SELECT * FROM guides WHERE id=?", (t["guide_id"],))
    content = ai.explain(t, breadcrumb(t), topic_excerpts(gd, t), level)
    run("""INSERT INTO explanations(topic_id,level,content,edited) VALUES(?,?,?,0)
           ON CONFLICT(topic_id,level) DO UPDATE SET content=excluded.content, edited=0, created_at=datetime('now')""",
        (tid, level, json.dumps(content, ensure_ascii=False)))
    return jsonify(explanation=explanation_view(q1("SELECT * FROM explanations WHERE topic_id=? AND level=?", (tid, level))))


@app.put("/api/topics/<int:tid>/explain")
def edit_explanation(tid):
    get_topic(tid)
    d = body()
    level = d.get("level")
    if level not in ai.LEVELS or not isinstance(d.get("content"), dict):
        raise ApiError("Invalid explanation.")
    c = d["content"]
    clean = {
        "simple": str(c.get("simple", ""))[:6000], "detailed": str(c.get("detailed", ""))[:20000],
        "summary": str(c.get("summary", ""))[:3000],
        "key_points": [str(x)[:1500] for x in (c.get("key_points") or [])][:40],
        "examples": [str(x)[:3000] for x in (c.get("examples") or [])][:30],
        "steps": [str(x)[:1500] for x in (c.get("steps") or [])][:40],
        "common_mistakes": [str(x)[:1500] for x in (c.get("common_mistakes") or [])][:30],
        "definitions": [{"term": str(x.get("term", ""))[:200], "definition": str(x.get("definition", ""))[:1500]}
                        for x in (c.get("definitions") or []) if isinstance(x, dict)][:40],
    }
    run("""INSERT INTO explanations(topic_id,level,content,edited) VALUES(?,?,?,1)
           ON CONFLICT(topic_id,level) DO UPDATE SET content=excluded.content, edited=1""",
        (tid, level, json.dumps(clean, ensure_ascii=False)))
    return jsonify(explanation=explanation_view(q1("SELECT * FROM explanations WHERE topic_id=? AND level=?", (tid, level))))


# --------------------------------------------------------------------------- AI: quizzes
SCOPES = {"guide": None, "subject": "subject_id", "chapter": "chapter_id", "lesson": "lesson_id", "topic": "id"}


def scope_topics(gid, scope, sid):
    if scope not in SCOPES:
        raise ApiError("Invalid scope.")
    if scope == "guide":
        ts = q("SELECT * FROM topics WHERE guide_id=? ORDER BY subject_id, position", (gid,))
        title = "Entire study guide"
    else:
        col = SCOPES[scope]
        ts = q(f"SELECT * FROM topics WHERE guide_id=? AND {col}=? ORDER BY position", (gid, sid))
        table = {"subject": "subjects", "chapter": "chapters", "lesson": "lessons"}.get(scope)
        if table:
            n = q1(f"SELECT name FROM {table} WHERE id=? AND guide_id=?", (sid, gid))
            title = n["name"] if n else scope
        else:
            title = ts[0]["name"] if ts else "Topic"
    if not ts:
        raise ApiError("There are no topics in that selection.")
    return ts, title


def public_quiz(row, with_answers=False):
    qs = jload(row["questions"], [])
    out = []
    for x in qs:
        if with_answers:
            out.append(x)
        else:
            out.append({k: x[k] for k in ("id", "type", "question", "options", "topic_id") if k in x})
    return {"id": row["id"], "guide_id": row["guide_id"], "title": row["title"], "scope": row["scope"],
            "scope_id": row["scope_id"], "created_at": row["created_at"], "questions": out}


@app.post("/api/guides/<int:gid>/quizzes")
def generate_quiz(gid):
    gd = get_guide(gid)
    d = body()
    scope, sid = d.get("scope", "guide"), int(d.get("scope_id") or 0)
    ts, title = scope_topics(gid, scope, sid)
    counts = {}
    for k, default in (("mcq", 5), ("tf", 3), ("fill", 3), ("short", 2)):
        try:
            counts[k] = max(0, min(15, int((d.get("counts") or {}).get(k, default))))
        except Exception:
            counts[k] = default
    if sum(counts.values()) < 1:
        raise ApiError("Choose at least one question.")
    if sum(counts.values()) > 30:
        raise ApiError("Please choose at most 30 questions.")
    # keep the prompt a sensible size: sample topics evenly
    if len(ts) > 14:
        step = len(ts) / 14.0
        ts = [ts[int(i * step)] for i in range(14)]
    per = 6000 if len(ts) == 1 else 1100
    seen, blocks = set(), []
    for t in ts:
        ex = topic_excerpts(gd, t, per, 1 if len(ts) > 1 else 4)
        if ex and ex not in seen:
            seen.add(ex)
            blocks.append(f"[Topic: {t['name']}]\n{ex}")
    topics_block = "\n".join(f"id={t['id']} | {t['name']}" for t in ts)
    raw = ai.make_quiz(topics_block, "\n\n".join(blocks) or "(no matching passages)", counts)
    valid_ids = {t["id"] for t in ts}
    questions = []
    for x in raw or []:
        if not isinstance(x, dict) or not str(x.get("question", "")).strip():
            continue
        typ = x.get("type")
        qd = {"type": typ, "question": str(x["question"]).strip(),
              "topic_id": x.get("topic_id") if x.get("topic_id") in valid_ids else ts[0]["id"],
              "explanation": str(x.get("explanation", ""))}
        if typ == "mcq":
            opts = [str(o) for o in (x.get("options") or [])][:6]
            try:
                ans = int(x.get("answer"))
            except Exception:
                continue
            if len(opts) < 2 or not 0 <= ans < len(opts):
                continue
            qd.update(options=opts, answer=ans)
        elif typ == "tf":
            if not isinstance(x.get("answer"), bool):
                continue
            qd["answer"] = x["answer"]
        elif typ == "fill":
            if not str(x.get("answer", "")).strip():
                continue
            qd.update(answer=str(x["answer"]), accepted=[str(a) for a in (x.get("accepted") or [])][:8])
        elif typ == "short":
            if not str(x.get("answer", "")).strip():
                continue
            qd.update(answer=str(x["answer"]), key_points=[str(a) for a in (x.get("key_points") or [])][:8])
        else:
            continue
        questions.append(qd)
    if not questions:
        raise ai.AIError("The AI did not return usable questions. Please try again.")
    for i, x in enumerate(questions):
        x["id"] = i
    qid = run("INSERT INTO quizzes(user_id,guide_id,scope,scope_id,title,questions) VALUES(?,?,?,?,?,?)",
              (uid(), gid, scope, sid, f"{title} quiz", json.dumps(questions, ensure_ascii=False)))
    return jsonify(quiz=public_quiz(q1("SELECT * FROM quizzes WHERE id=?", (qid,)))), 201


@app.get("/api/guides/<int:gid>/quizzes")
def list_quizzes(gid):
    get_guide(gid)
    rows = q("""SELECT z.id, z.title, z.scope, z.created_at, json_array_length(z.questions) n,
                (SELECT COUNT(*) FROM attempts a WHERE a.quiz_id=z.id) attempts,
                (SELECT MAX(score*100.0/total) FROM attempts a WHERE a.quiz_id=z.id) best
                FROM quizzes z WHERE z.guide_id=? AND z.user_id=? ORDER BY z.id DESC""", (gid, uid()))
    return jsonify(quizzes=rows)


def get_quiz(qid):
    z = q1("SELECT * FROM quizzes WHERE id=? AND user_id=?", (qid, uid()))
    if not z:
        raise ApiError("Quiz not found.", 404)
    return z


@app.get("/api/quizzes/<int:qid>")
def quiz_route(qid):
    return jsonify(quiz=public_quiz(get_quiz(qid)))


@app.delete("/api/quizzes/<int:qid>")
def delete_quiz(qid):
    get_quiz(qid)
    run("DELETE FROM quizzes WHERE id=?", (qid,))
    return jsonify(ok=True)


def norm_answer(s):
    s = re.sub(r"[^\w\s]", "", str(s).casefold(), flags=re.U)
    s = re.sub(r"\b(the|a|an)\b", "", s)
    return re.sub(r"\s+", " ", s).strip()


def keyword_score(student, key_points, model_answer):
    sw = set(retrieval.tokens(student))
    points = key_points or [model_answer]
    hit = 0
    for p in points:
        pw = set(retrieval.tokens(p))
        if pw and len(pw & sw) / len(pw) >= 0.5:
            hit += 1
    r = hit / len(points)
    return 1.0 if r >= 0.8 else 0.5 if r >= 0.4 else 0.0


@app.post("/api/quizzes/<int:qid>/submit")
def submit_quiz(qid):
    z = get_quiz(qid)
    answers = body().get("answers") or {}
    qs = jload(z["questions"], [])
    topics = {t["id"]: t["name"] for t in q("SELECT id,name FROM topics WHERE guide_id=?", (z["guide_id"],))}
    results, short_items = [], []
    for x in qs:
        a = answers.get(str(x["id"]))
        r = {"id": x["id"], "type": x["type"], "question": x["question"], "topic_id": x["topic_id"],
             "topic_name": topics.get(x["topic_id"], ""), "explanation": x.get("explanation", ""), "feedback": ""}
        if x["type"] == "mcq":
            r["options"] = x["options"]
            r["your_answer"] = None if a in (None, "") else int(a)
            r["correct_answer"] = x["answer"]
            r["score"] = 1.0 if r["your_answer"] == x["answer"] else 0.0
        elif x["type"] == "tf":
            r["your_answer"] = a if isinstance(a, bool) else None
            r["correct_answer"] = x["answer"]
            r["score"] = 1.0 if r["your_answer"] == x["answer"] else 0.0
        elif x["type"] == "fill":
            r["your_answer"] = str(a or "")
            r["correct_answer"] = x["answer"]
            ok = norm_answer(a or "") in {norm_answer(v) for v in [x["answer"]] + x.get("accepted", [])} and norm_answer(a or "") != ""
            r["score"] = 1.0 if ok else 0.0
        else:
            r["your_answer"] = str(a or "")
            r["correct_answer"] = x["answer"]
            r["score"] = None
            short_items.append(x)
        results.append(r)
    # short answers: AI grading with a keyword fallback
    graded_by = "auto"
    if short_items:
        grades = {}
        answered = [x for x in short_items if str(answers.get(str(x["id"]), "")).strip()]
        if answered and ai.configured():
            try:
                grades = ai.grade_short([{"id": x["id"], "question": x["question"], "model_answer": x["answer"],
                                          "key_points": x.get("key_points", []), "student_answer": str(answers.get(str(x["id"]), ""))[:3000]}
                                         for x in answered])
                graded_by = "ai"
            except ai.AIError:
                grades = {}
        for r in results:
            if r["type"] != "short":
                continue
            x = next(s for s in short_items if s["id"] == r["id"])
            if not r["your_answer"].strip():
                r["score"], r["feedback"] = 0.0, "No answer given."
            elif r["id"] in grades:
                r["score"], r["feedback"] = grades[r["id"]]["score"], grades[r["id"]]["feedback"]
            else:
                r["score"] = keyword_score(r["your_answer"], x.get("key_points", []), x["answer"])
                r["feedback"] = "Graded by keyword match (AI grading was unavailable)."
    total = len(results)
    got = sum(r["score"] or 0 for r in results)
    aid = run("INSERT INTO attempts(quiz_id,user_id,score,total,answers,results) VALUES(?,?,?,?,?,?)",
              (qid, uid(), got, total, json.dumps(answers), json.dumps(results, ensure_ascii=False)))
    per_topic = defaultdict(lambda: [0.0, 0])
    for r in results:
        per_topic[r["topic_id"]][0] += r["score"] or 0
        per_topic[r["topic_id"]][1] += 1
    weak = []
    for tid, (s, n) in per_topic.items():
        run("INSERT INTO topic_results(user_id,topic_id,attempt_id,score,total) VALUES(?,?,?,?,?)", (uid(), tid, aid, s, n))
        if s / n < 0.7:
            weak.append({"id": tid, "name": topics.get(tid, ""), "pct": round(100 * s / n)})
            run("UPDATE topics SET next_review=? WHERE id=? AND completed=1", (today().isoformat(), tid))
    weak.sort(key=lambda w: w["pct"])
    return jsonify(attempt={"id": aid, "score": got, "total": total, "pct": round(100 * got / total) if total else 0,
                            "results": results, "weak_topics": weak, "graded_by": graded_by})


# --------------------------------------------------------------------------- AI: flashcards (spaced repetition)
@app.post("/api/topics/<int:tid>/flashcards")
def make_cards(tid):
    t = get_topic(tid)
    gd = q1("SELECT * FROM guides WHERE id=?", (t["guide_id"],))
    cards = ai.make_flashcards(t, topic_excerpts(gd, t, 6000, 4), 8)
    if not cards:
        raise ai.AIError("The AI did not return any flashcards. Please try again.")
    have = {r["front"].strip().lower() for r in q("SELECT front FROM flashcards WHERE topic_id=?", (tid,))}
    n = 0
    for c in cards:
        if c["front"].strip().lower() in have:
            continue
        run("INSERT INTO flashcards(user_id,guide_id,topic_id,front,back,due) VALUES(?,?,?,?,?,?)",
            (uid(), t["guide_id"], tid, c["front"][:600], c["back"][:1200], today().isoformat()))
        n += 1
    return jsonify(created=n), 201


@app.get("/api/guides/<int:gid>/flashcards")
def list_cards(gid):
    get_guide(gid)
    sql = """SELECT f.*, t.name topic_name FROM flashcards f JOIN topics t ON t.id=f.topic_id WHERE f.guide_id=? AND f.user_id=?"""
    args = [gid, uid()]
    if request.args.get("due"):
        sql += " AND f.due<=?"
        args.append(today().isoformat())
    if request.args.get("topic_id"):
        sql += " AND f.topic_id=?"
        args.append(int(request.args["topic_id"]))
    sql += " ORDER BY f.due, f.id"
    return jsonify(cards=q(sql, args), total=q1("SELECT COUNT(*) n FROM flashcards WHERE guide_id=? AND user_id=?", (gid, uid()))["n"])


def get_card(cid):
    c = q1("SELECT * FROM flashcards WHERE id=? AND user_id=?", (cid, uid()))
    if not c:
        raise ApiError("Flashcard not found.", 404)
    return c


@app.post("/api/flashcards/<int:cid>/review")
def review_card(cid):
    c = get_card(cid)
    try:
        grade = int(body().get("grade"))
    except Exception:
        raise ApiError("Invalid grade.")
    if grade not in (1, 2, 3, 4):
        raise ApiError("Invalid grade.")
    ease, interval, reps = c["ease"], c["interval"], c["reps"]
    if grade == 1:
        reps, interval, ease = 0, 0, max(1.3, ease - 0.2)
    elif grade == 2:
        interval = max(1, round(interval * 1.2)) if interval else 1
        ease = max(1.3, ease - 0.15)
        reps += 1
    elif grade == 3:
        interval = 1 if reps == 0 else 3 if reps == 1 else max(1, round(interval * ease))
        reps += 1
    else:
        interval = 3 if reps == 0 else 6 if reps == 1 else max(1, round(interval * ease * 1.3))
        ease += 0.15
        reps += 1
    due = (today() + dt.timedelta(days=interval)).isoformat()
    run("UPDATE flashcards SET ease=?, interval=?, reps=?, due=? WHERE id=?", (ease, interval, reps, due, cid))
    return jsonify(card=q1("SELECT * FROM flashcards WHERE id=?", (cid,)))


@app.patch("/api/flashcards/<int:cid>")
def edit_card(cid):
    get_card(cid)
    d = body()
    run("UPDATE flashcards SET front=?, back=? WHERE id=?",
        (clean_str(d.get("front"), "Front", 600), clean_str(d.get("back"), "Back", 1200), cid))
    return jsonify(ok=True)


@app.delete("/api/flashcards/<int:cid>")
def delete_card(cid):
    get_card(cid)
    run("DELETE FROM flashcards WHERE id=?", (cid,))
    return jsonify(ok=True)


# --------------------------------------------------------------------------- AI: assistant
def student_context(gd):
    gid = gd["id"]
    t0 = today()
    tr = build_tree(gid)
    lines = [f"Today: {t0.isoformat()} ({t0.strftime('%A')})", f"Study guide: {gd['title']}. {gd['summary']}",
             f"Progress: {tr['stats']['done']}/{tr['stats']['total']} topics completed."]
    outline = []
    for s in tr["subjects"]:
        outline.append(f"- {s['name']} ({s['stats']['done']}/{s['stats']['total']})")
        for ch in s["chapters"]:
            outline.append(f"  - Chapter: {ch['name']}")
            for l in ch["lessons"]:
                outline.append(f"    - Lesson: {l['name']}: " + "; ".join(
                    f"[{'x' if t['completed'] else ' '}] {t['name']} ({t['est_minutes']}m, {t['difficulty']})" for t in l["topics"]))
    lines.append("Outline (x = completed):\n" + "\n".join(outline)[:7000])
    ev = q("""SELECT e.title, e.kind, e.duration, e.status FROM events e WHERE e.guide_id=? AND e.date=? ORDER BY e.position""",
           (gid, t0.isoformat()))
    lines.append("Today's planned sessions: " + ("; ".join(f"{e['title']} ({e['kind']}, {e['duration']}m, {e['status']})" for e in ev) or "none"))
    nxt = q("SELECT title, date FROM events WHERE guide_id=? AND date>? AND status='pending' ORDER BY date, position LIMIT 6",
            (gid, t0.isoformat()))
    if nxt:
        lines.append("Next sessions: " + "; ".join(f"{e['date']}: {e['title']}" for e in nxt))
    ex = q("SELECT title, date FROM exams WHERE guide_id=? AND date>=? ORDER BY date LIMIT 5", (gid, t0.isoformat()))
    lines.append("Upcoming exams: " + ("; ".join(f"{e['title']} on {e['date']} ({(dt.date.fromisoformat(e['date']) - t0).days} days)" for e in ex) or "none set"))
    m = q1("SELECT COUNT(*) n FROM events WHERE guide_id=? AND status='pending' AND date<?", (gid, t0.isoformat()))["n"]
    lines.append(f"Missed (overdue) sessions: {m}")
    weak = q("""SELECT t.name, SUM(r.score)*100.0/SUM(r.total) pct FROM topic_results r JOIN topics t ON t.id=r.topic_id
                WHERE t.guide_id=? AND r.user_id=? GROUP BY t.id HAVING pct<70 ORDER BY pct LIMIT 6""", (gid, uid()))
    if weak:
        lines.append("Weak topics from quizzes: " + "; ".join(f"{w['name']} ({round(w['pct'])}%)" for w in weak))
    return "\n".join(lines)


@app.get("/api/guides/<int:gid>/chat")
def chat_history(gid):
    get_guide(gid)
    return jsonify(messages=q("SELECT id, role, content, created_at FROM chat WHERE guide_id=? AND user_id=? ORDER BY id DESC LIMIT 60",
                              (gid, uid()))[::-1])


@app.post("/api/guides/<int:gid>/chat")
def chat_send(gid):
    gd = get_guide(gid)
    msg = clean_str(body().get("message"), "Message", 4000)
    hist = q("SELECT role, content FROM chat WHERE guide_id=? AND user_id=? ORDER BY id DESC LIMIT 10", (gid, uid()))[::-1]
    while hist and hist[0]["role"] != "user":
        hist.pop(0)
    # retrieve from the message plus the previous user message (for follow-ups like "explain that easier")
    prev = next((h["content"] for h in reversed(hist) if h["role"] == "user"), "")
    excerpts = retrieval.search(gid, gd["source_text"], msg + " " + prev[:300], 6000, 5)
    reply = ai.chat(student_context(gd), excerpts, hist, msg)
    run("INSERT INTO chat(user_id,guide_id,role,content) VALUES(?,?,?,?)", (uid(), gid, "user", msg))
    run("INSERT INTO chat(user_id,guide_id,role,content) VALUES(?,?,?,?)", (uid(), gid, "assistant", reply))
    return jsonify(reply=reply)


@app.delete("/api/guides/<int:gid>/chat")
def chat_clear(gid):
    get_guide(gid)
    run("DELETE FROM chat WHERE guide_id=? AND user_id=?", (gid, uid()))
    return jsonify(ok=True)


# --------------------------------------------------------------------------- dashboard & progress
def streak(user):
    days = {r["date"] for r in q("SELECT DISTINCT date FROM study_log WHERE user_id=?", (user,))}
    d, n = today(), 0
    if d.isoformat() not in days:
        d -= dt.timedelta(days=1)
    while d.isoformat() in days:
        n += 1
        d -= dt.timedelta(days=1)
    return n


@app.get("/api/guides/<int:gid>/dashboard")
def dashboard(gid):
    gd = get_guide(gid)
    t0 = today()
    iso = t0.isoformat()
    tr = build_tree(gid)
    st = tr["stats"]
    todays = [event_view(e) for e in q("""SELECT e.*, t.name topic_name FROM events e LEFT JOIN topics t ON t.id=e.topic_id
                                           WHERE e.guide_id=? AND e.date=? ORDER BY e.position, e.id""", (gid, iso))]
    exams = q("""SELECT * FROM exams WHERE guide_id=? AND date>=? ORDER BY date LIMIT 6""", (gid, iso))
    for e in exams:
        e["days_left"] = (dt.date.fromisoformat(e["date"]) - t0).days
    horizon = (t0 + dt.timedelta(days=21)).isoformat()
    practice = q("""SELECT id, title, date, kind FROM events WHERE guide_id=? AND kind='practice' AND status='pending'
                    AND date>=? AND date<=? ORDER BY date LIMIT 5""", (gid, iso, horizon))
    deadlines = sorted([{"type": "exam", "title": e["title"], "date": e["date"], "days_left": e["days_left"]} for e in exams] +
                       [{"type": "practice", "title": p["title"], "date": p["date"],
                         "days_left": (dt.date.fromisoformat(p["date"]) - t0).days} for p in practice], key=lambda x: x["date"])[:8]
    # continue studying: topics from today's pending sessions first, then the first incomplete topics in course order
    cont, seen = [], set()
    for e in todays:
        if e["topic_id"] and e["status"] == "pending" and e["topic_id"] not in seen:
            seen.add(e["topic_id"])
    ids = list(seen)
    rows = q("""SELECT t.*, s.name subject_name, c.name chapter_name, l.name lesson_name FROM topics t
                JOIN subjects s ON s.id=t.subject_id JOIN chapters c ON c.id=t.chapter_id JOIN lessons l ON l.id=t.lesson_id
                WHERE t.guide_id=? AND t.completed=0 ORDER BY s.position, c.position, l.position, t.position""", (gid,))
    first = [r for r in rows if r["id"] in seen] + [r for r in rows if r["id"] not in seen]
    for r in first[:4]:
        cont.append(topic_view(r))
    review = q("""SELECT t.id, t.name, t.next_review FROM topics t WHERE t.guide_id=? AND t.completed=1 AND t.next_review IS NOT NULL
                  AND t.next_review<=? ORDER BY t.next_review LIMIT 6""", (gid, iso))
    cards_due = q1("SELECT COUNT(*) n FROM flashcards WHERE guide_id=? AND user_id=? AND due<=?", (gid, uid(), iso))["n"]
    missed_n = q1("SELECT COUNT(*) n FROM events WHERE guide_id=? AND status='pending' AND date<?", (gid, iso))["n"]
    studied = q1("SELECT COALESCE(SUM(minutes),0) m FROM study_log WHERE user_id=? AND date=? AND guide_id=?", (uid(), iso, gid))["m"]
    n_events = q1("SELECT COUNT(*) n FROM events WHERE guide_id=?", (gid,))["n"]
    return jsonify(
        guide=guide_view(gd), stats=st, today_events=todays, exams=exams, deadlines=deadlines, continue_topics=cont,
        review_topics=review, cards_due=cards_due, missed=missed_n, studied_today=studied,
        goal=user_settings()["daily_goal_minutes"], streak=streak(uid()), has_schedule=n_events > 0)


@app.get("/api/guides/<int:gid>/progress")
def progress(gid):
    get_guide(gid)
    t0 = today()
    tr = build_tree(gid)
    subjects = [{"id": s["id"], "name": s["name"], **s["stats"],
                 "pct": round(100 * s["stats"]["done"] / s["stats"]["total"]) if s["stats"]["total"] else 0,
                 "lessons_total": sum(len(ch["lessons"]) for ch in s["chapters"]),
                 "lessons_done": sum(1 for ch in s["chapters"] for l in ch["lessons"]
                                     if l["stats"]["total"] and l["stats"]["done"] == l["stats"]["total"])}
                for s in tr["subjects"]]
    lessons_total = sum(s["lessons_total"] for s in subjects)
    lessons_done = sum(s["lessons_done"] for s in subjects)
    days = [(t0 - dt.timedelta(days=i)).isoformat() for i in range(13, -1, -1)]
    logged = {r["date"]: r["m"] for r in q(
        "SELECT date, SUM(minutes) m FROM study_log WHERE user_id=? AND guide_id=? AND date>=? GROUP BY date", (uid(), gid, days[0]))}
    total_min = q1("SELECT COALESCE(SUM(minutes),0) m FROM study_log WHERE user_id=? AND guide_id=?", (uid(), gid))["m"]
    attempts = q("""SELECT a.id, a.created_at, a.score*100.0/a.total pct, z.title FROM attempts a JOIN quizzes z ON z.id=a.quiz_id
                    WHERE z.guide_id=? AND a.user_id=? ORDER BY a.id DESC LIMIT 20""", (gid, uid()))[::-1]
    perf = q("""SELECT t.id, t.name, SUM(r.score)*100.0/SUM(r.total) pct, SUM(r.total) n FROM topic_results r
                JOIN topics t ON t.id=r.topic_id WHERE t.guide_id=? AND r.user_id=? GROUP BY t.id""", (gid, uid()))
    for p in perf:
        p["pct"] = round(p["pct"])
    strong = sorted([p for p in perf if p["pct"] >= 80], key=lambda p: (-p["pct"], -p["n"]))[:6]
    weak = sorted([p for p in perf if p["pct"] < 70], key=lambda p: p["pct"])[:6]
    st = tr["stats"]
    return jsonify(
        overall={"pct": round(100 * st["done"] / st["total"]) if st["total"] else 0, **st},
        subjects=subjects, lessons_total=lessons_total, lessons_done=lessons_done,
        study_time={"total": total_min, "days": [{"date": d, "minutes": logged.get(d, 0)} for d in days]},
        quiz={"attempts": [{"date": a["created_at"][:10], "pct": round(a["pct"]), "title": a["title"]} for a in attempts],
              "average": round(sum(a["pct"] for a in attempts) / len(attempts)) if attempts else None},
        strong=strong, weak=weak, streak=streak(uid()))


# --------------------------------------------------------------------------- PDF export
def find_font():
    for p in ("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/dejavu/DejaVuSans.ttf",
              "/Library/Fonts/Arial Unicode.ttf", "C:\\Windows\\Fonts\\arial.ttf"):
        if os.path.exists(p):
            return p
    return None


@app.get("/api/guides/<int:gid>/export.pdf")
def export_pdf(gid):
    from io import BytesIO
    from xml.sax.saxutils import escape
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
    from reportlab.lib.units import mm
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    gd = get_guide(gid)
    font = "Helvetica"
    fp = find_font()
    if fp:
        try:
            pdfmetrics.registerFont(TTFont("PlannerFont", fp))
            font = "PlannerFont"
        except Exception:
            pass
    ss = getSampleStyleSheet()
    base = ParagraphStyle("b", parent=ss["Normal"], fontName=font, fontSize=9.5, leading=13)
    h1 = ParagraphStyle("h1", parent=base, fontSize=20, leading=24, spaceAfter=4)
    h2 = ParagraphStyle("h2", parent=base, fontSize=13, leading=17, spaceBefore=12, spaceAfter=4, textColor=colors.HexColor("#4f46e5"))
    h3 = ParagraphStyle("h3", parent=base, fontSize=10.5, leading=14, spaceBefore=6, textColor=colors.HexColor("#111827"))
    muted = ParagraphStyle("m", parent=base, textColor=colors.HexColor("#6b7280"))
    E = lambda s: escape(str(s))  # noqa

    story = [Paragraph(E(gd["title"]), h1), Paragraph(f"Study plan · generated {today().isoformat()}", muted)]
    if gd["summary"]:
        story += [Spacer(1, 4), Paragraph(E(gd["summary"]), base)]
    tr = build_tree(gid)
    st = tr["stats"]
    story.append(Paragraph(f"Progress: {st['done']} of {st['total']} topics completed", base))
    exams = q("SELECT title, date FROM exams WHERE guide_id=? ORDER BY date", (gid,))
    if exams:
        story.append(Paragraph("Exams", h2))
        for e in exams:
            story.append(Paragraph(f"{E(e['date'])} — {E(e['title'])}", base))
    story.append(Paragraph("Checklist", h2))
    for s in tr["subjects"]:
        story.append(Paragraph(f"{E(s['name'])} — {s['stats']['done']}/{s['stats']['total']}", h3))
        for ch in s["chapters"]:
            story.append(Paragraph(f"<b>{E(ch['name'])}</b>", base))
            for l in ch["lessons"]:
                story.append(Paragraph(f"&nbsp;&nbsp;{E(l['name'])}", muted))
                for t in l["topics"]:
                    mark = "[x]" if t["completed"] else "[ ]"
                    story.append(Paragraph(f"&nbsp;&nbsp;&nbsp;&nbsp;{mark} {E(t['name'])} "
                                           f"<font color='#6b7280'>({t['est_minutes']} min, {t['difficulty']})</font>", base))
    evs = q("""SELECT e.date, e.title, e.kind, e.duration, e.status FROM events e WHERE e.guide_id=? ORDER BY e.date, e.position""", (gid,))
    if evs:
        story.append(Paragraph("Study schedule", h2))
        rows, cur = [], None
        data = [["Date", "Session", "Type", "Min", "Done"]]
        for e in evs:
            d = dt.date.fromisoformat(e["date"])
            label = d.strftime("%a %d %b %Y") if e["date"] != cur else ""
            cur = e["date"]
            data.append([label, Paragraph(E(e["title"]), base), e["kind"], str(e["duration"]), "yes" if e["status"] == "done" else ""])
        tbl = Table(data, colWidths=[34 * mm, 80 * mm, 24 * mm, 12 * mm, 14 * mm], repeatRows=1)
        tbl.setStyle(TableStyle([("FONTNAME", (0, 0), (-1, -1), font), ("FONTSIZE", (0, 0), (-1, -1), 8.5),
                                 ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#eef2ff")),
                                 ("LINEBELOW", (0, 0), (-1, -1), 0.25, colors.HexColor("#e5e7eb")),
                                 ("VALIGN", (0, 0), (-1, -1), "TOP")]))
        story.append(tbl)
    buf = BytesIO()
    SimpleDocTemplate(buf, pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm, topMargin=16 * mm, bottomMargin=16 * mm,
                      title=gd["title"]).build(story)
    buf.seek(0)
    safe = re.sub(r"[^\w\-]+", "_", gd["title"])[:50] or "study_plan"
    return send_file(buf, mimetype="application/pdf", as_attachment=True, download_name=f"{safe}_plan.pdf")


if __name__ == "__main__":
    host = os.environ.get("HOST", "127.0.0.1")
    port = int(os.environ.get("PORT", "5000"))
    print(f"\n  AI Study Planner running at http://{host}:{port}")
    st = ai.status()
    print("  AI:", "MOCK mode (offline test)" if st["mock"] else (f"connected ({st['model']})" if st["configured"]
          else "NOT configured - add ANTHROPIC_API_KEY to .env"), "\n")
    app.run(host=host, port=port, debug=os.environ.get("FLASK_DEBUG") == "1", threaded=True)
