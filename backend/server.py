"""
The web server: run from backend/ with   ../.venv/bin/uvicorn server:app --port 8000

This file only sets the app up. The API itself is in routes/ (one module per feature, listed in
routes/__init__.py); the page, scripts, styles and drawings are served from frontend/ and sprites/.
"""
from __future__ import annotations

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.gzip import GZipMiddleware
from starlette.middleware.trustedhost import TrustedHostMiddleware

from visuals import engines
from materials import library
from core import paths
from materials import slides
from routes import ROUTERS


class SelectiveGZip(GZipMiddleware):
    """GZip text responses (html/json/js) but not binaries that are already
    compressed -- re-gzipping a 2 MB woff2 per request costs CPU and saves nothing."""

    SKIP_PREFIXES = ("/fonts/", "/sprites/", "/voices/", "/anki-media/", "/stock/")

    async def __call__(self, scope, receive, send):
        if scope.get("type") == "http" and scope.get("path", "").startswith(self.SKIP_PREFIXES):
            await self.app(scope, receive, send)
            return
        await super().__call__(scope, receive, send)


# Only answer requests addressed to this computer by name. A web page that points its own domain at
# 127.0.0.1 (DNS rebinding) would otherwise count as "same origin" and could read and change everything.
LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"]

app = FastAPI()
app.add_middleware(SelectiveGZip, minimum_size=2048)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=LOCAL_HOSTS)


@app.exception_handler(engines.EngineError)
async def engine_problem(request: Request, error: engines.EngineError):
    return JSONResponse(status_code=400, content={"detail": str(error)})


@app.exception_handler(slides.SlidesError)
async def slides_problem(request: Request, error: slides.SlidesError):
    """Unreadable or unsupported slide files, gone uploads -> 400 with a message for the student."""
    return JSONResponse(status_code=400, content={"detail": str(error)})


@app.exception_handler(library.LibraryError)
async def library_conflict(request: Request, error: library.LibraryError):
    """Library requests that clash with the current state (name taken, chapter gone...) -> 409."""
    return JSONResponse(status_code=409, content={"detail": str(error)})


@app.middleware("http")
async def static_cache_policy(request, call_next):
    """CSS/JS must revalidate so edits show up on a plain refresh. Fonts are
    versioned by URL (?v=N) and large, so they keep long-lived caching."""
    response = await call_next(request)
    if request.url.path.startswith(("/css/", "/js/")):
        response.headers["Cache-Control"] = "no-cache"
    return response


for router in ROUTERS:
    app.include_router(router)

app.mount("/anki-media", StaticFiles(directory=paths.ANKI_MEDIA_DIR), name="anki-media")
app.mount("/sprites", StaticFiles(directory=paths.SPRITES_DIR), name="sprites")
app.mount("/voices", StaticFiles(directory=paths.VOICES_DIR, check_dir=False), name="voices")
for folder in ("fonts", "icons", "css", "js"):
    app.mount(f"/{folder}", StaticFiles(directory=paths.FRONTEND_DIR / folder, check_dir=False), name=folder)


@app.get("/")
def index():
    return FileResponse(paths.FRONTEND_DIR / "index.html")


def _favicon():
    """Serve the app icon. Browsers ask for /favicon.ico by default, so both
    paths map to the same file. Cached hard: the image changes rarely."""
    path = paths.FRONTEND_DIR / "teachmoeicon.ico"
    if not path.exists():
        raise HTTPException(404, "icon not found")
    return FileResponse(path, media_type="image/x-icon", headers={"Cache-Control": "public, max-age=604800"})


@app.get("/teachmoeicon.ico", include_in_schema=False)
def favicon_ico():
    return _favicon()


@app.get("/favicon.ico", include_in_schema=False)
def favicon_default():
    return _favicon()
