"""
The conversation with the model: Net-san's tool loop for lessons and raised hands, the chat, and a
short calculator-only loop for one-off tasks (grading, notes, the lesson review).

Everything else that asks the model something has its own module: grading.py, notes_writer.py,
slides_planner.py, engine_builder.py, lesson_review.py, illustrator.py, quick_answers.py.
"""
from __future__ import annotations

import json
import re

from ai.llm import llm_call, llm_call_with_finish_reason
from internet import web_images
from ai.prompts import build_chat_prompt, build_system_prompt, expression_guide, get_available_expressions
from internet import web_lookup
from ai.tools import CALCULATOR_ONLY, OPEN_NOTE_TOOL, WEB_TOOLS, all_tools, execute_tool, memory_write_budget
from ai import student_memory

MAX_TURNS = 10        # model calls per lesson (tool rounds + retries) before giving up
MAX_CHAT_TURNS = 5    # model calls per chat reply
WEB_SEARCH_TOOL = WEB_TOOLS[0]

# When an answer is cut off at the output limit, each retry gets a smaller, concrete budget.
SHORTER_BUDGETS = [
    "at most 3 pages and 9 steps in total, every SVG under 900 characters, every dialogue 1-2 sentences",
    "at most 2 pages and 7 steps in total, at most 3 SVGs (each under 700 characters), every dialogue 1-2 short sentences",
    "at most 2 pages and 5 steps in total, at most 1 SVG, plain markdown on the board otherwise",
]


def parse_json(text: str) -> dict:
    """The JSON object in a model reply (tolerates ```json fences and text around the object)."""
    text = (text or "").strip()
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text)
    try:
        result = json.loads(text)
    except json.JSONDecodeError:
        result = _first_json_object(text)
    if not isinstance(result, dict):
        # Callers use .get(); a list or a bare string would fail later with a confusing error.
        raise json.JSONDecodeError("expected a JSON object", text, 0)
    return result


def _first_json_object(text: str) -> dict:
    """The first complete JSON object in the text, skipping any words around it (models sometimes
    write a sentence before the JSON, or answer twice). If the text already starts with '{' and that
    outer object is incomplete (e.g. cut off at max_tokens), never walk inside it to pluck a nested dict."""
    decoder = json.JSONDecoder()
    if text.startswith("{"):
        result, _ = decoder.raw_decode(text, 0)
        if isinstance(result, dict):
            return result
        raise json.JSONDecodeError("expected a JSON object", text, 0)
    position = text.find("{")
    while position != -1:
        try:
            result, _ = decoder.raw_decode(text, position)
        except json.JSONDecodeError:
            position = text.find("{", position + 1)
            continue
        if isinstance(result, dict):
            return result
        position = text.find("{", position + 1)
    raise json.JSONDecodeError("no JSON object found", text, 0)


def strip_markdown_fence(text: str) -> str:
    """A Markdown reply without the ```markdown fence models sometimes put around it."""
    text = (text or "").strip()
    return re.sub(r"^```(?:markdown|md)?\s*|\s*```$", "", text).strip()


def _reasoning_content(message):
    """DeepSeek's thinking text on a reply (stored as an attribute or in model_extra by the OpenAI SDK)."""
    reasoning = getattr(message, "reasoning_content", None)
    if reasoning is None:
        extra = getattr(message, "model_extra", None)
        if isinstance(extra, dict):
            reasoning = extra.get("reasoning_content")
    return reasoning


def tool_call_entry(message) -> dict:
    """The model's reply as it goes back into the conversation (with its tool calls, if any)."""
    entry = {"role": "assistant", "content": message.content or ""}
    if getattr(message, "provider_blocks", None):
        # Raw provider blocks/parts (Claude thinking blocks, Gemini thoughtSignature parts) echoed unchanged next turn
        entry["provider_blocks"] = message.provider_blocks
    reasoning = _reasoning_content(message)
    if reasoning is not None:
        # DeepSeek requires reasoning_content echoed back on assistant turns in thinking mode
        entry["reasoning_content"] = reasoning
    if message.tool_calls:
        entry["tool_calls"] = [
            {"id": call.id, "type": "function",
             "function": {"name": call.function.name, "arguments": call.function.arguments}}
            for call in message.tool_calls]
    return entry


def tool_results(message, allowed_tools: list | None = None) -> list:
    """Runs the tools the model asked for (only those allowed for this call); returns "tool" messages."""
    allowed_names = (
        {tool["function"]["name"] for tool in allowed_tools if isinstance(tool, dict) and "function" in tool}
        if allowed_tools is not None
        else None
    )
    return [
        {
            "role": "tool",
            "tool_call_id": call.id,
            "content": execute_tool(call.function.name, call.function.arguments, allowed_names=allowed_names),
        }
        for call in message.tool_calls
    ]


def ask_with_calculator(prompt: str, max_tokens: int = 2500, max_rounds: int = 5,
                        thinking: bool | None = None) -> str:
    """One request that may use the calculator a few times before answering. Returns the final text."""
    messages = [{"role": "user", "content": prompt}]
    for _ in range(max_rounds):
        message, finish_reason = llm_call_with_finish_reason(
            messages=messages, tools=CALCULATOR_ONLY, max_tokens=max_tokens, thinking=thinking)
        messages.append(tool_call_entry(message))
        if not message.tool_calls:
            if finish_reason == "length":
                print(f"ask_with_calculator hit max_tokens ({max_tokens}); {len(message.content or '')} chars")
            return message.content or ""
        messages.extend(tool_results(message, CALCULATOR_ONLY))
    messages.append({"role": "user", "content": "Stop calculating and give your final answer now."})
    message, finish_reason = llm_call_with_finish_reason(
        messages=messages, max_tokens=max_tokens, thinking=thinking)
    if finish_reason == "length":
        print(f"ask_with_calculator hit max_tokens ({max_tokens}); {len(message.content or '')} chars")
    return message.content or ""


def run_teacher_agent(user_question: str, 
                      mode: str = "lecture", 
                      context: str | None = None,
                      tools: list | None = None) -> dict:
    """A lesson (mode "lecture", "review", "test", "slides") or a raised-hand answer ("interrupt") as
    the model's JSON, plus "sources": the web pages she looked up (set here, never by the model).
    `tools` defaults to all of Net-san's tools; pass CALCULATOR_ONLY when the request already contains
    all the material (e.g. lecture slides), because reading files again only burns context."""
    with web_lookup.collect_sources() as sources, \
         student_memory.note_budget(student_memory.LESSON_OPEN_LIMIT), \
         memory_write_budget():
        answer = _teacher_agent_loop(user_question, mode, context, all_tools() if tools is None else tools)
    answer["sources"] = sources
    return answer


def _has_expected_structure(answer: dict, mode: str, finish_reason: str) -> bool:
    """Checks that a parsed reply actually has the top-level lesson/interrupt shape rather than a
    nested object plucked out of a truncated or malformed response."""
    if mode == "interrupt":
        steps = answer.get("steps")
        return isinstance(steps, list) and (finish_reason != "length" or any(isinstance(step, dict) for step in steps))
    pages = answer.get("pages")
    if not isinstance(pages, list):
        return False
    if finish_reason == "length":
        return any(isinstance(page, dict) and isinstance(page.get("steps"), list) and page["steps"] for page in pages)
    return True


def _teacher_agent_loop(
        user_question: str, 
        mode: str, 
        context: str | None, 
        tools: list) -> dict:
    
    user = user_question if not context else f"{context}\n\nStudent's question: {user_question}"
    messages = [
        {"role": "system", "content": build_system_prompt(mode, can_look_up=WEB_SEARCH_TOOL in tools, 
                                                          request_text=user_question,
                                                          can_open_notes=OPEN_NOTE_TOOL in tools)},
        {"role": "user", "content": user},
    ]
    cut_off_count = 0

    for turn in range(MAX_TURNS):
        message, finish_reason = llm_call_with_finish_reason(messages=messages, tools=tools or None)
        messages.append(tool_call_entry(message))

        if not message.tool_calls:
            try:
                parsed = parse_json(message.content)
                if not _has_expected_structure(parsed, mode, finish_reason):
                    raise json.JSONDecodeError("parsed JSON is missing lesson pages/steps", message.content or "", 0)
                return parsed
            except json.JSONDecodeError as error:
                answer_length = len(message.content or "")
                reasoning_length = len(_reasoning_content(message) or "")
                reasoning_note = f" ({reasoning_length} reasoning chars)" if reasoning_length else ""
                print(f"Turn {turn}: invalid JSON ({error}); {answer_length} chars{reasoning_note}; finish_reason={finish_reason}")
                # Keeping the broken answer would cost thousands of input tokens and anchor the
                # model to the same length, so it is replaced by a one-line note.
                messages[-1] = {"role": "assistant", "content": "[my previous answer was not valid JSON and was discarded]"}
                if finish_reason == "length":
                    budget = SHORTER_BUDGETS[min(cut_off_count, len(SHORTER_BUDGETS) - 1)]
                    cut_off_count += 1
                    retry = (f"Your answer was cut off at the output limit after {answer_length} characters, so it was lost. "
                             f"Write the whole JSON again, much SHORTER: {budget}. Teach the most important ideas well "
                             "and mention the rest in one line of the final recap. Output ONLY the raw JSON object.")
                else:
                    retry = "That was not a complete lesson JSON object with pages and steps. Output ONLY the raw JSON object, complete and valid."
                messages.append({"role": "user", "content": retry})
                continue

        for call in message.tool_calls:
            print(f"Turn {turn}: tool {call.function.name}({call.function.arguments})")
        messages.extend(tool_results(message, tools))

    raise RuntimeError("Agent exceeded max turns without finishing.")


def run_chat(history: list[dict], mood: dict | None = None) -> dict:
    """Casual chat with Net-san. history = [{role: user|assistant, content: str}, ...]
    Returns {reply, expression}, an "image" when she shows a picture, and "sources" when she looked something up."""
    with web_lookup.collect_sources() as sources, \
         student_memory.note_budget(student_memory.CHAT_OPEN_LIMIT), \
         memory_write_budget():
        answer = _chat_loop(history, mood=mood)
    if sources:
        answer["sources"] = sources
    return answer


def _pick_chat_expression(history: list[dict], reply: str) -> str:
    """Tiny JSON-only fallback when a chat model (e.g. deepseek-flash) answers in plain text instead of JSON."""
    allowed = get_available_expressions()
    last_user = next((entry.get("content", "") for entry in reversed(history) if entry.get("role") == "user"), "")
    prompt = (
        "Pick the single best facial expression for Net-san's reply below.\n"
        f"Student said: {last_user[:300]}\n"
        f"Net-san replied: {reply[:400]}\n\n"
        f"Choices:\n{expression_guide()}\n\n"
        f"Output ONLY raw JSON: {{\"expression\": \"one of {json.dumps(allowed)}\"}}"
    )
    try:
        picked = llm_call(messages=[{"role": "user", "content": prompt}], json_mode=True, max_tokens=32, thinking=False)
        parsed = parse_json(picked.content)
        expression = str(parsed.get("expression") or "").strip().lower()
        if expression in allowed:
            return expression
    except Exception:
        pass
    return "casual"


MAX_CHAT_BUBBLES = 3


def _merge_consecutive_roles(history: list[dict]) -> list[dict]:
    """Merge consecutive messages from the same speaker with newlines so providers that require
    strictly alternating user/assistant turns (like Anthropic) accept double- and triple-texted history."""
    merged: list[dict] = []
    for entry in history:
        role = entry.get("role")
        content = str(entry.get("content") or "").strip()
        if not content:
            continue
        if merged and merged[-1]["role"] == role:
            merged[-1]["content"] = merged[-1]["content"] + "\n" + content
        else:
            merged.append({"role": role, "content": content})
    return merged


def _parse_chat_bubbles(answer: dict) -> list[dict]:
    """Extract 1..MAX_CHAT_BUBBLES {text, expression} bubbles from chat JSON.
    Supports both the multi-bubble `messages` array and legacy single `reply` + `expression`."""
    fallback_expression = str(answer.get("expression") or "casual").strip().lower() or "casual"

    raw_messages = answer.get("messages")
    bubbles: list[dict] = []
    if isinstance(raw_messages, list):
        for item in raw_messages:
            if isinstance(item, str):
                text = item.strip()
                expression = fallback_expression
            elif isinstance(item, dict):
                text = str(item.get("text") or item.get("reply") or "").strip()
                expression = str(item.get("expression") or fallback_expression).strip().lower() or fallback_expression
            else:
                continue
            if text:
                bubbles.append({"text": text, "expression": expression})
            if len(bubbles) >= MAX_CHAT_BUBBLES:
                break

    if not bubbles:
        single_reply = str(answer.get("reply") or "").strip()
        if single_reply:
            bubbles.append({"text": single_reply, "expression": fallback_expression})
    return bubbles


def _chat_loop(history: list[dict], mood: dict | None = None) -> dict:
    merged_history = _merge_consecutive_roles(history)
    messages = [{"role": "system", "content": build_chat_prompt(merged_history, mood=mood)}] + merged_history
    retried_empty = False
    for _ in range(MAX_CHAT_TURNS):
        chat_tools = all_tools()
        # Keep json_mode off while tools are attached: DeepSeek's json_object + tools can return empty content.
        message = llm_call(messages=messages, tools=chat_tools)
        if not message.tool_calls:
            raw_content = (message.content or "").strip()
            if not raw_content and not retried_empty:
                retried_empty = True
                message = llm_call(messages=messages, tools=None, json_mode=True)
                raw_content = (message.content or "").strip()
            if raw_content:
                try:
                    answer = parse_json(raw_content)
                    bubbles = _parse_chat_bubbles(answer)
                    if bubbles:
                        joined_reply = "\n".join(bubble["text"] for bubble in bubbles)
                        chat_answer = {
                            "reply": joined_reply,
                            "expression": bubbles[-1]["expression"],
                            "messages": bubbles,
                        }
                        picture = web_images.describe_file(answer.get("image")) if answer.get("image") else None
                        if picture:
                            chat_answer["image"] = picture
                        return chat_answer
                except Exception:
                    pass
                if not raw_content.startswith("{"):
                    picked_expression = _pick_chat_expression(merged_history, raw_content)
                    return {
                        "reply": raw_content,
                        "expression": picked_expression,
                        "messages": [{"text": raw_content, "expression": picked_expression}],
                    }
            return {"reply": "…", "expression": "concerned", "messages": [{"text": "…", "expression": "concerned"}]}
        messages.append(tool_call_entry(message))
        messages.extend(tool_results(message, chat_tools))
    fallback_text = "Ehh, my head is spinning~ can you say that again?"
    return {
        "reply": fallback_text,
        "expression": "concerned",
        "messages": [{"text": fallback_text, "expression": "concerned"}],
    }
