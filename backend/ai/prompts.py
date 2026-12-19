"""
Building Net-san's system prompts: build_system_prompt(mode) for lessons and raised hands,
build_chat_prompt() for the chat. The prose is in prompt_texts/*.md; this module only gathers what
goes into their {{slots}}: her identity, what she knows about the student, the library, her
expressions (sprites.json), her engines and the stock characters.
"""
from __future__ import annotations
import datetime
import json
import re

from visuals import engines
from materials import library
from core import lines as netsan_lines
from core.prompt_text import prompt_text
from core import paths
from internet import web_lookup
from ai.tools import names_given, student_profile
from ai import student_memory


def sprite_manifest() -> dict:
    """Which drawing is which: expressions (with when-to-use notes), skits, props."""
    try:
        return json.loads(paths.SPRITE_MANIFEST_FILE.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {"expressions": {"relaxed": {"frames": [], "when": "anything"}}}


def get_available_expressions() -> list[str]:
    """The expressions Net-san may choose herself (the app shows the others at fixed moments)."""
    expressions = sprite_manifest()["expressions"]
    return [name for name, expression in expressions.items() if expression.get("model", True)] or ["relaxed"]


def expression_guide() -> str:
    """One line per expression she may choose: when it fits."""
    expressions = sprite_manifest()["expressions"]
    return "\n".join(f"  - {name}: {expressions[name].get('when', '')}" for name in get_available_expressions())

def get_identity() -> str:
    """Loads persistent memory about Net-san's personality and identity"""
    if not paths.IDENTITY_FILE.exists():
        return "No prior identity exists yet. Reply to the user as defined."
    text = paths.IDENTITY_FILE.read_text(encoding= "utf-8").strip()
    return text or "No prior identity exists yet. Reply to the user as defined"

def _strip_prompt_fences(text: str) -> str:
    return text.replace("<<<", "").replace(">>>", "")


def get_memory() -> str:
    """Loads persistent memory about the student and persona."""
    if not paths.MEMORY_FILE.exists():
        return "No prior profile yet. Gauge their level from their question."
    text = _strip_prompt_fences(paths.MEMORY_FILE.read_text(encoding="utf-8")).strip()
    return text or "No prior profile yet. Gauge their level from their question."


def learning_notes(request_text: str = "", can_open: bool = True) -> str:
    """The {{learning_notes}} slot: the learning profile in MEMORY_MODE=tree (with the notes behind the
    entries that match `request_text`), otherwise, or before the first profile exists, the whole log."""
    if student_memory.tree_mode():
        notes = student_memory.notes_for_prompt(request_text, can_open)
        if notes:
            return _strip_prompt_fences(notes)
    return get_memory()


def voice_rules() -> str:
    """How she must sound in every prompt where she talks (prompt_texts/voice_rules.md)."""
    return prompt_text("voice_rules")


def recent_openers(count: int = 6) -> list:
    """How the last lessons opened, so the next one can open differently."""
    openers = []
    for path in sorted(paths.SESSIONS_DIR.glob("*.json"), reverse=True)[:count * 2]:
        try:
            pages = json.loads(path.read_text(encoding="utf-8"))["lecture"]["pages"]
            openers.append(pages[0]["steps"][0]["dialogue"][:90])
        except (OSError, KeyError, IndexError, ValueError):
            continue
        if len(openers) >= count:
            break
    return openers


# words that meant a day relative to when a fact was saved ("exam tomorrow"), longest first
RELATIVE_DAYS = (("the day after tomorrow", 2), ("tomorrow", 1), ("tonight", 0), ("this evening", 0), ("today", 0), ("yesterday", -1))


def meant_day(value: str, saved: str) -> str:
    """For a fact saved with "tomorrow"/"today"/...: which date that was, and whether it is past now."""
    try:
        saved_day = datetime.date.fromisoformat(saved)
    except (TypeError, ValueError):
        return ""
    for words, offset in RELATIVE_DAYS:
        if re.search(rf"\b{words}\b", value, re.IGNORECASE):
            day = saved_day + datetime.timedelta(days=offset)
            today = datetime.date.today()
            when = "now past" if day < today else "that is today" if day == today else "still ahead"
            return f'; "{words}" = {day.isoformat()}, {when}'
    return ""


def profile_context() -> str:
    """What the student told Net-san about themselves (tools.remember_about_student), each fact with
    its key (to update it) and, for "tomorrow"-style facts, the date that meant."""
    profile = student_profile()
    if not profile:
        return "Nothing yet: you don't know their name or anything personal about them."
    lines = []
    for fact, entry in profile.items():
        value = _strip_prompt_fences(str(entry.get("value", "")))
        saved = _strip_prompt_fences(str(entry.get("saved", "?")))
        lines.append(f"- [{fact}] {value} (told you on {saved}{meant_day(value, saved)})")
    return ("\n".join(lines)
            + f"\nToday is {datetime.date.today().isoformat()}. Use these naturally. Their name only rarely (see the voice rules): most of your lines use no name at all."
            + "\nA fact about something now past (an exam, a deadline, a trip) is out of date: when it comes up, ask how it went, then update it with"
            + " `remember_about_student` under the same [key] (what is true now, with the date), or forget it with an empty value.")


def names_context() -> str:
    names = names_given()
    if not names:
        return "You have not told this student any made-up full name yet."
    return ("Made-up full names you already told this student (oldest first): " + ", ".join(names)
            + ". If they ask again, give a NEW one (you may tease them about the old ones) and call `remember_name_i_gave`.")


STOCK_PERSONALITY = {
    "aiko": "confident, teasing class-rep type with yellow hair and a calm, knowing smile; great as the clever sender/explainer or the cheeky one",
    "bunta": "enthusiastic, easily excited and a bit clumsy beginner with spiky pink hair and a fired-up, gritted-teeth grin; great as the eager learner/receiver who makes honest mistakes",
    "chiaki": "bookish, careful and curious, with a blue ponytail and round swirly glasses; asks sharp questions; great as the careful receiver, referee, or the one who spots the problem",
}


STOCK_SVG_SIZE = 110


def get_stock_characters() -> str:
    """Describes each stock character sprite (URL, pixel size, personality) for the prompt."""
    rows = []
    for path in sorted(paths.STOCK_CHARACTERS_DIR.glob("*.png")) if paths.STOCK_CHARACTERS_DIR.exists() else []:
        try:
            with path.open("rb") as image:
                header = image.read(24)  # a PNG's width and height are bytes 16-24
            width, height = int.from_bytes(header[16:20], "big"), int.from_bytes(header[20:24], "big")
        except Exception:
            continue
        name = path.stem
        # suggested size in the 480x270 SVG: 110 wide (or 110 tall if the sprite is taller than wide)
        if width >= height:
            svg_width, svg_height = STOCK_SVG_SIZE, round(STOCK_SVG_SIZE * height / width)
        else:
            svg_width, svg_height = round(STOCK_SVG_SIZE * width / height), STOCK_SVG_SIZE
        rows.append(f"- **{name.title()}** — {STOCK_PERSONALITY.get(name, 'a stock character')}. "
                    f"URL `/sprites/stock_characters/{path.name}`, suggested size width='{svg_width}' height='{svg_height}'.")
    return "\n".join(rows) or "(no stock characters found: draw simple SVG characters)"


LESSON_MODES = ("lecture", "review", "test", "slides")   # "interrupt" (a raised hand) is the other mode
STUDY_MODES = ("review", "test", "slides")               # each has extra rules in prompt_texts/mode_<mode>.md


def web_lookup_rules() -> str:
    """When and how to look things up (prompt_texts/web_lookup.md), only while it is turned on."""
    if not web_lookup.enabled():
        return ""
    # starts with a line break: the slot sits at the end of a line, so an empty slot adds no blank line
    return "\n" + prompt_text("web_lookup", today=datetime.date.today().isoformat())


def build_system_prompt(mode: str = "lecture", can_look_up: bool = True, request_text: str = "",
                        can_open_notes: bool = True) -> str:
    """The system prompt of a lesson (prompt_texts/lesson.md) or of a raised-hand answer.
    can_look_up: the web tools are offered (lessons from slides get only the calculator).
    request_text: what was asked, to pick the learning notes that matter (MEMORY_MODE=tree)."""
    expressions = json.dumps(get_available_expressions())
    if mode in LESSON_MODES:
        mode_rules = prompt_text(f"mode_{mode}") if mode in STUDY_MODES else ""
        output_format = mode_rules + prompt_text("lesson_output", expressions=expressions)
    else:
        output_format = prompt_text("interrupt_output", expressions=expressions)
    return prompt_text(
        "lesson",
        identity=get_identity(),
        expressions=expressions,
        stock_characters=get_stock_characters(),
        engines=engines.describe_for_prompt(),
        expression_guide=expression_guide(),
        voice_rules=voice_rules(),
        recent_openings=json.dumps(recent_openers(), ensure_ascii=False),
        made_up_names=names_context(),
        web_lookup=web_lookup_rules() if can_look_up else "",
        about_student=profile_context(),
        learning_notes=learning_notes(request_text, can_open_notes),
        library=json.dumps(library.taxonomy(), ensure_ascii=False),
        output_format=output_format,
    ).strip()


def recent_lesson_titles(count: int = 8) -> list:
    """"Subject > Chapter > Concept: title" of the last lessons, for the chat."""
    titles = []
    for path in sorted(paths.SESSIONS_DIR.glob("*.json"), reverse=True)[:count]:
        try:
            lecture = json.loads(path.read_text(encoding="utf-8")).get("lecture", {})
            titles.append(f"{lecture.get('subject', '?')} > {library.lecture_chapter(lecture) or '?'} > "
                          f"{library.lecture_concept(lecture) or '?'}: {lecture.get('title', '')}")
        except Exception:
            continue
    return titles


NAME_REST_REPLIES = 4   # after she says the student's name in chat, this many replies go without it


def name_rest_note(history: list) -> str:
    """A reminder for this reply when she said the student's name in one of her last few chat replies.
    Without it the conversation itself teaches the model to say the name in every reply."""
    name = str((student_profile().get("name") or {}).get("value") or "").strip()
    if not name:
        return ""
    recent_replies = [message["content"] for message in history if message.get("role") == "assistant"][-NAME_REST_REPLIES:]
    said_name = any(re.search(rf"(?<!\w){re.escape(name)}(?!\w)", str(reply), re.IGNORECASE) for reply in recent_replies)
    return f"\n(You said their name in one of your last replies: do NOT say \"{name}\" in this one.)" if said_name else ""


MOOD_HINTS = {
    "miffed": "You are still a little miffed from earlier. Keep your tone noticeably cooler, briefer, and guarded until they're genuinely respectful.",
    "proud": "You are quietly proud of their recent study streak. Let a touch of warm, slightly smug teacher pride show naturally without empty flattery.",
    "focused": "You are in sharp coaching mode right now — stay brisk, clear, and encouraging.",
    "sleepy": "It's late (or break time) and you're getting a little drowsy — keep replies cozy and brief, maybe with a soft reminder not to stay up too late.",
    "reading": "You were just quietly reading Neuromancer while they focused — react naturally as if looking up briefly from your book.",
}


def mood_hint_note(mood: dict | None) -> str:
    """One-line cue for Net-san's current frontend mood when non-neutral (empty for chill/neutral)."""
    if not isinstance(mood, dict):
        return ""
    kind = str(mood.get("kind") or "").strip().lower()
    hint = MOOD_HINTS.get(kind)
    if not hint:
        return ""
    streak = mood.get("streak")
    streak_note = f" (streak: {int(streak)})" if kind == "proud" and isinstance(streak, int) and streak >= 2 else ""
    return f"\n(Current mood — {kind}{streak_note}: {hint})"


def chat_library_summary() -> str:
    """Compact subject-only summary for chat (full chapters/concepts stay pull-based via list_materials)."""
    taxonomy = library.taxonomy()
    if isinstance(taxonomy, dict):
        subjects = [str(name) for name in taxonomy.keys() if name]
    else:
        subjects = [str(item.get("name") or "") for item in taxonomy if isinstance(item, dict) and item.get("name")]
    if not subjects:
        return "None yet."
    return "Subjects: " + ", ".join(subjects) + " (call `list_materials` if they ask about specific chapters or notes)."


def build_chat_prompt(history: list | None = None, mood: dict | None = None) -> str:
    """The system prompt of the Chat page (prompt_texts/chat.md). `history`: the conversation so far."""
    profile = student_profile()
    knows_name = "name" in profile or "prefers_no_name" in profile
    exam_eve_lines = netsan_lines.read_lines().get("exam_eve") or []
    recent = recent_lesson_titles(count=4)
    last_user = next(
        (str(entry.get("content") or "") for entry in reversed(history or []) if entry.get("role") == "user"),
        "",
    )
    return prompt_text(
        "chat",
        identity=get_identity(),
        voice_rules=voice_rules(),
        library=chat_library_summary(),
        exam_eve_rule=prompt_text("chat_exam_eve", lines=json.dumps(exam_eve_lines, ensure_ascii=False)) if exam_eve_lines else "",
        ask_name_rule="" if knows_name else prompt_text("chat_ask_name"),
        web_lookup=web_lookup_rules(),
        made_up_names=names_context(),
        about_student=profile_context(),
        name_rest=name_rest_note(history or []),
        mood_hint=mood_hint_note(mood),
        learning_notes=learning_notes(request_text=last_user, can_open=True),
        recent_lessons=json.dumps(recent, ensure_ascii=False) if recent else "None yet.",
        expressions=json.dumps(get_available_expressions()),
        expression_guide=expression_guide(),
    )
