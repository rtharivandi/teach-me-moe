"""Limit incoming file sizes and keep document parsing off the request event loop."""
from __future__ import annotations

import asyncio
from concurrent.futures import ThreadPoolExecutor
from threading import BoundedSemaphore
from urllib.parse import unquote

from fastapi import HTTPException, Request

WORKERS = 2
_pool = ThreadPoolExecutor(max_workers=WORKERS, thread_name_prefix="import")
_slots = BoundedSemaphore(WORKERS)


async def process(request: Request, limit: int, fallback_name: str, parse):
    too_large = f"File too large (max {limit // (1024 * 1024)} MB)."
    declared = request.headers.get("content-length")
    if declared and not declared.isdecimal():
        raise HTTPException(400, "Invalid upload size.")
    if declared and int(declared) > limit:
        raise HTTPException(413, too_large)
    if not _slots.acquire(blocking=False):
        raise HTTPException(503, "Both import workers are busy. Try again shortly.")
    try:
        chunks = []
        size = 0
        async for chunk in request.stream():
            size += len(chunk)
            if size > limit:
                raise HTTPException(413, too_large)
            if chunk:
                chunks.append(chunk)
        if not size:
            raise HTTPException(400, "Empty or too large upload.")
        filename = unquote(request.headers.get("x-filename") or fallback_name)[:200]

        def run():
            return parse(b"".join(chunks), filename)

        job = _pool.submit(run)
    except BaseException:
        _slots.release()
        raise
    # A disconnected client must not release the slot while its parser is still running.
    job.add_done_callback(lambda finished: _slots.release())
    return await asyncio.wrap_future(job)
