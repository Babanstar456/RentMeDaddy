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


def _restore(scope):
    """vercel.json rewrites /ai-svc/<path> to /api/ai_svc?__p=/<path>; recover <path>."""
    from urllib.parse import parse_qsl, urlencode
    qs = parse_qsl(scope.get("query_string", b"").decode(), keep_blank_values=True)
    orig = next((v for k, v in qs if k in ("rmdpath", "__p")), None)
    path = scope.get("path", "")
    if orig is not None:
        path = orig if orig.startswith("/") else "/" + orig
        qs = [(k, v) for k, v in qs if k not in ("rmdpath", "__p")]
    else:
        for p in PREFIXES:
            if path == p or path.startswith(p + "/"):
                path = path[len(p):] or "/"
                break
    return dict(scope, path=path, raw_path=path.encode(), query_string=urlencode(qs).encode())


async def app(scope, receive, send):
    if scope.get("type") in ("http", "websocket"):
        scope = _restore(scope)
    await _fastapi(scope, receive, send)
