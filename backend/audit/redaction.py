from __future__ import annotations

import hashlib
import re


EMAIL = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
PHONE = re.compile(r"(?<!\d)(?:\+?\d[\s-]?){8,15}(?!\d)")
BEARER = re.compile(r"(?i)bearer\s+[A-Za-z0-9._~+/=-]+")
SECRET = re.compile(r"(?i)(api[_-]?key|secret|password)\s*[:=]\s*[^\s,;]+")


def prompt_hash(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def redact_text(text: str) -> str:
    text = BEARER.sub("Bearer [REDACTED]", text)
    text = SECRET.sub(lambda match: f"{match.group(1)}=[REDACTED]", text)
    text = EMAIL.sub("[EMAIL]", text)
    return PHONE.sub("[PHONE]", text)


def safe_excerpt(text: str, limit: int = 160) -> str:
    cleaned = " ".join(redact_text(text).split())
    return cleaned[:limit] + ("..." if len(cleaned) > limit else "")

