"""
Engines: small interactive JavaScript simulations Net-san writes once and reuses with different
settings (e.g. one "normal-distribution" engine shown with mean 0 / sd 1, then with sd 0.1).

    teacher-memory/engines/<name>.json
    {"name": "normal-distribution", "title": "Normal distribution", "description": "...",
     "kind": "plot" | "stepper" | "simulation",
     "schema": [{"name": "mean", "label": "Mean μ", "type": "number", "min": -5, "max": 5, "step": 0.1, "default": 0}, ...],
     "state": ["mean", "sd", "area_within_1"],      # values the engine reports, usable by challenges
     "libraries": ["https://cdn.jsdelivr.net/npm/...@1.2.3/..."],
     "code": "function createEngine(root, params, kit) { ... }",
     "created": ..., "updated": ..., "version": 1}

The code only ever runs in the browser, in a sandboxed frame (frontend/js/engines.js).
"""
from __future__ import annotations

import json
import re
import threading
import time
from pathlib import Path
from typing import Optional

from core import paths

NAME_PATTERN = re.compile(r"[a-z0-9][a-z0-9-]{1,48}")
ALLOWED_SCRIPT_HOSTS = ("https://cdnjs.cloudflare.com/", "https://cdn.jsdelivr.net/", "https://unpkg.com/")
KINDS = ("plot", "stepper", "simulation")
PARAM_TYPES = ("number", "boolean", "choice", "text")
MAX_CODE_CHARACTERS = 30000
ENGINES_LOCK = threading.Lock()


class EngineError(ValueError):
    """A request about an engine that cannot be done (shown to the student as-is)."""


def engine_name(raw: str) -> str:
    """'Normal Distribution!' -> 'normal-distribution'."""
    name = re.sub(r"[^a-z0-9]+", "-", str(raw or "").lower()).strip("-")[:48]
    if not NAME_PATTERN.fullmatch(name):
        raise EngineError(f'"{raw}" is not a usable engine name.')
    return name


def _path(name: str) -> Path:
    if not NAME_PATTERN.fullmatch(name or ""):
        raise EngineError("bad engine name")
    return paths.ENGINES_DIR / f"{name}.json"


# ---------------------------------------------------------------- validation
def _number(value, fallback=None):
    try:
        number = float(value)
        return int(number) if number.is_integer() else number
    except (TypeError, ValueError):
        return fallback


def normalize_schema(raw_schema) -> list[dict]:
    """The parameter list made safe and complete (it becomes the engine's controls)."""
    schema, seen = [], set()
    for entry in raw_schema or []:
        if not isinstance(entry, dict):
            continue
        name = re.sub(r"[^A-Za-z0-9_]", "_", str(entry.get("name") or ""))[:40]
        if not name or name in seen:
            continue
        seen.add(name)
        kind = entry.get("type") if entry.get("type") in PARAM_TYPES else "number"
        cleaned = {"name": name, "label": str(entry.get("label") or name)[:40], "type": kind}
        if kind == "number":
            minimum, maximum = _number(entry.get("min"), 0), _number(entry.get("max"), 10)
            if maximum <= minimum:
                maximum = minimum + 1
            cleaned.update(min=minimum, max=maximum, step=_number(entry.get("step"), "any") or "any",
                           default=_number(entry.get("default"), minimum))
        elif kind == "boolean":
            cleaned["default"] = bool(entry.get("default"))
        elif kind == "choice":
            options = [str(option)[:40] for option in entry.get("options") or []][:12] or ["a", "b"]
            cleaned.update(options=options, default=str(entry.get("default") or options[0]))
        else:
            cleaned["default"] = str(entry.get("default") or "")[:200]
        schema.append(cleaned)
    return schema[:8]


def normalize_params(schema: list[dict], raw_params) -> dict:
    """Net-san's setting for one appearance of an engine: known names only, sensible types.
    Numbers may lie outside the slider range on purpose (extreme examples)."""
    raw_params = raw_params if isinstance(raw_params, dict) else {}
    params = {}
    for entry in schema:
        if entry["name"] not in raw_params:
            continue
        value = raw_params[entry["name"]]
        if entry["type"] == "number":
            value = _number(value)
            if value is None:
                continue
        elif entry["type"] == "boolean":
            value = bool(value)
        else:
            value = str(value)[:200]
        params[entry["name"]] = value
    return params


def safe_libraries(raw_libraries) -> list[str]:
    return [str(url) for url in raw_libraries or []
            if isinstance(url, str) and url.startswith(ALLOWED_SCRIPT_HOSTS) and '"' not in url and len(url) < 300][:4]


def normalize_spec(raw: dict) -> dict:
    """A new engine as Net-san declared it inside a lesson (everything but the code)."""
    return {"name": engine_name(raw.get("name")),
            "title": str(raw.get("title") or raw.get("name"))[:60],
            "description": str(raw.get("description") or "")[:400],
            "kind": raw.get("kind") if raw.get("kind") in KINDS else "plot",
            "schema": normalize_schema(raw.get("params") or raw.get("schema")),
            "state": [re.sub(r"[^A-Za-z0-9_]", "_", str(key))[:40] for key in raw.get("state") or []][:12]}


# ---------------------------------------------------------------- storage
def load(name: str) -> Optional[dict]:
    path = _path(name)
    if not path.exists():
        return None
    return json.loads(path.read_text(encoding="utf-8"))


def save(engine: dict) -> dict:
    paths.ENGINES_DIR.mkdir(parents=True, exist_ok=True)
    if len(engine.get("code") or "") > MAX_CODE_CHARACTERS:
        raise EngineError("The engine code is too long.")
    with ENGINES_LOCK:
        previous = load(engine["name"])
        engine["created"] = (previous or {}).get("created") or time.time()
        engine["updated"] = time.time()
        engine["version"] = (previous or {}).get("version", 0) + 1
        _path(engine["name"]).write_text(json.dumps(engine, indent=2, ensure_ascii=False), encoding="utf-8")
    return engine


def delete(name: str) -> None:
    _path(name).unlink(missing_ok=True)


def all_engines() -> list[dict]:
    if not paths.ENGINES_DIR.exists():
        return []
    engines = []
    for path in sorted(paths.ENGINES_DIR.glob("*.json")):
        try:
            engines.append(json.loads(path.read_text(encoding="utf-8")))
        except (OSError, json.JSONDecodeError):
            continue
    return engines


def summary(engine: dict, with_code: bool = False) -> dict:
    keys = ["name", "title", "description", "kind", "schema", "state", "libraries", "updated", "version"]
    if with_code:
        keys.append("code")
    return {key: engine.get(key) for key in keys}


def describe_for_prompt() -> str:
    """The engines Net-san can reuse, for her system prompt."""
    lines = []
    for engine in all_engines():
        params = ", ".join(
            f"{entry['name']} ({entry['type']}"
            + (f" {entry['min']}..{entry['max']}" if entry["type"] == "number" else "")
            + (f" {'/'.join(entry['options'])}" if entry["type"] == "choice" else "") + ")"
            for entry in engine.get("schema") or [])
        state = f"; state for challenges: {', '.join(engine['state'])}" if engine.get("state") else ""
        lines.append(f"- `{engine['name']}` ({engine.get('kind', 'plot')}): {engine.get('description', '')} Params: {params or 'none'}{state}")
    return "\n".join(lines) or "(none yet)"


def usage_counts() -> dict:
    """engine name -> number of sessions that show it."""
    counts: dict = {}
    for path in paths.SESSIONS_DIR.glob("*.json"):
        try:
            text = path.read_text(encoding="utf-8")
        except OSError:
            continue
        if '"engine"' not in text:
            continue
        try:
            record = json.loads(text)
        except json.JSONDecodeError:
            continue
        names = set()
        steps = [step for page in record.get("lecture", {}).get("pages", []) for step in page.get("steps", [])]
        steps += [step for detour in record.get("detours", []) for step in detour.get("steps", [])]
        for step in steps:
            if step.get("format") == "engine" and isinstance(step.get("engine"), dict):
                names.add(step["engine"].get("name"))
        for name in names:
            counts[name] = counts.get(name, 0) + 1
    return counts
