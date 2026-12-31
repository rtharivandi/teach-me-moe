"""The Chat page, what Net-san remembers about the student, her hand-written lines and drawings, and
the model settings (Settings page)."""
from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from core import lines
from ai import activity
from ai import llm
from ai import usage_log
from ai.agent import run_chat
from ai.prompts import sprite_manifest
from ai.tools import remember_about_student, student_profile

router = APIRouter()


# ---------------------------------------------------------------- chat
class ChatMessage(BaseModel):
    role: str = Field(pattern="^(user|assistant)$")
    content: str = Field(max_length=2000)


class ChatMood(BaseModel):
    kind: str = Field(default="chill", max_length=24)
    streak: int = Field(default=0, ge=0, le=999)


class ChatRequest(BaseModel):
    messages: list[ChatMessage] = Field(min_length=1, max_length=60)
    mood: Optional[ChatMood] = None


@router.post("/api/chat")
def chat(request: ChatRequest):
    if request.messages[-1].role != "user":
        raise HTTPException(400, "last message must be from the user")
    try:
        mood_payload = request.mood.model_dump() if request.mood is not None else None
        return run_chat([message.model_dump() for message in request.messages], mood=mood_payload)
    except Exception as error:
        print(f"Chat failed: {type(error).__name__}: {error}")
        raise HTTPException(502, f"Chat failed: {error}")


# ---------------------------------------------------------------- what she remembers about the student
@router.get("/api/student")
def student_facts():
    """What the student told Net-san about themselves (shown, and deletable, in Settings)."""
    return student_profile()


class StudentFactRequest(BaseModel):
    value: str = Field(default="", max_length=200)


@router.post("/api/student/{fact}")
def set_student_fact(fact: str, request: StudentFactRequest):
    """Settings' "Your name" field writes the same fact Net-san saves when told in chat."""
    remember_about_student(fact, request.value)
    return student_profile()


@router.delete("/api/student/{fact}")
def forget_student_fact(fact: str):
    remember_about_student(fact, "")
    return student_profile()


# ---------------------------------------------------------------- her lines and drawings
@router.get("/api/lines")
def netsan_lines():
    """The owner's lines from NETSAN_LINES.md (re-read on every request, so edits show on reload)."""
    return lines.read_lines()


@router.get("/api/sprites")
def sprites():
    """Net-san's drawings: expressions, skits and props (sprites/net-san/manifest.json)."""
    return sprite_manifest()


VOICE_EXTENSIONS = {".mp3", ".opus", ".ogg", ".wav", ".m4a"}


@router.get("/api/voices")
def voices():
    """Auto-discovered short voice barks in voices/ grouped by name (e.g. happy_1.mp3 -> 'happy', ohayo.mp3 -> 'ohayo')."""
    import re
    from core import paths
    grouped: dict[str, list[str]] = {}
    if not paths.VOICES_DIR.is_dir():
        return grouped
    for audio_file in sorted(paths.VOICES_DIR.iterdir()):
        if not audio_file.is_file() or audio_file.suffix.lower() not in VOICE_EXTENSIONS:
            continue
        name = re.sub(r"_\d+$", "", audio_file.stem).lower()
        if name:
            grouped.setdefault(name, []).append(audio_file.name)
    return grouped


# ---------------------------------------------------------------- model settings
class ConfigRequest(BaseModel):
    provider: str = Field(min_length=1, max_length=20)  # the provider to save and use
    base_url: Optional[str] = Field(default=None, max_length=300)
    model: Optional[str] = Field(default=None, max_length=120)
    api_key: Optional[str] = Field(default=None, max_length=500)
    max_tokens: Optional[int] = None
    reasoning_effort: Optional[str] = Field(default=None, max_length=20)
    thinking: Optional[bool] = None
    web_search: Optional[bool] = None  # may Net-san look things up online
    search_key: Optional[str] = Field(default=None, max_length=200)  # Tavily key; "-" forgets it


@router.get("/api/config")
def get_config():
    return llm.public_config()


@router.post("/api/config")
def set_config(request: ConfigRequest):
    try:
        llm.save_config(**request.model_dump())
    except Exception as error:
        raise HTTPException(400, str(error))
    return llm.public_config()


@router.get("/api/config/models")
def provider_models(provider: str):
    """The models a provider offers (asked live with its saved key), or suggestions."""
    try:
        return llm.available_models(provider)
    except ValueError as error:
        raise HTTPException(400, str(error))


@router.post("/api/config/test")
def test_config():
    try:
        message = llm.llm_call([{"role": "user", "content": "Reply with just: ok"}], max_tokens=16, thinking=False)
        return {"ok": True, "reply": (message.content or "").strip()[:80], "model": llm.current()["model"]}
    except Exception as error:
        return {"ok": False, "error": str(error)[:300]}


@router.get("/api/usage")
def usage_summary(days: int = 7):
    """Token counts, prompt-cache hit rate, and rough cost estimate from teacher-memory/usage.jsonl."""
    return usage_log.summarize_usage(days=max(1, min(days, 90)))


@router.get("/api/activity")
def live_activity():
    """Returns Net-san's currently running tool or internet lookup (if any) for the head badge."""
    return {"active": activity.current_activity()}
