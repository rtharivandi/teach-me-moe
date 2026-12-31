"""
How many tokens every model request used, one JSON line per request in teacher-memory/usage.jsonl:
time, which code asked, provider, model, input / output / cache-hit / reasoning tokens. Never any
message content. Used to compare costs (e.g. MEMORY_MODE=full against tree).
"""
from __future__ import annotations

import json
import sys
import threading
import time

from core import paths

# Frames in these modules are the plumbing of a request, not the code that wanted it.
PLUMBING_MODULES = ("ai.llm", "ai.anthropic_messages", "ai.gemini_messages", "ai.agent", "ai.usage_log")

_write_lock = threading.Lock()


def _caller() -> str:
    """"module.function" of the first frame outside the plumbing, e.g. lessons.lesson_review.review_lecture.
    For Net-san's own loops (in ai.agent) this is the route or pipeline step that started them."""
    frame = sys._getframe(1)
    while frame is not None:
        module = frame.f_globals.get("__name__", "")
        if module not in PLUMBING_MODULES:
            return f"{module}.{frame.f_code.co_name}"
        frame = frame.f_back
    return "unknown"


def record(provider: str, model: str, input_tokens, output_tokens, cache_hit_tokens=None, reasoning_tokens=None) -> None:
    """Adds one line. Never raises: a full disk must not break a lesson."""
    entry = {"time": round(time.time(), 1), "caller": _caller(), "provider": provider, "model": model,
             "input": input_tokens, "output": output_tokens, "cache_hit": cache_hit_tokens, "reasoning": reasoning_tokens}
    try:
        with _write_lock, paths.USAGE_FILE.open("a", encoding="utf-8") as usage_file:
            usage_file.write(json.dumps(entry) + "\n")
    except OSError as error:
        print(f"Usage log: could not write ({error})")


def record_openai_style(provider: str, model: str, usage) -> None:
    """From an OpenAI-format response's `usage` (OpenAI, OpenRouter, DeepSeek, Custom); nothing when absent."""
    if usage is None:
        return
    prompt_details = getattr(usage, "prompt_tokens_details", None)
    completion_details = getattr(usage, "completion_tokens_details", None)
    # DeepSeek reports its own cache field; OpenAI and OpenRouter report cached_tokens
    cache_hit = getattr(usage, "prompt_cache_hit_tokens", None)
    if cache_hit is None and prompt_details is not None:
        cache_hit = getattr(prompt_details, "cached_tokens", None)
    reasoning = getattr(completion_details, "reasoning_tokens", None) if completion_details is not None else None
    record(provider, model, getattr(usage, "prompt_tokens", None), getattr(usage, "completion_tokens", None),
           cache_hit, reasoning)


def record_anthropic(model: str, usage) -> None:
    """From a Claude response's `usage` (input_tokens there leaves out the cached part; added back here)."""
    if usage is None:
        return
    cache_read = getattr(usage, "cache_read_input_tokens", None) or 0
    cache_written = getattr(usage, "cache_creation_input_tokens", None) or 0
    record("anthropic", model, (getattr(usage, "input_tokens", None) or 0) + cache_read + cache_written,
           getattr(usage, "output_tokens", None), cache_read, None)


def record_gemini(model: str, usage_metadata) -> None:
    """From a Gemini REST response's `usageMetadata` dict (promptTokenCount already includes cached tokens;
    candidatesTokenCount leaves out thoughtsTokenCount, which are billed as output tokens)."""
    if not isinstance(usage_metadata, dict):
        return
    input_tokens = usage_metadata.get("promptTokenCount")
    candidates_tokens = usage_metadata.get("candidatesTokenCount")
    reasoning_tokens = usage_metadata.get("thoughtsTokenCount")
    cache_hit = usage_metadata.get("cachedContentTokenCount")
    if candidates_tokens is None and reasoning_tokens is None:
        output_tokens = None
    else:
        output_tokens = (candidates_tokens or 0) + (reasoning_tokens or 0)
    record("gemini", model, input_tokens, output_tokens, cache_hit, reasoning_tokens)


# Rough per-million-token USD list prices: (input_per_million, cached_input_per_million, output_per_million).
# Used only for a ball-park study cost readout in Settings; unknown models report None.
MODEL_RATES_PER_MILLION = (
    ("claude-opus", (15.0, 1.5, 75.0)),
    ("claude-sonnet", (3.0, 0.3, 15.0)),
    ("claude-haiku-5-5", (0.10, 0.01, 0.50)),
    ("claude-haiku", (1.0, 0.1, 5.0)),
    ("deepseek-reasoner", (0.55, 0.14, 2.19)),
    ("deepseek-chat", (0.27, 0.07, 1.10)),
    ("gpt-4o-mini", (0.15, 0.075, 0.60)),
    ("gpt-4o", (2.50, 1.25, 10.0)),
    ("gpt-4.1-mini", (0.40, 0.10, 1.60)),
    ("gpt-4.1", (2.00, 0.50, 8.00)),
    ("gpt-5-mini", (0.25, 0.025, 2.00)),
    ("gpt-5", (1.25, 0.125, 10.0)),
    ("gemini-4-carbon", (4.00, 0.20, 20.00)),
    ("gemini-4-neon", (3.00, 0.15, 15.00)),
    ("gemini-4-hydrogen", (1.50, 0.075, 7.50)),
    ("gemini-3.8-flash", (0.75, 0.075, 3.75)),
    ("gemini-3.6-flash", (0.75, 0.075, 3.75)),
    ("gemini-3.5-flash-lite", (0.10, 0.01, 0.40)),
    ("gemini-3.1-pro", (2.00, 0.20, 12.00)),
    ("gemini-3-flash", (0.50, 0.05, 3.00)),
    ("gemini-2.5-flash-lite", (0.10, 0.01, 0.40)),
    ("gemini-2.5-flash", (0.30, 0.03, 2.50)),
    ("gemini-2.5-pro", (1.25, 0.125, 10.00)),
)


def _rates_for(model: str):
    lowered = str(model or "").lower()
    for prefix, rates in MODEL_RATES_PER_MILLION:
        if prefix in lowered:
            return rates
    return None


def _estimate_cost(model: str, input_tokens: int, cache_hit_tokens: int, output_tokens: int):
    rates = _rates_for(model)
    if not rates:
        return None
    input_rate, cache_rate, output_rate = rates
    cached = min(max(0, cache_hit_tokens), max(0, input_tokens))
    uncached = max(0, input_tokens - cached)
    total = (uncached * input_rate + cached * cache_rate + max(0, output_tokens) * output_rate) / 1_000_000
    return round(total, 4)


def _empty_bucket() -> dict:
    return {"requests": 0, "input": 0, "output": 0, "cache_hit": 0, "reasoning": 0, "estimated_usd": 0.0, "_unknown_cost": False}


def _add_entry(bucket: dict, entry: dict) -> None:
    input_tokens = int(entry.get("input") or 0)
    output_tokens = int(entry.get("output") or 0)
    cache_hit = int(entry.get("cache_hit") or 0)
    reasoning = int(entry.get("reasoning") or 0)
    bucket["requests"] += 1
    bucket["input"] += input_tokens
    bucket["output"] += output_tokens
    bucket["cache_hit"] += cache_hit
    bucket["reasoning"] += reasoning
    cost = _estimate_cost(entry.get("model") or "", input_tokens, cache_hit, output_tokens)
    if cost is None:
        bucket["_unknown_cost"] = True
    else:
        bucket["estimated_usd"] = round(bucket["estimated_usd"] + cost, 4)


def _finalize_bucket(bucket: dict) -> dict:
    unknown_cost = bucket.pop("_unknown_cost", False)
    cache_rate = round(bucket["cache_hit"] / bucket["input"], 3) if bucket["input"] > 0 else 0.0
    bucket["cache_rate"] = cache_rate
    if unknown_cost and bucket["estimated_usd"] == 0.0:
        bucket["estimated_usd"] = None
    else:
        bucket["estimated_usd"] = round(bucket["estimated_usd"], 3)
    return bucket


def summarize_usage(days: int = 7) -> dict:
    """Aggregates teacher-memory/usage.jsonl into today (24h), last `days` days, and per-model totals."""
    now = time.time()
    day_cutoff = now - 86400
    window_cutoff = now - max(1, days) * 86400
    today = _empty_bucket()
    window = _empty_bucket()
    all_time = _empty_bucket()
    by_model: dict = {}

    if paths.USAGE_FILE.exists():
        try:
            lines = paths.USAGE_FILE.read_text(encoding="utf-8").splitlines()
        except OSError:
            lines = []
        for raw_line in lines:
            if not raw_line.strip():
                continue
            try:
                entry = json.loads(raw_line)
            except ValueError:
                continue
            timestamp = float(entry.get("time") or 0)
            _add_entry(all_time, entry)
            if timestamp >= window_cutoff:
                _add_entry(window, entry)
                key = (str(entry.get("provider") or "unknown"), str(entry.get("model") or "unknown"))
                if key not in by_model:
                    by_model[key] = {**_empty_bucket(), "provider": key[0], "model": key[1]}
                _add_entry(by_model[key], entry)
            if timestamp >= day_cutoff:
                _add_entry(today, entry)

    models = sorted(
        (_finalize_bucket(bucket) for bucket in by_model.values()),
        key=lambda item: item["input"] + item["output"],
        reverse=True,
    )
    return {
        "days": days,
        "today": _finalize_bucket(today),
        "window": _finalize_bucket(window),
        "all_time": _finalize_bucket(all_time),
        "by_model": models,
    }
