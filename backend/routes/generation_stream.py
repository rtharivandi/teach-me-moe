"""Reconnect multiple lesson streams to one worker, even after the first tab leaves."""
from __future__ import annotations

import asyncio
import json
import logging
import threading

from fastapi import BackgroundTasks, HTTPException
from fastapi.responses import StreamingResponse
from starlette.background import BackgroundTask

from lessons import checkpoints
from materials import library

_lock = threading.Lock()
_active = {}
KEEPALIVE_SECONDS = 8.0


class Stream:
    def __init__(self):
        self.changed = threading.Condition()
        self.events = []

    def publish(self, **event):
        with self.changed:
            self.events.append(event)
            self.changed.notify_all()

    def progress(self, stage, label, sprite):
        self.publish(type="progress", stage=stage, label=label, sprite=sprite)

    def chunks(self):
        position = 0
        while True:
            with self.changed:
                ready = self.changed.wait_for(lambda: position < len(self.events), KEEPALIVE_SECONDS)
            if not ready:
                yield ": ping\n\n"
                continue
            event = self.events[position]
            position += 1
            yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"
            if event["type"] in ("done", "error"):
                return

    def run(self, checkpoint, generate):
        tasks = BackgroundTasks()
        try:
            record = generate(checkpoint, self.progress, tasks)
            event = dict(type="done", record=record, generation=checkpoint.path.stem)
        except HTTPException as error:
            event = dict(type="error", message=str(error.detail))
        except library.LibraryError as error:
            event = dict(type="error", message=str(error))
        except Exception as error:
            logging.error("Lesson generation stopped (%s)", type(error).__name__)
            event = dict(type="error", message="Could not finish this lesson. Resume it from Home.")
        with _lock:
            _active.pop(checkpoint.path, None)
            self.publish(**event)
        # The original response may have gone away before notes were scheduled.
        if event["type"] == "done" and tasks.tasks:
            asyncio.run(tasks())


def start(generate, specification=None, identifier=None):
    with _lock:
        if identifier is None:
            checkpoint = checkpoints.Checkpoint.create(specification)
        else:
            try:
                checkpoint = checkpoints.Checkpoint.read(checkpoints.location(identifier))
            except FileNotFoundError:
                raise HTTPException(404, "This saved generation is no longer available.")
        stream = _active.get(checkpoint.path)
        if not stream:
            stream = Stream()
            stream.worker = threading.Thread(target=stream.run, args=(checkpoint, generate), daemon=True)
            _active[checkpoint.path] = stream
            stream.worker.start()
    return StreamingResponse(stream.chunks(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
                             background=BackgroundTask(stream.worker.join))


def pending():
    results = []
    with _lock:
        for path in checkpoints.directory().glob("*.json"):
            try:
                saved = checkpoints.Checkpoint.read(path).data
                title = saved.get("title") or saved["specification"]["topic"]
                results.append(dict(id=path.stem, stage=saved["stage"], title=title, running=path in _active))
            except (OSError, ValueError, KeyError):
                logging.warning("Cannot read saved generation %s", path.stem)
    return results


def discard(identifier):
    with _lock:
        try:
            path = checkpoints.location(identifier)
            if path in _active:
                raise HTTPException(409, "This lesson is still being prepared.")
            path.unlink()
        except FileNotFoundError:
            raise HTTPException(404, "This saved generation is no longer available.")
    return {"ok": True}
