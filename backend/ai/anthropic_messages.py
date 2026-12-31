"""
Calling Claude through Anthropic's own SDK (the Messages API), for the "Anthropic" provider.

The rest of the app speaks the OpenAI chat format (system/user/assistant messages, tool_calls, "tool"
messages) because the other providers do. This module translates a request into the Messages API
and the reply back, so agent.py works the same with every provider:

- the first system message becomes `system`; tools become {name, description, input_schema};
  a picture in a user message (the figure check) becomes an image block;
  consecutive "tool" messages become ONE user message of tool_result blocks;
- the reply comes back as an object with .content (its text), .tool_calls and .provider_blocks:
  Claude's own content blocks, which agent.tool_call_entry keeps in the history and this module
  sends back unchanged on the next turn. That matters: Claude's thinking blocks must be passed back
  exactly as received, or later requests can be rejected (the "history-editing check").

Looking things up: the app's `web_search` / `read_web_page` tools (web_lookup.py) are swapped for
Anthropic's own web search and web fetch, which run on Anthropic's servers. A long search turn can
pause ("pause_turn"); it is sent back to continue. The pages Claude cites (or fetched) are noted as the
reply's sources.

Current Claude models always think (adaptive thinking, it counts towards max_tokens), so a request
never gets less room than MIN_MAX_TOKENS. Helper calls (thinking=False: figure check, review, notes,
picture pass, quick answers) ask for low effort so they stay fast and cheap. Requests with a system
prompt or tools enable prompt caching (an explicit breakpoint on the system prompt plus automatic
rolling caching on the conversation); one-shot calls without them skip caching to avoid write overhead.
Refusal fallbacks are on for the models that support them: if the model declines, the API retries on
a fallback model inside the same call.
"""
from __future__ import annotations

import json
import threading
from types import SimpleNamespace

import anthropic

from ai import activity
from ai import usage_log
from internet import web_lookup

MIN_MAX_TOKENS = 16000             # low-effort helpers still get room for thinking + reply
THINKING_MIN_MAX_TOKENS = 32000    # full lessons/chat with adaptive thinking need room for thinking + SVG JSON
MAX_MAX_TOKENS = 64000
EFFORT_LEVELS = ("low", "medium", "high", "xhigh", "max")
HELPER_EFFORT = "low"              # helper passes (thinking=False) avoid high/medium adaptive thinking cost
CACHE_CONTROL = {"type": "ephemeral"}
# Split lesson/chat system prompts before their volatile per-lesson or per-mode tail so the
# stable ~44k-char prefix (identity + rules + learning notes) stays cache-hot across requests.
SYSTEM_CACHE_SPLITS = (
    "\n\n## How This Student's Lessons Are Filed",
    "\n\n## Lessons they have studied recently",
)
FALLBACK_BETA = "server-side-fallback-2026-07-01"
MODELS_WITH_FALLBACKS = ("claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5")
FINISH_REASONS = {"end_turn": "stop", "stop_sequence": "stop", "tool_use": "tool_calls", "max_tokens": "length"}
MAX_PAUSED_TURNS = 4
WEB_SEARCH_USES = 5
WEB_FETCH_USES = 3
MAX_UNCITED_SOURCES = 3   # when Claude searched but cited nothing, the top results are the sources
SUGGESTED_MODELS = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2"]
TIMEOUT_SECONDS = 600

_client = None
_client_key = None
_client_lock = threading.Lock()


def make_client(api_key: str) -> anthropic.Anthropic:
    """One Anthropic client (reusing its HTTP/TLS connection pool), remade only when the key changes."""
    global _client, _client_key
    with _client_lock:
        if _client is None or api_key != _client_key:
            _client = anthropic.Anthropic(api_key=api_key, timeout=TIMEOUT_SECONDS, max_retries=2)
            _client_key = api_key
        return _client


# ---------------------------------------------------------------- the app's messages -> the Messages API
def _blocks_to_echo(blocks: list) -> list:
    """Claude's blocks as they go back. After a refusal fallback, only the text before the last
    `fallback` block is sent back (the API's rule); everything from the fallback block on is kept."""
    fallback_positions = [index for index, block in enumerate(blocks) if block.get("type") == "fallback"]
    if not fallback_positions:
        return blocks
    boundary = fallback_positions[-1]
    return [block for block in blocks[:boundary] if block.get("type") == "text"] + blocks[boundary:]


def _assistant_content(message: dict) -> list:
    if message.get("provider_blocks"):
        return _blocks_to_echo(message["provider_blocks"])
    content = [{"type": "text", "text": message["content"]}] if message.get("content") else []
    for call in message.get("tool_calls") or []:
        content.append({"type": "tool_use", "id": call["id"], "name": call["function"]["name"],
                        "input": json.loads(call["function"]["arguments"] or "{}")})
    return content


def _user_content(content):
    """A user message's content: text stays as it is; a picture in the OpenAI form
    ({"type": "image_url", "image_url": {"url": "data:image/png;base64,..."}}) becomes an image block."""
    if not isinstance(content, list):
        return content
    blocks = []
    for part in content:
        if part.get("type") == "image_url":
            media_type, data = part["image_url"]["url"][len("data:"):].split(";base64,", 1)
            blocks.append({"type": "image", "source": {"type": "base64", "media_type": media_type, "data": data}})
        else:
            blocks.append(part)
    return blocks


def convert_messages(messages: list) -> tuple:
    """(system text, Messages API messages) from OpenAI-format messages."""
    system_parts = []
    converted = []
    for message in messages:
        role = message["role"]
        if role == "system" and not converted:
            system_parts.append(message["content"])
        elif role == "tool":
            result = {"type": "tool_result", "tool_use_id": message["tool_call_id"], "content": message["content"]}
            previous = converted[-1] if converted else None
            if previous and previous["role"] == "user" and isinstance(previous["content"], list) \
                    and all(block.get("type") == "tool_result" for block in previous["content"]):
                previous["content"].append(result)  # all results of one turn in one message
            else:
                converted.append({"role": "user", "content": [result]})
        elif role == "assistant":
            converted.append({"role": "assistant", "content": _assistant_content(message)})
        else:  # user (or a later system message, which the app does not send)
            converted.append({"role": "user", "content": _user_content(message["content"])})
    return "\n\n".join(system_parts), converted


def _web_tool_versions(model: str) -> tuple:
    """The newest web tools (with dynamic filtering) for the models that support them; the basic ones otherwise."""
    if "haiku" in model:
        return "web_search_20250305", "web_fetch_20250910"
    return "web_search_20260209", "web_fetch_20260209"


def convert_tools(tools: list, model: str = "") -> list:
    search_version, fetch_version = _web_tool_versions(model)
    converted = []
    for tool in tools:
        name = tool["function"]["name"]
        if name == "web_search":
            converted.append({"type": search_version, "name": "web_search", "max_uses": WEB_SEARCH_USES})
        elif name == "read_web_page":
            converted.append({"type": fetch_version, "name": "web_fetch", "max_uses": WEB_FETCH_USES})
        else:
            converted.append({"name": name, "description": tool["function"].get("description", ""),
                              "input_schema": tool["function"]["parameters"]})
    return converted


# ---------------------------------------------------------------- the reply -> what agent.py expects
def note_sources(blocks: list) -> None:
    """The pages Claude cited or fetched become the reply's sources (web_lookup.note_source)."""
    found = []
    searched = []
    for block in blocks:
        for citation in block.get("citations") or []:
            found.append((citation.get("title"), citation.get("url")))
        content = block.get("content")
        if block.get("type") == "web_fetch_tool_result" and isinstance(content, dict):
            document = content.get("content") or {}
            found.append((document.get("title"), content.get("url")))
        if block.get("type") == "web_search_tool_result" and isinstance(content, list):
            searched.extend((result.get("title"), result.get("url")) for result in content if isinstance(result, dict))
    for title, url in found or searched[:MAX_UNCITED_SOURCES]:
        web_lookup.note_source(title, url)


def _reply(blocks: list, stop_reason: str, stop_details=None) -> tuple:
    if stop_reason == "refusal":
        category = getattr(stop_details, "category", None) if stop_details else None
        raise RuntimeError(f"Claude declined this request{f' ({category})' if category else ''}.")
    note_sources(blocks)
    text = "".join(block["text"] for block in blocks if block.get("type") == "text")
    tool_calls = [SimpleNamespace(id=block["id"], type="function",
                                  function=SimpleNamespace(name=block["name"], arguments=json.dumps(block["input"])))
                  for block in blocks if block.get("type") == "tool_use"]
    message = SimpleNamespace(content=text, tool_calls=tool_calls or None, provider_blocks=blocks)
    return message, FINISH_REASONS.get(stop_reason, "stop")


def _system_blocks(system: str) -> list:
    """Splits a lesson/chat system prompt before its volatile tail so the cached prefix survives
    mode changes (lecture -> raised hand) and per-lesson updates (library, recent openings)."""
    for marker in SYSTEM_CACHE_SPLITS:
        if marker in system:
            stable, tail = system.split(marker, 1)
            return [
                {"type": "text", "text": stable, "cache_control": CACHE_CONTROL},
                {"type": "text", "text": marker.lstrip("\n") + tail},
            ]
    return [{"type": "text", "text": system, "cache_control": CACHE_CONTROL}]


def build_request(settings: dict, messages: list, tools: list | None, max_tokens: int | None,
                  thinking: bool | None = None) -> dict:
    """The Messages API request payload: prompt caching for repeated prefixes, low effort for helpers."""
    system, converted = convert_messages(messages)
    token_floor = MIN_MAX_TOKENS if thinking is False else THINKING_MIN_MAX_TOKENS
    request = {"model": settings["model"], "messages": converted,
               "max_tokens": min(MAX_MAX_TOKENS, max(token_floor, max_tokens or settings["max_tokens"]))}
    if system:
        # System breakpoint caches tools + stable system prefix across consecutive lessons/raised hands;
        # top-level cache_control rolls a breakpoint forward across tool rounds and chat turns.
        request["system"] = _system_blocks(system)
        request["cache_control"] = CACHE_CONTROL
    elif tools or len(converted) > 1:
        # Multi-round tool loops (review, grading, notes) reuse their prefix; unique one-shots skip caching
        # so they never pay the cache-write surcharge without a follow-up read.
        request["cache_control"] = CACHE_CONTROL
    if tools:
        request["tools"] = convert_tools(tools, settings["model"])
    if thinking is False:
        request["output_config"] = {"effort": HELPER_EFFORT}
    elif settings.get("reasoning_effort") in EFFORT_LEVELS:
        request["output_config"] = {"effort": settings["reasoning_effort"]}
    return request


def call(settings: dict, messages: list, tools: list | None, max_tokens: int | None,
         thinking: bool | None = None) -> tuple:
    """(message, finish_reason) for one request, like llm.llm_call_with_finish_reason."""
    request = build_request(settings, messages, tools, max_tokens, thinking=thinking)
    converted = request["messages"]
    client = make_client(settings["api_key"])
    blocks = []
    for _ in range(MAX_PAUSED_TURNS + 1):
        response = _stream(client, request, settings["model"])
        usage_log.record_anthropic(settings["model"], getattr(response, "usage", None))
        blocks += [block.model_dump(mode="json", exclude_none=True) for block in response.content]
        if response.stop_reason != "pause_turn":
            break
        # a long web search paused: send the turn so far back and Claude carries on with it
        request["messages"] = converted + [{"role": "assistant", "content": blocks}]
    return _reply(blocks, response.stop_reason, getattr(response, "stop_details", None))


def _consume_stream(stream):
    """Drains an Anthropic stream while reporting server-side web_search / web_fetch tool activity."""
    active_token = None
    try:
        for event in stream:
            event_type = getattr(event, "type", "")
            if event_type == "content_block_start":
                block = getattr(event, "content_block", None)
                if getattr(block, "type", "") == "server_tool_use":
                    tool_name = str(getattr(block, "name", "") or "web_search")
                    kind, label = activity.TOOL_ACTIVITIES.get(tool_name, ("web", "Looking it up…"))
                    activity.end_activity(active_token)
                    active_token = activity.start_activity(kind, label, tool=tool_name)
            elif event_type == "content_block_stop" and active_token is not None:
                activity.end_activity(active_token)
                active_token = None
        return stream.get_final_message()
    finally:
        activity.end_activity(active_token)


def _stream(client, request: dict, model: str):
    """One streamed request (streamed, so long lessons never run into the HTTP timeout)."""
    if model in MODELS_WITH_FALLBACKS:
        with client.beta.messages.stream(**request, betas=[FALLBACK_BETA], fallbacks="default") as stream:
            return _consume_stream(stream)
    with client.messages.stream(**request) as stream:
        return _consume_stream(stream)


def list_models(api_key: str) -> list:
    """[{"id", "name"}] of the Claude models this key can use."""
    client = anthropic.Anthropic(api_key=api_key, timeout=20, max_retries=0)
    return [{"id": model.id, "name": model.display_name} for model in client.models.list(limit=100)]
