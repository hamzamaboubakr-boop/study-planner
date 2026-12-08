"""Lightweight keyword retrieval over a study guide's text.

Used so explanations, quizzes and chat answers are grounded in the passages of the
uploaded material that are relevant to the question (no vector DB needed).
"""
import math
import re
from collections import Counter

STOP = set("""a an and are as at be but by for from has have he her his i if in into is it its of on or our she
that the their them then there these they this to was we were what when where which who will with you your
من في على الى إلى عن هذا هذه ذلك التي الذي ان أن او أو ما هو هي كان""".split())

_cache = {}


def tokens(text):
    return [w for w in re.findall(r"\w+", text.lower(), flags=re.UNICODE) if len(w) > 2 and w not in STOP]


def _chunks(text, size=1400, overlap=200):
    paras = [p.strip() for p in re.split(r"\n\s*\n", text) if p.strip()]
    out, cur = [], ""
    for p in paras:
        if len(cur) + len(p) + 2 <= size:
            cur = (cur + "\n\n" + p) if cur else p
        else:
            if cur:
                out.append(cur)
            if len(p) > size:
                step = size - overlap
                for i in range(0, len(p), step):
                    out.append(p[i:i + size])
                cur = ""
            else:
                cur = p
    if cur:
        out.append(cur)
    return out


def _index(guide_id, text):
    key = (guide_id, len(text))
    if key in _cache:
        return _cache[key]
    chunks = _chunks(text)
    toks = [Counter(tokens(c)) for c in chunks]
    df = Counter()
    for t in toks:
        df.update(t.keys())
    idx = (chunks, toks, df)
    if len(_cache) > 20:
        _cache.clear()
    _cache[key] = idx
    return idx


def search(guide_id, text, query, limit_chars=6000, max_chunks=6):
    """Return the most relevant passages for `query` joined into one string."""
    if not text:
        return ""
    chunks, toks, df = _index(guide_id, text)
    if not chunks:
        return ""
    n = len(chunks)
    q = Counter(tokens(query))
    if not q:
        return "\n\n---\n\n".join(chunks[:2])[:limit_chars]
    scored = []
    for i, t in enumerate(toks):
        s = 0.0
        for w, qc in q.items():
            if w in t:
                idf = math.log(1 + (n - df[w] + 0.5) / (df[w] + 0.5))
                s += idf * (1 + math.log(t[w])) * min(qc, 3)
        if s > 0:
            scored.append((s, i))
    scored.sort(reverse=True)
    picked = sorted(i for _, i in scored[:max_chunks])
    if not picked:
        return ""
    out, total = [], 0
    for i in picked:
        c = chunks[i]
        if total + len(c) > limit_chars:
            c = c[: max(0, limit_chars - total)]
        if not c:
            break
        out.append(c)
        total += len(c)
    return "\n\n---\n\n".join(out)
