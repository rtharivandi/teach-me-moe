"""One private, atomically replaced file per streamed lesson, retained until acknowledged."""
from __future__ import annotations

import json
import re
import uuid
from pathlib import Path

from core import files, paths


def directory() -> Path:
    return paths.MEMORY_DIR / "generations"


def location(identifier: str) -> Path:
    if not re.fullmatch("[a-f0-9]{32}", identifier):
        raise FileNotFoundError
    return directory() / (identifier + ".json")


class Checkpoint:
    def __init__(self, path: Path, data: dict):
        self.path = path
        self.data = data

    @classmethod
    def create(cls, specification):
        checkpoint = cls(location(uuid.uuid4().hex), {})
        checkpoint.replace(stage="drafting", specification=specification)
        return checkpoint

    @classmethod
    def read(cls, path):
        return cls(path, json.loads(path.read_text(encoding="utf-8")))

    def replace(self, **data):
        files.write_json(self.path, data)
        self.data = data

    def advance(self, stage, lecture, **extra):
        # Once we have a draft, the original slides and study material are no longer needed.
        specification = self.data["specification"].copy()
        specification.pop("request_text", None)
        self.replace(stage=stage, specification=specification, lecture=lecture, **extra)

    def reserve(self, identifier, created):
        self.replace(**dict(self.data, session_id=identifier, created=created))

    def finish(self, record):
        self.replace(stage="done", session_id=record["id"], title=record["lecture"]["title"],
                     created=record["created"])
