"""
Net-san's memory of how the student learns, as a tree (MEMORY_MODE=tree):

    MEMORY.md             the log: one dated line per note (tools.update_student), only ever grows
    LEARNING_PROFILE.md   a short profile condensed from the whole log; every entry has an ID and
                          names the log lines it sums up:  - (P3) Define formula symbols first. [log 18, 19]

Prompts get the profile, the log lines not condensed yet, and the full lines behind the entries that
match the request (opened by the server). Net-san can open one more entry herself with the
`open_note` tool, within a strict budget per request (note_budget). With MEMORY_MODE=full (the
default for now) prompts get the whole log as before and none of this runs.

The profile is rebuilt from the WHOLE log every CONDENSE_EVERY new lines (condense_if_due, a
background task after lessons), so something one rewrite dropped can come back in the next.
"""
from __future__ import annotations

import contextlib
import contextvars
import datetime
import json
import os
import re
import threading

from ai import llm
from core import paths
from core.prompt_text import prompt_text

CONDENSE_EVERY = 5                # new log lines before the profile is rebuilt
PROFILE_HARD_LIMIT = 3000         # characters; a longer profile is rejected
PROFILE_TARGET = 2000             # characters the condensing prompt aims for
MAX_UNCOVERED_SHARE = 0.25        # a profile may leave at most this share of log lines unaccounted for
LESSON_OPEN_LIMIT = 2             # entries Net-san may open per lesson or raised hand
CHAT_OPEN_LIMIT = 1               # ... per chat reply
OPEN_CHARACTER_LIMIT = 3000       # characters of log lines she may open per request
SERVER_OPEN_ENTRIES = 3           # entries the server opens before a lesson, at most ...
SERVER_OPEN_CHARACTERS = 3000     # ... and this many characters of their lines
MIN_MATCHING_WORDS = 2            # an entry matches a request only when they share this many words

LOG_LINE = re.compile(r"^- (.*)$")
ENTRY_ID = re.compile(r"\((P\d+)\)")
LINE_REFERENCE = re.compile(r"\[log ([0-9,\s\-–]+)\]")
WORD = re.compile(r"[a-z0-9_]{3,}")
COMMON_WORDS = set("""
the and for with what how does why that this from into about teach lesson asked asking explain intro
introduction more again they them their was were are has have had not but its it's can could would
should will just like also then than when which who whom where there here been being very much many
""".split())

_condense_lock = threading.Lock()
_budget = contextvars.ContextVar("note_budget", default=None)


def tree_mode() -> bool:
    """Tree memory (condensed LEARNING_PROFILE.md + on-demand open_note) is the default; set MEMORY_MODE=full for the raw log."""
    return os.environ.get("MEMORY_MODE", "tree").strip().lower() == "tree"


# ---------------------------------------------------------------- the log
def log_lines() -> dict:
    """{line number: note} for every note in MEMORY.md. Line numbers are the file's own (1 = the
    header sentence, which is not a note): the file only grows, so a number never changes."""
    if not paths.MEMORY_FILE.exists():
        return {}
    notes = {}
    for number, line in enumerate(paths.MEMORY_FILE.read_text(encoding="utf-8").splitlines(), start=1):
        match = LOG_LINE.match(line.strip())
        if match:
            notes[number] = match.group(1).strip()
    return notes


def numbered(notes: dict, numbers) -> str:
    return "\n".join(f"line {number}: {notes[number]}" for number in numbers if number in notes)


def read_state() -> dict:
    try:
        return json.loads(paths.PROFILE_STATE_FILE.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}


def pending_numbers(notes: dict) -> list:
    """Log lines written since the profile was last rebuilt."""
    condensed_through = int(read_state().get("condensed_through") or 0)
    return [number for number in sorted(notes) if number > condensed_through]


# ---------------------------------------------------------------- the profile
def read_profile() -> str:
    if not paths.PROFILE_FILE.exists():
        return ""
    return paths.PROFILE_FILE.read_text(encoding="utf-8").strip()


def line_numbers(reference: str) -> list:
    """"8-10, 18" -> [8, 9, 10, 18]."""
    numbers = []
    for part in re.split(r"[,\s]+", reference.strip()):
        bounds = re.split(r"[-–]", part)
        if not part or not all(bound.isdigit() for bound in bounds):
            continue
        first, last = int(bounds[0]), int(bounds[-1])
        numbers.extend(range(first, last + 1) if last >= first else [first])
    return numbers


def parse_profile(profile: str) -> dict:
    """{"P3": {"text": the entry's line, "lines": [18, 19]}} for every entry with an ID."""
    entries = {}
    for line in profile.splitlines():
        entry_id = ENTRY_ID.search(line)
        if not entry_id:
            continue
        lines = [number for reference in LINE_REFERENCE.findall(line) for number in line_numbers(reference)]
        entries[entry_id.group(1)] = {"text": line.strip(), "lines": lines}
    return entries


# ---------------------------------------------------------------- what goes into a prompt
def words(text: str) -> set:
    return {word for word in WORD.findall(text.lower()) if word not in COMMON_WORDS}


def matching_entries(request_text: str, entries: dict, notes: dict) -> list:
    """Entry IDs that clearly match the request (shared words with the entry and its log lines), best first."""
    request_words = words(request_text)
    if not request_words:
        return []
    scored = []
    for entry_id, entry in entries.items():
        entry_words = words(entry["text"] + " " + " ".join(notes.get(number, "") for number in entry["lines"]))
        shared = len(request_words & entry_words)
        if shared >= MIN_MATCHING_WORDS:
            scored.append((shared, entry_id))
    return [entry_id for shared, entry_id in sorted(scored, key=lambda pair: -pair[0])]


def server_opened(request_text: str, entries: dict, notes: dict) -> list:
    """The entries the server opens before Net-san starts: the best matches, within the size limits."""
    opened = []
    characters = 0
    for entry_id in matching_entries(request_text, entries, notes)[:SERVER_OPEN_ENTRIES]:
        size = len(numbered(notes, entries[entry_id]["lines"]))
        if characters + size > SERVER_OPEN_CHARACTERS:
            continue
        opened.append(entry_id)
        characters += size
    return opened


def notes_for_prompt(request_text: str, can_open: bool) -> str:
    """The {{learning_notes}} slot in tree mode, or "" when there is no profile yet (then the caller
    falls back to the whole log). Entries opened here count as shown for open_note."""
    profile = read_profile()
    if not profile:
        return ""
    notes = log_lines()
    entries = parse_profile(profile)
    pending = numbered(notes, pending_numbers(notes))
    opened_ids = server_opened(request_text, entries, notes) if request_text else []
    budget = _budget.get()
    if budget is not None:
        budget["shown"].update(opened_ids)
    opened = "\n\n".join(f"{entry_id}:\n{numbered(notes, entries[entry_id]['lines'])}" for entry_id in opened_ids)
    open_rule = prompt_text("open_note_rules", limit=str(budget["limit"] if budget else LESSON_OPEN_LIMIT)) if can_open else ""
    return prompt_text(
        "learning_profile",
        profile=profile,
        pending=f"\n\nNewer notes, not in the profile yet:\n{pending}" if pending else "",
        opened=f"\n\nThe full notes behind the entries that match this request:\n{opened}" if opened else "",
        open_rule=open_rule,
    )


# ---------------------------------------------------------------- open_note and its budget
@contextlib.contextmanager
def note_budget(limit: int):
    """with note_budget(LESSON_OPEN_LIMIT): ... one request's allowance of open_note calls."""
    token = _budget.set({"limit": limit, "opened": set(), "shown": set(), "characters": 0})
    try:
        yield
    finally:
        _budget.reset(token)


def open_note(entry_id: str) -> str:
    """The tool: the log lines behind one profile entry, within this request's budget."""
    if not tree_mode():
        return "Error: Learning profile tree mode is not active."
    entry_id = str(entry_id or "").strip().upper()
    entries = parse_profile(read_profile())
    if entry_id not in entries:
        return f"There is no entry {entry_id or '(empty)'}. The entries and their IDs are in your notes above."
    budget = _budget.get()
    if budget is None:  # a call outside a lesson or chat: allow one, like a chat reply
        budget = {"limit": CHAT_OPEN_LIMIT, "opened": set(), "shown": set(), "characters": 0}
    if entry_id in budget["shown"] or entry_id in budget["opened"]:
        return "Already in your notes above."
    if len(budget["opened"]) >= budget["limit"]:
        return "No more notes this time: teach with what you have."
    lines = numbered(log_lines(), entries[entry_id]["lines"])
    remaining = OPEN_CHARACTER_LIMIT - budget["characters"]
    if remaining <= 0:
        return "No more notes this time: teach with what you have."
    if len(lines) > remaining:
        lines = lines[:remaining] + "\n[… the rest was cut]"
    budget["opened"].add(entry_id)
    budget["characters"] += len(lines)
    print(f"open_note({entry_id}) {len(lines)} chars")
    return lines or "(no notes behind this entry)"


# ---------------------------------------------------------------- the condensing pass
def condense_if_due() -> None:
    """Background task after a lesson or raised hand: rebuilds the profile when CONDENSE_EVERY new
    log lines have come in since the last attempt. Never raises."""
    if not tree_mode():
        return
    if not _condense_lock.acquire(blocking=False):
        return  # a pass is already running; the next lesson will check again
    try:
        notes = log_lines()
        state = read_state()
        last_attempt = int(state.get("last_attempt_through") or 0)
        newest = max(notes) if notes else 0
        if len(pending_numbers(notes)) < CONDENSE_EVERY or newest <= last_attempt:
            return
        state["last_attempt_through"] = newest
        _write_state(state)
        condense(notes)
    except Exception as error:
        print(f"Learning profile: condensing failed ({error})")
    finally:
        _condense_lock.release()


def condense(notes: dict) -> bool:
    """One pass over the whole log. Writes the new profile only if it passes check_profile."""
    from ai import agent  # agent imports prompts, which imports this module: look it up when used

    prompt = prompt_text("condense_profile", log=numbered(notes, sorted(notes)), target=str(PROFILE_TARGET),
                         today=datetime.date.today().isoformat())
    answer = agent.parse_json(llm.llm_call(messages=[{"role": "user", "content": prompt}], json_mode=True, thinking=False).content)
    profile = str(answer.get("profile") or "").strip()
    trivial = [int(number) for number in answer.get("trivial") or [] if str(number).isdigit()]
    problem = check_profile(profile, trivial, notes)
    if problem:
        print(f"Learning profile: new version rejected ({problem}); keeping the old one")
        return False
    if paths.PROFILE_FILE.exists():
        paths.PROFILE_BACKUP_FILE.write_text(paths.PROFILE_FILE.read_text(encoding="utf-8"), encoding="utf-8")
    paths.PROFILE_FILE.write_text(profile + "\n", encoding="utf-8")
    state = read_state()
    state["condensed_through"] = max(notes)
    _write_state(state)
    print(f"Learning profile rebuilt: {len(parse_profile(profile))} entries, {len(profile)} chars, from {len(notes)} notes")
    return True


def check_profile(profile: str, trivial: list, notes: dict):
    """What is wrong with a new profile, or None when it may replace the old one."""
    if not profile:
        return "empty"
    if len(profile) > PROFILE_HARD_LIMIT:
        return f"{len(profile)} characters, over {PROFILE_HARD_LIMIT}"
    entry_ids = ENTRY_ID.findall(profile)
    if not entry_ids:
        return "no entries with IDs"
    if len(entry_ids) != len(set(entry_ids)):
        return "the same ID twice"
    entries = parse_profile(profile)
    cited = {number for entry in entries.values() for number in entry["lines"]}
    if any(not entry["lines"] for entry in entries.values()):
        return "an entry without log lines"
    unknown = cited - set(notes)
    if unknown:
        return f"cites lines that don't exist: {sorted(unknown)[:5]}"
    uncovered = set(notes) - cited - set(trivial)
    if notes and len(uncovered) > MAX_UNCOVERED_SHARE * len(notes):
        return f"{len(uncovered)} of {len(notes)} notes neither used nor marked trivial"
    return None


def _write_state(state: dict) -> None:
    paths.PROFILE_STATE_FILE.write_text(json.dumps(state, indent=1), encoding="utf-8")
