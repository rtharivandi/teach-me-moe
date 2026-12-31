"""
Calling Gemini through Google's native REST API (v1beta generateContent), for the "Gemini" provider.

The rest of the app speaks the OpenAI chat format (system/user/assistant messages, tool_calls, "tool"
messages) because OpenAI, OpenRouter, DeepSeek and Custom do. This module translates requests into
Gemini's REST format and replies back, so agent.py and figure_check.py work unchanged:

- Leading system messages become `systemInstruction`; OpenAI tools become `functionDeclarations`
  (omitting empty object schemas, which Gemini rejects); inline data-URI images become `inlineData`;
  consecutive "tool" messages become one `user` turn of `functionResponse` parts matched back to each
  tool call's function name.
- Replies come back as an object with `.content` (visible text only, excluding `thought: true` parts),
  `.tool_calls`, and `.provider_blocks`: Gemini's raw `parts` list. `agent.tool_call_entry` stores
  `provider_blocks` in history and this module echoes it back unchanged on the next turn so Gemini 3
  and Gemini 4 `thoughtSignature` tokens stay intact across tool calls.
- Thinking controls match each Gemini family: Gemini 3/4 use `thinkingLevel` (`low` for helper passes,
  or the configured reasoning effort); Gemini 2.5 uses `thinkingBudget` (`0` when thinking is off on
  Flash/Flash-Lite, `128` minimum on 2.5 Pro, `-1` dynamic otherwise); older/Gemma models omit it.
- The API key is sent only in the `x-goog-api-key` HTTP header, never in the URL.
"""
from __future__ import annotations

import json
import re
import threading
import time
from types import SimpleNamespace
from urllib.parse import quote

import httpx

from ai import usage_log

API_BASE_URL = "https://generativelanguage.googleapis.com/v1beta"
TIMEOUT_SECONDS = 600.0
CONNECT_TIMEOUT_SECONDS = 30.0
LIST_TIMEOUT_SECONDS = 20.0
MAX_RETRIES = 2
RETRYABLE_STATUSES = (429, 500, 502, 503, 504)

MIN_HELPER_THINKING_TOKENS = 4096   # prevents always-thinking models from starving tiny helper replies (e.g. "ok")
THINKING_MIN_MAX_TOKENS = 32768     # full lessons and chat with thinking share maxOutputTokens with reasoning
MAX_MAX_TOKENS = 65536

THINKING_LEVELS = ("minimal", "low", "medium", "high", "xhigh")
HELPER_THINKING_LEVEL = "low"       # supported across Gemini 3 and Gemini 4 models, including Pro/flagship tiers
BUDGET_BY_EFFORT = {"minimal": 0, "low": 2048, "medium": 8192, "high": 24576, "xhigh": 24576}
GEMINI_25_PRO_MIN_BUDGET = 128

FINISH_REASONS = {"STOP": "stop", "MAX_TOKENS": "length"}
BLOCKED_FINISH_REASONS = ("SAFETY", "RECITATION", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "IMAGE_SAFETY")
SUGGESTED_MODELS = [
    "gemini-4-hydrogen",
    "gemini-4-carbon",
    "gemini-3.8-flash",
    "gemini-3.5-flash-lite",
    "gemini-2.5-flash",
]
NOT_CHAT_MODELS = re.compile(
    r"embed|imagen|veo|tts|audio|live|robotics|computer-use|aqa|vision-001|bisheng|nano-banana|-image\b|image-generation|image-preview",
    re.IGNORECASE,
)
SUPPORTED_SCHEMA_KEYS = ("type", "description", "format", "enum", "nullable", "minimum", "maximum", "minItems", "maxItems")
MAX_MODEL_LIST_PAGES = 5

_client = None
_client_key = None
_client_lock = threading.Lock()


class GeminiAPIError(RuntimeError):
    """Error raised when the Gemini REST API returns a non-2xx response (carries status_code for figure_check)."""

    def __init__(self, message: str, status_code: int | None = None):
        super().__init__(message)
        self.status_code = status_code


def make_client(api_key: str) -> httpx.Client:
    """One httpx client (reusing its HTTP/TLS connection pool), remade only when the key changes."""
    global _client, _client_key
    with _client_lock:
        if _client is None or api_key != _client_key:
            old_client = _client
            _client = httpx.Client(
                headers={"x-goog-api-key": api_key, "Content-Type": "application/json"},
                timeout=httpx.Timeout(TIMEOUT_SECONDS, connect=CONNECT_TIMEOUT_SECONDS),
            )
            _client_key = api_key
            if old_client is not None:
                try:
                    old_client.close()
                except Exception:
                    pass
        return _client


def normalize_model_id(model: str) -> str:
    """Strips an optional leading 'models/' resource prefix so URLs always target models/{id}."""
    cleaned = str(model or "").strip()
    if cleaned.startswith("models/"):
        return cleaned[len("models/"):]
    return cleaned


# ---------------------------------------------------------------- the app's messages -> Gemini REST
def _user_parts(content) -> list:
    """Translates OpenAI user content (text string or multimodal list with base64 image_url) into Gemini parts."""
    if not isinstance(content, list):
        return [{"text": str(content or "")}]
    parts = []
    for item in content:
        item_type = item.get("type")
        if item_type == "text":
            parts.append({"text": str(item.get("text", ""))})
        elif item_type == "image_url":
            image_url = str((item.get("image_url") or {}).get("url") or "")
            if not image_url.startswith("data:") or ";base64," not in image_url:
                raise ValueError("Gemini inline images require a base64 data URI.")
            mime_type, encoded_data = image_url[len("data:"):].split(";base64,", 1)
            parts.append({"inlineData": {"mimeType": mime_type, "data": encoded_data}})
    return parts or [{"text": ""}]


def _parse_tool_arguments(raw_arguments) -> dict:
    if isinstance(raw_arguments, dict):
        return raw_arguments
    try:
        parsed = json.loads(raw_arguments or "{}")
    except (TypeError, ValueError):
        return {}
    return parsed if isinstance(parsed, dict) else {"value": parsed}


def _assistant_parts(message: dict) -> list:
    """Uses raw Gemini parts unchanged when present (preserving thoughtSignature), otherwise rebuilds them."""
    if message.get("provider_blocks"):
        return list(message["provider_blocks"])
    parts = []
    if message.get("content"):
        parts.append({"text": str(message["content"])})
    for tool_call in message.get("tool_calls") or []:
        function_info = tool_call["function"]
        parts.append({
            "functionCall": {
                "name": function_info["name"],
                "args": _parse_tool_arguments(function_info.get("arguments")),
            }
        })
    return parts or [{"text": ""}]


def _record_assistant_tool_calls(message: dict, tool_call_lookup: dict) -> None:
    """Maps OpenAI tool_call_id -> (function_name, native_gemini_id) so later 'tool' messages name the function."""
    provider_calls = [
        block["functionCall"]
        for block in (message.get("provider_blocks") or [])
        if isinstance(block, dict) and isinstance(block.get("functionCall"), dict)
    ]
    for index, tool_call in enumerate(message.get("tool_calls") or []):
        call_id = tool_call.get("id")
        function_name = tool_call["function"]["name"]
        native_id = None
        if index < len(provider_calls):
            native_id = provider_calls[index].get("id")
        if call_id:
            tool_call_lookup[call_id] = (function_name, native_id)
    for provider_call in provider_calls:
        native_id = provider_call.get("id")
        if native_id and native_id not in tool_call_lookup:
            tool_call_lookup[native_id] = (provider_call["name"], native_id)


def _append_turn(converted: list, role: str, parts: list) -> None:
    """Merges consecutive turns of the same role so contents alternates cleanly between user and model."""
    if converted and converted[-1]["role"] == role:
        converted[-1]["parts"].extend(parts)
    else:
        converted.append({"role": role, "parts": list(parts)})


def convert_messages(messages: list) -> tuple:
    """(system_text, Gemini contents list) from OpenAI-format messages."""
    system_parts = []
    converted = []
    tool_call_lookup = {}
    for message in messages:
        role = message["role"]
        if role == "system" and not converted:
            system_parts.append(str(message.get("content") or ""))
        elif role == "assistant":
            _record_assistant_tool_calls(message, tool_call_lookup)
            _append_turn(converted, "model", _assistant_parts(message))
        elif role == "tool":
            call_id = message.get("tool_call_id") or ""
            function_name, native_id = tool_call_lookup.get(call_id, (message.get("name") or "tool", None))
            function_response = {
                "name": function_name,
                "response": {"result": str(message.get("content", ""))},
            }
            if native_id:
                function_response["id"] = native_id
            _append_turn(converted, "user", [{"functionResponse": function_response}])
        else:
            _append_turn(converted, "user", _user_parts(message.get("content", "")))
    return "\n\n".join(system_parts), converted


def _clean_schema(schema: dict) -> dict:
    """Keeps only the OpenAPI schema subset Gemini's functionDeclarations accepts."""
    if not isinstance(schema, dict):
        return {}
    cleaned = {}
    raw_type = schema.get("type")
    if isinstance(raw_type, list):
        non_null_types = [item for item in raw_type if item != "null"]
        if non_null_types:
            cleaned["type"] = non_null_types[0]
        if "null" in raw_type:
            cleaned["nullable"] = True
    for key in SUPPORTED_SCHEMA_KEYS:
        if key in schema and key not in cleaned:
            cleaned[key] = schema[key]
    raw_properties = schema.get("properties")
    if isinstance(raw_properties, dict):
        cleaned_properties = {
            property_name: _clean_schema(property_schema)
            for property_name, property_schema in raw_properties.items()
        }
        if cleaned_properties:
            cleaned["properties"] = cleaned_properties
    raw_required = schema.get("required")
    if isinstance(raw_required, list) and raw_required:
        cleaned["required"] = list(raw_required)
    raw_items = schema.get("items")
    if isinstance(raw_items, dict):
        cleaned["items"] = _clean_schema(raw_items)
    return cleaned


def convert_tools(tools: list) -> list:
    """OpenAI function tools -> Gemini [{'functionDeclarations': [...]}]."""
    declarations = []
    for tool in tools:
        function_spec = tool["function"]
        declaration = {
            "name": function_spec["name"],
            "description": function_spec.get("description", ""),
        }
        parameters = _clean_schema(function_spec.get("parameters") or {})
        # Gemini rejects OBJECT schemas with an empty properties map; zero-argument tools omit parameters.
        if parameters and not (parameters.get("type") == "object" and not parameters.get("properties")):
            declaration["parameters"] = parameters
        declarations.append(declaration)
    return [{"functionDeclarations": declarations}] if declarations else []


# ---------------------------------------------------------------- request assembly
def _thinking_config(model_id: str, settings: dict, thinking: bool | None) -> tuple:
    """Returns (thinkingConfig dict or None, thinking_active bool) tailored to the Gemini model family."""
    lowered = model_id.lower()
    if lowered.startswith(("gemma-", "gemini-1.", "gemini-2.0-")) and "thinking" not in lowered:
        return None, False

    effort = str(settings.get("reasoning_effort") or "").strip().lower()
    if "gemini-2.5" in lowered:
        is_pro = "pro" in lowered
        if thinking is False:
            if is_pro:
                return {"thinkingBudget": GEMINI_25_PRO_MIN_BUDGET}, True
            return {"thinkingBudget": 0}, False
        want_thinking = bool(settings.get("thinking")) or is_pro or (effort in BUDGET_BY_EFFORT and effort != "minimal")
        if not want_thinking:
            return {"thinkingBudget": 0}, False
        if effort in BUDGET_BY_EFFORT:
            budget = BUDGET_BY_EFFORT[effort]
            if is_pro and budget < GEMINI_25_PRO_MIN_BUDGET:
                budget = GEMINI_25_PRO_MIN_BUDGET
            return {"thinkingBudget": budget}, budget != 0
        return {"thinkingBudget": -1}, True

    # Gemini 3, Gemini 4, and newer reasoning models use thinkingLevel (thinkingBudget triggers HTTP 400 on Gemini 4).
    if thinking is False:
        return {"thinkingLevel": HELPER_THINKING_LEVEL}, True
    if effort in THINKING_LEVELS:
        return {"thinkingLevel": effort}, True
    return None, True


def build_request(settings: dict, messages: list, tools: list | None, json_mode: bool = False,
                  max_tokens: int | None = None, thinking: bool | None = None) -> dict:
    """Builds the Gemini REST generateContent request payload."""
    model_id = normalize_model_id(settings["model"])
    system_text, contents = convert_messages(messages)
    thinking_config, thinking_active = _thinking_config(model_id, settings, thinking)

    requested_tokens = max_tokens or settings["max_tokens"]
    if thinking_active:
        token_floor = MIN_HELPER_THINKING_TOKENS if thinking is False else THINKING_MIN_MAX_TOKENS
        output_tokens = min(MAX_MAX_TOKENS, max(token_floor, requested_tokens))
    else:
        output_tokens = min(MAX_MAX_TOKENS, requested_tokens)

    generation_config: dict = {"maxOutputTokens": output_tokens}
    if thinking_config:
        generation_config["thinkingConfig"] = thinking_config
    # Gemini rejects responseMimeType='application/json' when function declarations are attached.
    if json_mode and not tools:
        generation_config["responseMimeType"] = "application/json"

    request: dict = {"contents": contents, "generationConfig": generation_config}
    if system_text:
        request["systemInstruction"] = {"parts": [{"text": system_text}]}
    if tools:
        converted_tools = convert_tools(tools)
        if converted_tools:
            request["tools"] = converted_tools
    return request


# ---------------------------------------------------------------- the reply -> what agent.py expects
def _parse_error_message(response: httpx.Response) -> str:
    try:
        payload = response.json()
        error_body = payload.get("error") if isinstance(payload, dict) else None
        if isinstance(error_body, dict) and error_body.get("message"):
            return str(error_body["message"])
    except ValueError:
        pass
    return (response.text or f"HTTP {response.status_code}").strip()[:300]


def _parse_reply(payload: dict) -> tuple:
    """Parses a generateContent JSON response into (message, finish_reason)."""
    candidates = payload.get("candidates") or []
    if not candidates:
        block_reason = (payload.get("promptFeedback") or {}).get("blockReason")
        if block_reason:
            raise GeminiAPIError(f"Gemini blocked this request ({block_reason}).")
        raise GeminiAPIError("Gemini returned an empty response with no candidates.")

    candidate = candidates[0]
    raw_finish = candidate.get("finishReason") or "STOP"
    parts = (candidate.get("content") or {}).get("parts") or []
    if not parts and raw_finish in BLOCKED_FINISH_REASONS:
        raise GeminiAPIError(f"Gemini declined this request ({raw_finish}).")

    visible_text = "".join(
        str(part["text"])
        for part in parts
        if isinstance(part, dict) and "text" in part and not part.get("thought")
    )
    tool_calls = []
    for part_index, part in enumerate(parts):
        if not isinstance(part, dict) or "functionCall" not in part:
            continue
        function_call = part["functionCall"]
        call_id = function_call.get("id") or f"gemini_call_{part_index}"
        arguments = json.dumps(function_call.get("args") or {})
        tool_calls.append(SimpleNamespace(
            id=call_id,
            type="function",
            function=SimpleNamespace(name=function_call["name"], arguments=arguments),
        ))

    finish_reason = "tool_calls" if tool_calls else FINISH_REASONS.get(raw_finish, "stop")
    message = SimpleNamespace(content=visible_text, tool_calls=tool_calls or None, provider_blocks=parts or None)
    return message, finish_reason


def call(settings: dict, messages: list, tools: list | None, json_mode: bool = False,
         max_tokens: int | None = None, thinking: bool | None = None) -> tuple:
    """(message, finish_reason) for one Gemini generateContent request, like llm.llm_call_with_finish_reason."""
    model_id = normalize_model_id(settings["model"])
    if not model_id:
        raise GeminiAPIError("No Gemini model configured. Open Settings and pick one.")
    request_body = build_request(
        settings, messages, tools, json_mode=json_mode, max_tokens=max_tokens, thinking=thinking,
    )
    endpoint = f"{API_BASE_URL}/models/{quote(model_id, safe='')}:generateContent"
    client = make_client(settings["api_key"])

    response = None
    last_transport_error = None
    for attempt in range(MAX_RETRIES + 1):
        try:
            response = client.post(endpoint, json=request_body)
            last_transport_error = None
        except httpx.HTTPError as error:
            last_transport_error = error
            if attempt < MAX_RETRIES:
                time.sleep(1.0 * (attempt + 1))
                continue
            raise GeminiAPIError(f"Could not reach Gemini API: {error}") from error
        if response.status_code in RETRYABLE_STATUSES and attempt < MAX_RETRIES:
            time.sleep(1.0 * (attempt + 1))
            continue
        break

    if response is None:
        raise GeminiAPIError(f"Could not reach Gemini API: {last_transport_error}")
    if response.status_code >= 400:
        detail = _parse_error_message(response)
        raise GeminiAPIError(f"Gemini API error ({response.status_code}): {detail}", status_code=response.status_code)

    try:
        payload = response.json()
    except ValueError as error:
        raise GeminiAPIError("Gemini API returned invalid JSON.") from error

    usage_log.record_gemini(model_id, payload.get("usageMetadata"))
    return _parse_reply(payload)


def list_models(api_key: str) -> list:
    """[{"id", "name"}] of chat-capable Gemini models this API key can call with generateContent."""
    found = []
    seen_ids = set()
    page_token = None
    with httpx.Client(headers={"x-goog-api-key": api_key}, timeout=LIST_TIMEOUT_SECONDS) as client:
        for _ in range(MAX_MODEL_LIST_PAGES):
            query_params = {"pageSize": 100}
            if page_token:
                query_params["pageToken"] = page_token
            response = client.get(f"{API_BASE_URL}/models", params=query_params)
            if response.status_code >= 400:
                detail = _parse_error_message(response)
                raise GeminiAPIError(f"Gemini API error ({response.status_code}): {detail}", status_code=response.status_code)
            payload = response.json()
            for model in payload.get("models") or []:
                methods = model.get("supportedGenerationMethods") or []
                if "generateContent" not in methods:
                    continue
                model_id = normalize_model_id(model.get("name") or "")
                if not model_id or model_id in seen_ids or NOT_CHAT_MODELS.search(model_id):
                    continue
                seen_ids.add(model_id)
                found.append({"id": model_id, "name": model.get("displayName") or model_id})
            page_token = payload.get("nextPageToken")
            if not page_token:
                break
    return sorted(found, key=lambda model: model["name"].lower())
