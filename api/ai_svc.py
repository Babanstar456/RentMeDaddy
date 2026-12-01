"""
Vercel Python Function: serves the RentMeDaddy AI (FastAPI) at /ai-svc/*.
Uses the compact numpy models committed in ai/models/compact.npz, so the
bundle needs only fastapi + numpy (see requirements.txt at the repo root).
"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "ai"))

from app import app as _fastapi  # noqa: E402

PREFIXES = ("/ai-svc", "/api/ai_svc")


async def app(scope, receive, send):
    # Vercel forwards the original path; strip our mount prefix so FastAPI routes match.
    if scope.get("type") in ("http", "websocket"):
        path = scope.get("path", "")
        for p in PREFIXES:
            if path == p or path.startswith(p + "/"):
                scope = dict(scope, path=path[len(p):] or "/", raw_path=(path[len(p):] or "/").encode())
                break
    await _fastapi(scope, receive, send)
