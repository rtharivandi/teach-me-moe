"""
Net-san writing the code of engines (interactive JavaScript pictures): a new one she declared in a
lesson, a repair after it crashed in the browser, an improvement the student asked for, and the
declaration of one a lesson used without declaring. Prompts: prompt_texts/engine_*.md and
declare_engine.md. Storing and checking engines: engines.py. Running them: frontend/js/engines.js.
"""
from __future__ import annotations

import json
import re

from ai.agent import parse_json
from ai.llm import llm_call
from core.prompt_text import prompt_text

ENGINE_MAX_TOKENS = 6000


def parse_engine_answer(text: str) -> dict:
    """{"code", "libraries"} from an answer in the format of prompt_texts/engine_output_format.md."""
    text = text or ""
    libraries_line = re.search(r"^\s*LIBRARIES:\s*(.*)$", text, flags=re.MULTILINE)
    libraries = []
    if libraries_line and libraries_line.group(1).strip().lower() not in ("", "none"):
        libraries = [url.strip() for url in libraries_line.group(1).split(",") if url.strip()]
    fenced = re.search(r"```(?:js|javascript)?\s*\n(.*?)```", text, flags=re.DOTALL)
    code = fenced.group(1) if fenced else text[text.find("function createEngine"):]
    if "createEngine" not in code:
        raise ValueError("The engine code does not define createEngine.")
    return {"code": code.strip(), "libraries": libraries}


def engine_description(spec: dict) -> str:
    return (f'Engine "{spec["name"]}" ({spec.get("kind", "plot")}): {spec.get("title", "")}\n'
            f'What it shows: {spec.get("description", "")}\n'
            f'Params (the controls): {json.dumps(spec.get("schema") or [], ensure_ascii=False)}\n'
            f'state() must return at least: {json.dumps(spec.get("state") or [])}')


def _write_code(prompt: str) -> dict:
    message = llm_call(messages=[{"role": "user", "content": prompt}], max_tokens=ENGINE_MAX_TOKENS)
    return parse_engine_answer(message.content)


def build_engine(spec: dict) -> dict:
    """Writes the code for a new engine Net-san declared in a lesson. Returns {"code", "libraries"}."""
    return _write_code(prompt_text("engine_build", engine=engine_description(spec), contract=prompt_text("engine_contract"),
                                   output_format=prompt_text("engine_output_format")))


def repair_engine(engine: dict, error_message: str) -> dict:
    """Fixes an engine that threw an error in the browser. Same params and behaviour."""
    cleaned_error = str(error_message or "").replace("<<<", "").replace(">>>", "")[:1500]
    return _write_code(prompt_text("engine_repair", engine=engine_description(engine), code=engine["code"],
                                   libraries=", ".join(engine.get("libraries") or []) or "none", error=cleaned_error,
                                   contract=prompt_text("engine_contract"), output_format=prompt_text("engine_output_format")))


def improve_engine(engine: dict, feedback: str) -> dict:
    """Rewrites an engine following the student's feedback. Existing param names keep working."""
    return _write_code(prompt_text("engine_improve", engine=engine_description(engine), code=engine["code"],
                                   feedback=feedback[:1000], contract=prompt_text("engine_contract"),
                                   output_format=prompt_text("engine_output_format")))


def declare_missing_engine(name: str, uses: list[str]) -> dict | None:
    """Net-san used engine `name` in a step without declaring it. Ask her once for the declaration."""
    prompt = prompt_text("declare_engine", name=name, uses=json.dumps(uses[:4], ensure_ascii=False))
    try:
        return parse_json(llm_call(messages=[{"role": "user", "content": prompt}], json_mode=True, max_tokens=1200, thinking=False).content)
    except Exception as error:
        print(f"Could not get a declaration for engine {name}: {error}")
        return None
