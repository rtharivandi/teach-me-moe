"""
Net-san's tools: what the model may call while it works (calculate, list/read the student's notes,
remember things, look things up on the web). all_tools() is the full list for lessons and chat (TOOLS
plus the web tools when looking things up is on); CALCULATOR_ONLY for one-off tasks.
Each tool is a plain function in TOOL_HANDLERS, described to the model in TOOLS.
"""
from __future__ import annotations
import contextlib
import contextvars
import datetime
import json
import re
import threading
from pathlib import Path
from typing import Optional

from materials import library
from ai import activity
from ai.calculator import TOOL_DESCRIPTION as CALCULATOR_DESCRIPTION, calculate
from ai import student_memory
from core import paths
from internet import web_images
from internet import web_lookup

MAX_STUDENT_FACTS = 40
MAX_MATERIAL_CHARACTERS = 20000
MAX_LEARNING_NOTE_CHARACTERS = 180
MAX_STUDENT_FACT_CHARACTERS = 200
MAX_GIVEN_NAME_CHARACTERS = 60
MAX_MEMORY_WRITES_PER_REQUEST = 1
UNSAFE_WHITESPACE = re.compile(r"[\s\x00-\x1f\x7f\x85\u2028\u2029]+")

_memory_lock = threading.Lock()
_write_budget = contextvars.ContextVar("memory_write_budget", default=None)


@contextlib.contextmanager
def memory_write_budget(limit: int = MAX_MEMORY_WRITES_PER_REQUEST):
    """Caps how many notes a single agent or chat request can append to MEMORY.md."""
    token = _write_budget.set({"limit": limit, "used": 0})
    try:
        yield
    finally:
        _write_budget.reset(token)


def _clean_memory_text(raw_text: str, max_length: int) -> str:
    """Normalizes untrusted model text to a single safe line without markdown headings or prompt fences."""
    collapsed = UNSAFE_WHITESPACE.sub(" ", str(raw_text or "")).strip()
    without_fences = collapsed.replace("<<<", "").replace(">>>", "")
    without_heading = without_fences.lstrip("#").strip()
    return without_heading[:max_length].strip()


def _write_json_atomically(target_path: Path, payload: dict) -> None:
    target_path.parent.mkdir(parents=True, exist_ok=True)
    temporary_path = target_path.with_suffix(target_path.suffix + ".tmp")
    temporary_path.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")
    temporary_path.replace(target_path)


def list_materials() -> str:
    """The student's library (subjects, chapters, which chapters have TL;DR notes) plus any other files."""
    paths.MATERIALS_DIR.mkdir(parents=True, exist_ok=True)
    return library.describe_for_agent()


def _extract_pdf_text(path: Path) -> str:
    from pypdf import PdfReader
    return "\n".join((page.extract_text() or "") for page in PdfReader(str(path)).pages)


def read_material(path: str) -> str:
    materials_root = paths.MATERIALS_DIR.resolve()
    target = (materials_root / path).resolve()
    if not target.is_relative_to(materials_root):
        return "Error: Access denied outside materials/."
    if not target.is_file():
        return f"Error: {path} does not exist."
    if target.suffix.lower() == ".pdf":
        text = _extract_pdf_text(target)
    else:
        text = target.read_text(encoding="utf-8", errors="replace")
    return text[:MAX_MATERIAL_CHARACTERS]


def update_student(note: str) -> str:
    cleaned_note = _clean_memory_text(note, MAX_LEARNING_NOTE_CHARACTERS)
    if not cleaned_note:
        return "Nothing to save."
    budget = _write_budget.get()
    if budget is not None:
        if budget["used"] >= budget["limit"]:
            return "Enough learning notes saved for this turn already."
        budget["used"] += 1
    with _memory_lock:
        paths.MEMORY_FILE.parent.mkdir(parents=True, exist_ok=True)
        with paths.MEMORY_FILE.open("a", encoding="utf-8") as memory:
            # dated, so the condensing pass (student_memory) can tell old notes from recent ones
            memory.write(f"- [{datetime.date.today().isoformat()}] {cleaned_note}\n")
    return "Saved."


def student_profile() -> dict:
    """fact -> {"value": ..., "saved": "YYYY-MM-DD"} for what the student said about themselves."""
    if not paths.STUDENT_FILE.exists():
        return {}
    try:
        return json.loads(paths.STUDENT_FILE.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}


def _fact_key(fact: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", str(fact).strip().lower()).strip("_")[:40]


def remember_about_student(fact: str, value: str = "") -> str:
    """One fact per key: saving the same key again replaces it; an empty value forgets it."""
    key = _fact_key(fact)
    if not key:
        return "Give the fact a short name, like name or age."
    cleaned_value = _clean_memory_text(value, MAX_STUDENT_FACT_CHARACTERS)
    with _memory_lock:
        profile = student_profile()
        if cleaned_value and key not in profile and len(profile) >= MAX_STUDENT_FACTS:
            return "Too many facts saved already; replace an existing one instead."
        if cleaned_value:
            profile[key] = {"value": cleaned_value, "saved": datetime.date.today().isoformat()}
        else:
            profile.pop(key, None)
        _write_json_atomically(paths.STUDENT_FILE, profile)
    return "Remembered." if cleaned_value else "Forgotten."


def names_given() -> list:
    """The made-up 'full names' Net-san has already told this student, oldest first."""
    if not paths.NETSAN_FILE.exists():
        return []
    try:
        return json.loads(paths.NETSAN_FILE.read_text(encoding="utf-8")).get("names_given", [])
    except (OSError, json.JSONDecodeError):
        return []


def remember_name_i_gave(name: str) -> str:
    cleaned_name = _clean_memory_text(name, MAX_GIVEN_NAME_CHARACTERS)
    with _memory_lock:
        try:
            state = json.loads(paths.NETSAN_FILE.read_text(encoding="utf-8")) if paths.NETSAN_FILE.exists() else {}
        except (OSError, json.JSONDecodeError):
            state = {}
        names = state.setdefault("names_given", [])
        if cleaned_name and cleaned_name not in names:
            names.append(cleaned_name)
        _write_json_atomically(paths.NETSAN_FILE, state)
    return "Remembered."


def calculate_tool(lines) -> str:
    return "\n".join(calculate(lines))


# Notes (TL;DR files) are written by the server after every lesson, not by the model,
# so there is deliberately no tool that lets the model write files.
TOOL_HANDLERS = {
    "calculate": calculate_tool,
    "list_materials": list_materials,
    "read_material": read_material,
    "update_student": update_student,
    "remember_name_i_gave": remember_name_i_gave,
    "remember_about_student": remember_about_student,
    "web_search": web_lookup.web_search,
    "read_web_page": web_lookup.read_web_page,
    "find_image": web_images.find_image,
    "open_note": student_memory.open_note,
}


def _tool(name, description, properties, required):
    return {"type": "function", "function": {
        "name": name, "description": description,
        "parameters": {"type": "object", "properties": properties, "required": required}}}


CALCULATOR_TOOL = _tool("calculate", CALCULATOR_DESCRIPTION,
                        {"lines": {"type": "array", "items": {"type": "string"}}}, ["lines"])

TOOLS = [
    CALCULATOR_TOOL,
    _tool("list_materials",
          "Shows the student's library: subjects, their chapters, and the path of each chapter's TL;DR review notes.",
          {}, []),
    _tool("read_material",
          "Reads a file from the materials folder by its relative path (e.g. a chapter's TL;DR notes, or a PDF).",
          {"path": {"type": "string"}}, ["path"]),
    _tool("remember_about_student",
          "Save one fact the student tells you about THEMSELVES, the moment they say it: name, age, pronouns, what and where they study, year, exam dates, job, hobbies, likes, how they like to be taught. Only facts that will still be true next week, not today's plans or moods. "
          "One short key per fact (name, age, studies, exam_microeconomics...). Saving a key again replaces the old value; an empty value forgets it. "
          "Keep facts current: the moment a saved fact changes or is over (they took the exam, finished the course, moved, changed job), save the SAME key again with what is true now "
          "(e.g. exam_microeconomics = 'took it on 2026-12-07, felt good'), or forget it. Write dates as dates (2026-12-07), never 'tomorrow', 'tonight' or 'next week'.",
          {"fact": {"type": "string"}, "value": {"type": "string"}}, ["fact", "value"]),
    _tool("update_student",
          "Saves ONE short, telegraphic note (<=150 chars, 1 line) about a DURABLE learning pattern, preference, "
          "goal, or recurring misconception the student actually showed in THIS conversation. "
          "Skip routine lessons and one-off questions — only call this when something will still matter next week. "
          "Never write lesson recaps, explanations, formulas, or story/cast names. Personal facts go to remember_about_student.",
          {"note": {"type": "string"}}, ["note"]),
    _tool("remember_name_i_gave",
          "Call this whenever you tell the student a made-up 'full name' for yourself, so next time you give a different one and can tease them about the old one.",
          {"name": {"type": "string"}}, ["name"]),
]


# Looking things up (web_lookup.py). With Claude these two are replaced by Anthropic's own web search
# and web fetch (anthropic_messages.convert_tools), so keep the names.
WEB_TOOLS = [
    _tool("web_search",
          "Searches the web and returns the top results (title, address, a short extract). Use it to check what you are not completely sure of before you teach it: "
          "dates, names, figures and constants, exact definitions and the wording of laws, anything recent. Short queries in English work best. "
          "NEVER put the student's name or anything else personal in a query.",
          {"query": {"type": "string"}}, ["query"]),
    _tool("read_web_page",
          "Reads the text of a web page, usually one from web_search, when its extract is not enough.",
          {"url": {"type": "string"}}, ["url"]),
    _tool("find_image",
          "Finds real pictures (portraits, paintings, photos, maps, documents) on Wikipedia and Wikimedia Commons, all free to use. "
          "Search specifically: a person's name, an event, a painting's title, a place. Returns numbered candidates with a file name and a "
          "description; show one by its file name exactly as written (see the output format). NEVER put anything personal in a query.",
          {"query": {"type": "string"}}, ["query"]),
]


# Reading the notes behind one entry of the learning profile (student_memory.py, MEMORY_MODE=tree only).
OPEN_NOTE_TOOL = _tool("open_note",
                       "Opens ONE entry of your learning profile by its ID (like P3) and returns the notes it sums up. "
                       "Strictly limited: follow the rules under your notes about this student's learning.",
                       {"entry_id": {"type": "string"}}, ["entry_id"])


def all_tools() -> list:
    """Net-san's tools for lessons, raised hands and chat."""
    tools = TOOLS + WEB_TOOLS if web_lookup.enabled() else list(TOOLS)
    if student_memory.tree_mode():
        tools.append(OPEN_NOTE_TOOL)
    return tools


# For calls that must not read files or write memory (grading, notes, lessons from slides).
CALCULATOR_ONLY = [CALCULATOR_TOOL]


def execute_tool(name: str, raw_arguments: str, allowed_names: Optional[set[str]] = None) -> str:
    if allowed_names is not None and name not in allowed_names:
        return f"Error: Tool {name} is not available for this request."
    handler = TOOL_HANDLERS.get(name)
    if not handler:
        return f"Error: Unknown tool {name}"
    try:
        arguments = json.loads(raw_arguments or "{}")
        with activity.track_tool(name):
            return str(handler(**arguments))
    except Exception as error:
        return f"Tool execution error: {error}"
