# StudyPlanner — AI study planner

Upload a study guide (PDF, DOCX, PPTX, images, text). The AI reads it and builds a checklist, a calendar, explanations,
quizzes, flashcards and progress tracking — all grounded in *your* material.

## Run it

```bash
cd study-planner
python3 -m venv .venv && source .venv/bin/activate     # optional
pip install -r requirements.txt
cp .env.example .env                                   # then edit .env (see below)
python app.py
```

Open http://127.0.0.1:5000, create an account, and upload a guide.

Optional system tools (the app works without them): `pdftotext` (poppler) for better PDF text, `tesseract` for scanned
PDFs / photos (set `OCR_LANGS=eng+ara` etc. for other languages). Without tesseract, images are read with Claude's vision.

## Connect the AI

1. Create an API key at https://console.anthropic.com/.
2. Put it in `.env`: `ANTHROPIC_API_KEY=sk-ant-...`
3. Restart `python app.py`. Settings → "AI connection" should say **Connected**.

The key is read only by the Python server. The browser never sees it, and `.env` is git-ignored.
Without a key you can still sign in and upload, but analysis, explanations, quizzes and chat will say that AI is not connected.

`AI_PROVIDER=mock` runs an offline fake AI for testing the app. It is not real AI output.

## How it works

| Layer | Files |
|---|---|
| Backend (Flask + SQLite) | `app.py` routes · `db.py` schema · `ai.py` Claude calls · `extract.py` file reading · `retrieval.py` finds relevant passages · `scheduler.py` study-plan generator |
| Frontend (no build step) | `static/index.html`, `styles.css`, `core.js` (router, API, auth), `views-*.js` (pages) |

- **Grounding:** the full text of your guide is stored. For every explanation, quiz and chat answer the server retrieves the passages most
  relevant to the topic and sends only those to the AI, with instructions to stay within them.
- **Analysis:** long guides are analyzed in chunks and merged into subject › chapter › lesson › topic, with estimated time, difficulty,
  key terms and objectives. It runs in the background; you can leave the page.
- **Scheduler:** deterministic and predictable. It uses only your available days and hours, splits long/hard topics across different days,
  caps topics per day, reserves the end of the window for revision and practice tests, and adds a final review before each exam.
  It warns you when the time before an exam is not enough.
- **Missed sessions:** a banner offers to re-plan everything still to learn from today.
- **Spaced repetition:** completed topics get review reminders (1, 3, 7, 14, 30 days); flashcards use an SM-2-style schedule.
- **PDF export:** Progress page → "Export plan as PDF".

## Security notes

Passwords are hashed; sessions use HttpOnly cookies; state-changing requests require a custom header (CSRF protection);
every query is scoped to the signed-in user; login attempts are rate-limited. For deployment: serve over HTTPS, set `COOKIE_SECURE=1`
and a `SECRET_KEY`, and run behind a production server (e.g. `gunicorn -w 1 --threads 8 app:app` — keep one worker, because analysis jobs run in-process).

## Limits to know about

- AI output can contain mistakes; explanations and checklists are editable for that reason.
- Very large guides (hundreds of pages) take several minutes and use more API credits.
- Scanned documents depend on OCR quality.
