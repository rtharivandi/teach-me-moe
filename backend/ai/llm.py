"""
The connection to the language model: which provider, key and model (kept in .env.secret, edited on
the Settings page) and the call itself. Every request to the model goes through llm_call /
llm_call_with_finish_reason.

Providers (PROVIDERS below): OpenAI, OpenRouter, DeepSeek and Custom speak the OpenAI chat format
and use the OpenAI client; Anthropic (Claude) uses Anthropic's own SDK through anthropic_messages.py;
Gemini uses Google's native REST API (v1beta generateContent) through gemini_messages.py.
Each provider keeps its own key and model, so switching back and forth keeps both:
    PROVIDER=anthropic              the one in use
    ANTHROPIC_API_KEY=...           one key per provider (<NAME>_API_KEY)
    ANTHROPIC_MODEL=claude-opus-5-5 one model per provider (<NAME>_MODEL)
    CUSTOM_BASE_URL=...             only Custom has a base URL to set
    MAX_TOKENS, REASONING_EFFORT, THINKING   shared by all providers
    WEB_SEARCH=off, TAVILY_API_KEY           looking things up on the web (web_lookup.py)
"""
from __future__ import annotations

import os
import re
import threading
from urllib.parse import urlparse

from dotenv import load_dotenv
from openai import OpenAI

from ai import anthropic_messages
from ai import gemini_messages
from ai import usage_log
from core import paths
from internet import web_lookup

load_dotenv(paths.ENV_FILE, interpolate=False)
load_dotenv(paths.ROOT / ".env", interpolate=False)

PROVIDERS = {
    "openai": {"name": "OpenAI", "base_url": "https://api.openai.com/v1",
               "suggested": ["gpt-4o", "gpt-4o-mini"],
               "help": "Get a key at platform.openai.com/api-keys"},
    "anthropic": {"name": "Anthropic", "base_url": None, "suggested": anthropic_messages.SUGGESTED_MODELS,
                  "help": "Get a key at console.anthropic.com (Claude models)"},
    "gemini": {"name": "Gemini", "base_url": None, "suggested": gemini_messages.SUGGESTED_MODELS,
               "help": "Get a key at aistudio.google.com/apikey (Gemini models)"},
    "openrouter": {"name": "OpenRouter", "base_url": "https://openrouter.ai/api/v1",
                   "suggested": ["deepseek/deepseek-chat", "anthropic/claude-sonnet-5.5", "openai/gpt-4o"],
                   "help": "One key for many companies' models. Get one at openrouter.ai/keys"},
    "deepseek": {"name": "DeepSeek", "base_url": "https://api.deepseek.com", "suggested": ["deepseek-chat", "deepseek-reasoner"],
                 "help": "Get a key at platform.deepseek.com"},
    "custom": {"name": "Custom", "base_url": "", "suggested": [],
               "help": "Any OpenAI-compatible API: its base URL (usually ending in /v1), a model and a key"},
}
DEFAULT_PROVIDER = "deepseek"
LEGACY_KEY_VARIABLES = ("API_KEY", "OPENAI_API_KEY", "OPEN_AI_KEY")  # from before there was one key per provider
GEMINI_COMPAT_URL = "https://generativelanguage.googleapis.com/v1beta/openai/"
CLIENT_TIMEOUT_SECONDS = 240
LIST_TIMEOUT_SECONDS = 20
DEEPSEEK_THINKING_MIN_TOKENS = 32000  # thinking shares max_tokens with the answer
DEEPSEEK_ALWAYS_THINKING = ("deepseek-reasoner",)
NOT_CHAT_MODELS = re.compile(r"embed|tts|whisper|dall-e|image|audio|moderation|realtime|transcribe|search|computer-use|babbage|davinci")
MODEL_NAME_PATTERN = re.compile(r"^[A-Za-z0-9._:/@+\-]{1,120}$")
EFFORT_NAME_PATTERN = re.compile(r"^[A-Za-z0-9_\-]{1,20}$")
UNICODE_LINE_BREAKS = "\x85\u2028\u2029"
_env_lock = threading.Lock()


# ---------------------------------------------------------------- settings
def current_provider() -> str:
    name = os.environ.get("PROVIDER", "").lower()
    return name if name in PROVIDERS else DEFAULT_PROVIDER


def _legacy_key():
    return next((os.environ[variable] for variable in LEGACY_KEY_VARIABLES if os.environ.get(variable)), None)


def key_for(provider: str):
    """Each provider has its own key (<PROVIDER>_API_KEY) so a key is never sent to the wrong service.
    The old single-key variables are only used until a provider has been chosen in Settings."""
    key = os.environ.get(f"{provider.upper()}_API_KEY")
    if key:
        return key
    return _legacy_key() if (not os.environ.get("PROVIDER") and provider == current_provider()) else None


def model_for(provider: str) -> str:
    """The provider's chosen model, or its first suggestion. (MODEL is the old shared setting.)"""
    chosen = os.environ.get(f"{provider.upper()}_MODEL")
    if not chosen and provider == current_provider():
        chosen = os.environ.get("MODEL")
    return chosen or (PROVIDERS[provider]["suggested"] or [""])[0]


def fix_base_url(url: str) -> str:
    """Gemini's chat-completions API lives under /v1beta/openai/. Native URLs (…/v1beta, …/interactions) give 404s."""
    url = (url or "").strip()
    if "generativelanguage.googleapis.com" in url and "/openai" not in url:
        return GEMINI_COMPAT_URL
    return url


def base_url_for(provider: str) -> str:
    if provider == "custom":
        return fix_base_url(os.environ.get("CUSTOM_BASE_URL") or os.environ.get("BASE_URL") or "")
    return PROVIDERS[provider]["base_url"] or ""


def current() -> dict:
    """The live configuration, read from the environment (so edits apply without a restart)."""
    provider = current_provider()
    return {
        "provider": provider,
        "api_key": key_for(provider),
        "base_url": base_url_for(provider),
        "model": model_for(provider),
        "max_tokens": int(os.environ.get("MAX_TOKENS") or 8192),
        "reasoning_effort": os.environ.get("REASONING_EFFORT") or "",
        "thinking": os.environ.get("THINKING") == "1",
    }


def _key_hint(key) -> str:
    """What the Settings page may show of a key: its last 4 characters, never the key."""
    if not key:
        return ""
    return f"…{key[-4:]}" if len(key) > 8 else "saved"


def public_config() -> dict:
    """The settings for the Settings page (keys only as hints)."""
    settings = current()
    settings.pop("api_key")
    providers = [{"id": provider, "name": details["name"], "help": details["help"],
                  "key_hint": _key_hint(key_for(provider)), "model": model_for(provider),
                  "base_url": base_url_for(provider) if provider == "custom" else ""}
                 for provider, details in PROVIDERS.items()]
    web = {"web_search": web_lookup.enabled(), "search_service": web_lookup.search_service(),
           "search_key_hint": _key_hint(os.environ.get("TAVILY_API_KEY"))}
    return {**settings, "providers": providers, **web}


def _has_control_or_line_break(value: str) -> bool:
    if len(value.splitlines()) > 1:
        return True
    return any(
        ord(character) < 32 or ord(character) == 127 or character in UNICODE_LINE_BREAKS
        for character in value
    )


def _write_env(updates: dict) -> None:
    """Atomically sets/removes NAME=value lines in .env.secret with owner-only (0600) permissions."""
    lines = paths.ENV_FILE.read_text(encoding="utf-8").splitlines() if paths.ENV_FILE.exists() else []
    for name, value in updates.items():
        assignment = re.compile(rf"^\s*{re.escape(name)}\s*=")
        lines = [line for line in lines if not assignment.match(line)]
        if value is not None:
            lines.append(f"{name}={value}")
    paths.ENV_FILE.parent.mkdir(parents=True, exist_ok=True)
    temporary_path = paths.ENV_FILE.with_suffix(paths.ENV_FILE.suffix + ".tmp")
    descriptor = os.open(str(temporary_path), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(descriptor, "w", encoding="utf-8") as env_file:
        env_file.write("\n".join(lines) + "\n")
    os.chmod(temporary_path, 0o600)
    temporary_path.replace(paths.ENV_FILE)


def save_config(provider: str, api_key=None, model=None, base_url=None, max_tokens=None,
                reasoning_effort=None, thinking=None, web_search=None, search_key=None) -> None:
    """Makes `provider` the one in use and saves what was given for it. None = leave unchanged;
    an empty model, base URL or effort = back to the default (the variable is removed).
    search_key "-" forgets the saved Tavily key."""
    for value in (api_key, model, base_url, reasoning_effort, search_key):
        if value is not None and _has_control_or_line_break(str(value)):
            raise ValueError("Values cannot contain line breaks or control characters.")
    provider = (provider or "").strip().lower()
    if provider not in PROVIDERS:
        raise ValueError("Unknown provider.")
    cleaned_model = None
    if model is not None:
        cleaned_model = model.strip() or None
        if cleaned_model and not MODEL_NAME_PATTERN.fullmatch(cleaned_model):
            raise ValueError("Invalid model name.")
    cleaned_effort = None
    if reasoning_effort is not None:
        cleaned_effort = reasoning_effort.strip() or None
        if cleaned_effort and not EFFORT_NAME_PATTERN.fullmatch(cleaned_effort):
            raise ValueError("Invalid reasoning effort.")
    cleaned_base_url = None
    if base_url is not None and provider == "custom":
        cleaned_base_url = fix_base_url(base_url) or None
        if cleaned_base_url:
            parsed_url = urlparse(cleaned_base_url)
            if parsed_url.scheme not in ("http", "https") or not parsed_url.netloc or "${" in cleaned_base_url:
                raise ValueError("Base URL must be a valid http:// or https:// address.")

    prefix = provider.upper()
    with _env_lock:
        updates: dict = {"PROVIDER": provider}
        legacy_key = _legacy_key()
        never_chosen = not os.environ.get("PROVIDER")
        if never_chosen and legacy_key and not os.environ.get(f"{prefix}_API_KEY") and provider == current_provider():
            updates[f"{prefix}_API_KEY"] = legacy_key  # the very first save: keep the old single key with its provider
        if api_key and api_key.strip():
            updates[f"{prefix}_API_KEY"] = api_key.strip()
        if model is not None:
            updates[f"{prefix}_MODEL"] = cleaned_model
        if base_url is not None and provider == "custom":
            updates["CUSTOM_BASE_URL"] = cleaned_base_url
        if max_tokens is not None:
            updates["MAX_TOKENS"] = str(max(256, min(int(max_tokens), 64000)))
        if reasoning_effort is not None:
            updates["REASONING_EFFORT"] = cleaned_effort
        if thinking is not None:
            updates["THINKING"] = "1" if thinking else None
        if web_search is not None:
            updates["WEB_SEARCH"] = None if web_search else "off"
        if search_key and search_key.strip():
            updates["TAVILY_API_KEY"] = None if search_key.strip() == "-" else search_key.strip()
        _write_env(updates)
        for name, value in updates.items():
            if value is None:
                os.environ.pop(name, None)
            else:
                os.environ[name] = value


# ---------------------------------------------------------------- which models a provider offers
def _openai_compatible_models(provider: str, key) -> list:
    client = OpenAI(api_key=key or "none", base_url=base_url_for(provider), timeout=LIST_TIMEOUT_SECONDS, max_retries=0)
    found = []
    for model in client.models.list():
        extra = model.model_extra or {}
        found.append({"id": model.id, "name": extra.get("name") or model.id})
    if provider == "openai":
        found = [model for model in found if not NOT_CHAT_MODELS.search(model["id"])]
    return sorted(found, key=lambda model: model["name"].lower())


def available_models(provider: str) -> dict:
    """{"models": [{id, name}], "live": True} from the provider itself, or its suggestions (live False,
    with the reason) when it can't be asked yet (no key, no base URL) or the request fails."""
    if provider not in PROVIDERS:
        raise ValueError("Unknown provider.")
    suggestions = [{"id": model, "name": model} for model in PROVIDERS[provider]["suggested"]]
    key = key_for(provider)
    if provider == "custom" and not base_url_for(provider):
        return {"models": suggestions, "live": False, "note": "Save a base URL to see its models."}
    if not key and provider != "openrouter":  # OpenRouter lists its models without a key
        return {"models": suggestions, "live": False, "note": "Save a key to see every model it offers."}
    try:
        if provider == "anthropic":
            models = anthropic_messages.list_models(key)
        elif provider == "gemini":
            models = gemini_messages.list_models(key)
        else:
            models = _openai_compatible_models(provider, key)
    except Exception as error:
        return {"models": suggestions, "live": False, "note": f"Couldn't ask {PROVIDERS[provider]['name']} for its models: {str(error)[:160]}"}
    return {"models": models or suggestions, "live": bool(models), "note": ""}


# ---------------------------------------------------------------- the call
_client = None
_client_settings = None  # (key, base URL) the client was made for


def get_client() -> OpenAI:
    """One OpenAI-format client, remade only when the key or base URL changes."""
    global _client, _client_settings
    settings = current()
    wanted = (settings["api_key"], settings["base_url"])
    if _client is None or wanted != _client_settings:
        _client = OpenAI(api_key=settings["api_key"] or "missing", base_url=settings["base_url"] or None,
                         timeout=CLIENT_TIMEOUT_SECONDS, max_retries=4)
        _client_settings = wanted
    return _client


def llm_call(messages: list[dict],
             tools: list[dict] | None = None,
             json_mode: bool = False,
             max_tokens: int | None = None,
             thinking: bool | None = None):
    """The model's reply message (see llm_call_with_finish_reason to also learn why it stopped).
    thinking=None follows the Settings checkbox; False turns thinking off for helper calls."""
    message, _ = llm_call_with_finish_reason(
        messages, tools=tools, json_mode=json_mode, max_tokens=max_tokens, thinking=thinking)
    return message


def llm_call_with_finish_reason(messages: list[dict],
                                tools: list[dict] | None = None,
                                json_mode: bool = False,
                                max_tokens: int | None = None,
                                thinking: bool | None = None):
    """(message, finish_reason). finish_reason "length" means the answer was cut off at max_tokens."""
    settings = current()
    if not settings["api_key"]:
        raise RuntimeError("No API key configured. Open Settings and add one.")
    if settings["provider"] == "anthropic":
        # JSON answers come from the prompts (they all say "Output ONLY raw JSON"); there is no json_mode
        return anthropic_messages.call(settings, messages, tools, max_tokens, thinking=thinking)
    if settings["provider"] == "gemini":
        return gemini_messages.call(
            settings, messages, tools, json_mode=json_mode, max_tokens=max_tokens, thinking=thinking,
        )
    if settings["provider"] == "custom" and not settings["base_url"]:
        raise RuntimeError("The Custom provider needs a base URL. Open Settings and add one.")
    use_thinking = settings["thinking"] if thinking is None else thinking
    is_deepseek = settings["provider"] == "deepseek"
    always_thinks = is_deepseek and settings["model"] in DEEPSEEK_ALWAYS_THINKING
    thinking_active = use_thinking or always_thinks
    output_tokens = max_tokens or settings["max_tokens"]
    if is_deepseek and thinking_active:
        # DeepSeek's thinking tokens share max_tokens with the answer, so small caps starve the reply
        output_tokens = max(DEEPSEEK_THINKING_MIN_TOKENS, output_tokens)
    request = {"model": settings["model"], "messages": messages, "stream": False, "max_tokens": output_tokens}
    if is_deepseek:
        # DeepSeek enables thinking by default unless explicitly disabled; effort conflicts with disabled
        if not always_thinks:
            request["extra_body"] = {"thinking": {"type": "enabled" if use_thinking else "disabled"}}
        if thinking_active and settings["reasoning_effort"]:
            request["reasoning_effort"] = settings["reasoning_effort"]
    else:
        # Optional provider-specific extras (off by default for compatibility with strict OpenAI endpoints).
        if settings["reasoning_effort"]:
            request["reasoning_effort"] = settings["reasoning_effort"]
        if use_thinking:
            request["extra_body"] = {"thinking": {"type": "enabled"}}
    if tools:
        request["tools"] = tools
    if json_mode:
        request["response_format"] = {"type": "json_object"}
    if settings["provider"] == "openai":
        # OpenAI's newer models refuse max_tokens; max_completion_tokens works for all of them
        request["max_completion_tokens"] = request.pop("max_tokens")
    response = get_client().chat.completions.create(**request)
    usage_log.record_openai_style(settings["provider"], settings["model"], getattr(response, "usage", None))
    choice = response.choices[0]
    return choice.message, choice.finish_reason
