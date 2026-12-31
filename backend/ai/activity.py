"""Tracks Net-san's live tool and internet activity so the frontend can show a subtle indicator
above her head while she searches the web, checks numbers, finds pictures, or jots down notes."""
from __future__ import annotations

from contextlib import contextmanager
import threading
import time
from typing import Optional

RECENT_HOLD_SECONDS = 1.25  # brief hold so fast tools (calculator, memory) remain visible to a 350ms poll

TOOL_ACTIVITIES = {
    "web_search": ("web", "Looking it up…"),
    "read_web_page": ("web", "Reading a page…"),
    "web_fetch": ("web", "Reading a page…"),
    "find_image": ("image", "Finding a picture…"),
    "calculate": ("calc", "Checking the math…"),
    "list_materials": ("notes", "Checking your library…"),
    "read_material": ("notes", "Reading your notes…"),
    "open_note": ("notes", "Checking her notes…"),
    "remember_about_student": ("memory", "Jotting that down…"),
    "update_student": ("memory", "Jotting that down…"),
    "remember_name_i_gave": ("memory", "Jotting that down…"),
}

_lock = threading.Lock()
_counter = 0
_active: dict[int, dict] = {}
_recent_entry: Optional[dict] = None
_recent_until = 0.0


def start_activity(kind: str, label: str, tool: str = "") -> int:
    """Marks a live tool/internet activity as running and returns a token for end_activity."""
    global _counter
    with _lock:
        _counter += 1
        token = _counter
        _active[token] = {"kind": kind, "label": label, "tool": tool}
        return token


def end_activity(token: Optional[int]) -> None:
    """Marks a live activity finished, keeping it briefly in _recent_entry for fast-tool visibility."""
    global _recent_entry, _recent_until
    if token is None:
        return
    with _lock:
        entry = _active.pop(token, None)
        if entry is not None:
            _recent_entry = entry
            _recent_until = time.monotonic() + RECENT_HOLD_SECONDS


def clear_activity() -> None:
    """Clears all active and recent activity entries (used by unit tests)."""
    global _recent_entry, _recent_until
    with _lock:
        _active.clear()
        _recent_entry = None
        _recent_until = 0.0


def current_activity() -> Optional[dict]:
    """Returns the newest currently running activity, or a just-finished one within RECENT_HOLD_SECONDS."""
    now = time.monotonic()
    with _lock:
        if _active:
            latest_token = max(_active)
            return dict(_active[latest_token])
        if _recent_entry is not None and now < _recent_until:
            return dict(_recent_entry)
        return None


@contextmanager
def track_activity(kind: str, label: str, tool: str = ""):
    token = start_activity(kind, label, tool=tool)
    try:
        yield
    finally:
        end_activity(token)


@contextmanager
def track_tool(tool_name: str):
    kind, label = TOOL_ACTIVITIES.get(tool_name, ("tool", "Using a tool…"))
    with track_activity(kind, label, tool=tool_name):
        yield
