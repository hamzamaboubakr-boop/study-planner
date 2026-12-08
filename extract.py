"""Text extraction from uploaded study material (PDF, DOCX, PPTX, images, text)."""
import os
import re
import shutil
import subprocess
import tempfile

IMAGE_EXT = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".tif", ".tiff"}
TEXT_EXT = {".txt", ".md", ".markdown", ".csv"}
ALLOWED_EXT = {".pdf", ".docx", ".pptx"} | IMAGE_EXT | TEXT_EXT


class ExtractError(Exception):
    pass


def _clean(text):
    text = text.replace("\x00", "")
    text = re.sub(r"[ \t]+\n", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _ocr_image(path):
    if not shutil.which("tesseract"):
        return ""
    langs = os.environ.get("OCR_LANGS", "eng")
    try:
        out = subprocess.run(["tesseract", path, "stdout", "-l", langs],
                             capture_output=True, text=True, timeout=120)
        return out.stdout
    except Exception:
        return ""


def _pdf(path):
    text = ""
    pages = 1
    if shutil.which("pdftotext"):
        try:
            out = subprocess.run(["pdftotext", "-layout", path, "-"],
                                 capture_output=True, text=True, timeout=180)
            text = out.stdout
            pages = max(1, text.count("\f"))
        except Exception:
            text = ""
    if len(text.strip()) < 20:
        try:
            from pypdf import PdfReader
            reader = PdfReader(path)
            pages = len(reader.pages)
            text = "\n\n".join((p.extract_text() or "") for p in reader.pages)
        except Exception as e:
            if not text:
                raise ExtractError(f"Could not read this PDF ({e}).")
    note = ""
    # Scanned PDF: little or no text layer -> OCR the first pages.
    if len(text.strip()) < 100 * pages and shutil.which("pdftoppm") and shutil.which("tesseract"):
        with tempfile.TemporaryDirectory() as tmp:
            try:
                subprocess.run(["pdftoppm", "-r", "150", "-l", "60", "-png", path, os.path.join(tmp, "p")],
                               capture_output=True, timeout=300)
                parts = []
                for name in sorted(os.listdir(tmp)):
                    parts.append(_ocr_image(os.path.join(tmp, name)))
                ocr = "\n\n".join(parts)
                if len(ocr.strip()) > len(text.strip()):
                    text = ocr
                    note = "Scanned PDF read with OCR (first 60 pages)."
            except Exception:
                pass
    return text, note


def _docx(path):
    try:
        import docx
    except ImportError:
        raise ExtractError("python-docx is not installed (pip install python-docx).")
    try:
        d = docx.Document(path)
    except Exception as e:
        raise ExtractError(f"Could not read this Word file ({e}).")
    lines = []
    for p in d.paragraphs:
        t = p.text.strip()
        if not t:
            continue
        style = (p.style.name or "").lower() if p.style is not None else ""
        m = re.match(r"heading\s*(\d)", style)
        if m:
            lines.append("#" * min(int(m.group(1)), 4) + " " + t)
        elif style == "title":
            lines.append("# " + t)
        else:
            lines.append(t)
    for table in d.tables:
        for row in table.rows:
            cells = [c.text.strip() for c in row.cells]
            if any(cells):
                lines.append(" | ".join(cells))
    return "\n".join(lines), ""


def _pptx(path):
    try:
        from pptx import Presentation
    except ImportError:
        raise ExtractError("python-pptx is not installed (pip install python-pptx).")
    try:
        prs = Presentation(path)
    except Exception as e:
        raise ExtractError(f"Could not read this PowerPoint file ({e}).")
    out = []
    for i, slide in enumerate(prs.slides, 1):
        out.append(f"## Slide {i}")
        for shape in slide.shapes:
            if getattr(shape, "has_text_frame", False) and shape.has_text_frame:
                for para in shape.text_frame.paragraphs:
                    t = "".join(r.text for r in para.runs).strip()
                    if t:
                        out.append(t)
            if getattr(shape, "has_table", False) and shape.has_table:
                for row in shape.table.rows:
                    out.append(" | ".join(c.text.strip() for c in row.cells))
        if slide.has_notes_slide and slide.notes_slide.notes_text_frame is not None:
            n = slide.notes_slide.notes_text_frame.text.strip()
            if n:
                out.append("Notes: " + n)
    return "\n".join(out), ""


def extract_file(path, filename):
    """Return (text, note). Raises ExtractError with a user-friendly message."""
    ext = os.path.splitext(filename)[1].lower()
    if ext == ".pdf":
        text, note = _pdf(path)
    elif ext == ".docx":
        text, note = _docx(path)
    elif ext == ".pptx":
        text, note = _pptx(path)
    elif ext in IMAGE_EXT:
        text, note = _ocr_image(path), "Image read with OCR."
    elif ext in TEXT_EXT:
        with open(path, "rb") as f:
            raw = f.read()
        for enc in ("utf-8-sig", "utf-16", "cp1256", "latin-1"):
            try:
                text = raw.decode(enc)
                break
            except Exception:
                continue
        note = ""
    elif ext in (".doc", ".ppt"):
        raise ExtractError("Old .doc/.ppt formats are not supported. Please save as .docx/.pptx or PDF.")
    else:
        raise ExtractError(f"Unsupported file type '{ext}'.")
    return _clean(text), note
