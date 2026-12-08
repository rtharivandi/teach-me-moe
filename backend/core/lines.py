"""
Net-san's hand-written lines (NETSAN_LINES.md in the project root): reactions, idle chatter,
greetings. The owner writes them; the app only picks from them.

Format: `## slot` headings, one `- line` per bullet, `>` description lines ignored. Lines starting
with `[TEMP]` are placeholders: they are used only while a slot has no line of the owner's own.
"""
from __future__ import annotations

import re

from core import paths

TEMP_MARKER = "[TEMP]"


def read_lines() -> dict:
    """slot -> list of lines (the owner's lines, or the [TEMP] ones while there are none)."""
    if not paths.LINES_FILE.exists():
        return {}
    slots: dict = {}
    current = None
    for raw_line in paths.LINES_FILE.read_text(encoding="utf-8").splitlines():
        heading = re.match(r"^##\s+([a-z0-9_]+)\s*$", raw_line.strip())
        if heading:
            current = heading.group(1)
            slots[current] = {"own": [], "temp": []}
            continue
        if current is None or not raw_line.lstrip().startswith("- "):
            continue
        text = raw_line.lstrip()[2:].strip()
        if text.startswith(TEMP_MARKER):
            slots[current]["temp"].append(text[len(TEMP_MARKER):].strip())
        elif text:
            slots[current]["own"].append(text)
    return {slot: found["own"] or found["temp"] for slot, found in slots.items()}
