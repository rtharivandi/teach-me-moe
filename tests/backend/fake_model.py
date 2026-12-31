"""
A stand-in for the language model, so the tests run offline, fast and the same every time.

It replaces the two functions in backend/llm.py that reach the real API (`current` for the settings,
`get_client` for the client). Everything above them (the agent loop, tools, prompts, parsing) runs
for real. Each request is recognised by a phrase from its prompt and answered with a fixed reply.
Every request is recorded, so the tests can check that the prompts did not change.
"""
from __future__ import annotations

import json
import os
import threading
from types import SimpleNamespace

from ai import anthropic_messages
from ai import gemini_messages
from visuals import figure_check
from ai import llm
from internet import web_images
from internet import web_lookup

# a picture as the server describes it (web_images), never fetched in tests
CARNOT_PICTURE = {"file": "File:Sadi Carnot.jpeg", "url": "https://upload.wikimedia.org/wikipedia/commons/test/Sadi_Carnot.jpeg",
                  "page": "https://commons.wikimedia.org/wiki/File:Sadi_Carnot.jpeg", "width": 640, "height": 800,
                  "description": "Portrait of Sadi Carnot (1813)", "author": "Louis-Léopold Boilly", "license": "Public domain"}

LECTURE = {
    "subject": "Physics", "chapter": "Thermodynamics", "concept": "Heat Engines",
    "title": "Hot Reservoir, Cold Reservoir",
    "pages": [
        {"page": 1, "title": "The engine's job", "steps": [
            {"expression": "waving", "dialogue": "Today Aiko runs a steam engine and Bunta keeps it cool.",
             "action": "replace", "format": "markdown", "body": "**Heat in → work out → heat dumped**"},
            {"expression": "pointing", "dialogue": "The best possible score is the [[Carnot efficiency]].",
             "action": "append", "format": "latex", "body": "\\eta = 1 - \\frac{T_c}{T_h}",
             "caption": "Carnot limit"},
            {"expression": "determined", "dialogue": "Quick check before we move on!", "action": "append",
             "format": "markdown", "body": "T_h = 600 K, T_c = 300 K",
             "question": {"type": "choice", "prompt": "What is the Carnot efficiency here?",
                          "options": ["50%", "100%", "200%", "25%"], "answer": 0,
                          "hints": [None, "Nothing beats 100%... but can it even reach it?", "Efficiency over 100%?", "Check the ratio again."],
                          "hint": "1 - 300/600", "explanation": "1 - 300/600 = 0.5, so 50%."}},
        ]},
        {"page": 2, "title": "Play with it", "steps": [
            {"expression": "chalk", "dialogue": "Move the cold side and watch the limit change.",
             "action": "replace", "format": "engine", "body": "",
             "engine": {"name": "carnot-limit", "params": {"cold": 300}},
             "challenge": {"prompt": "Reach 75% efficiency", "check": "state.efficiency >= 0.75",
                           "hint": "Make the cold side colder.", "explanation": "1 - 150/600 = 0.75."}},
            {"expression": "happy", "dialogue": "Recap: hotter hot side, colder cold side, better engine.",
             "action": "replace", "format": "markdown", "body": "- hotter $T_h$\n- colder $T_c$"},
            {"expression": "pointing", "dialogue": "And this is Sadi Carnot, who found the limit in 1824.",
             "action": "append", "format": "image", "image": "File:Sadi Carnot.jpeg", "body": "", "caption": "Sadi Carnot"},
        ]},
    ],
    "new_engines": [
        {"name": "carnot-limit", "title": "Carnot limit", "kind": "plot",
         "description": "Efficiency limit as the cold reservoir temperature changes.",
         "params": [{"name": "cold", "label": "Cold side (K)", "type": "number", "min": 50, "max": 590, "step": 10, "default": 300}],
         "state": ["efficiency"]},
    ],
}

TEST_LESSON = {
    "subject": "Physics", "chapter": "Thermodynamics", "concept": "Heat Engines", "title": "Pop Quiz: Heat Engines",
    "pages": [{"page": 1, "title": "Question time", "steps": [
        {"expression": "determined", "dialogue": "First one!", "action": "replace", "format": "markdown", "body": "Engine A",
         "question": {"type": "choice", "prompt": "Which engine is better?", "options": ["Hot 900 K", "Hot 400 K", "Same"],
                      "answer": 0, "hints": [None, "Hotter helps.", "They differ."], "hint": "η = 1 - Tc/Th",
                      "explanation": "A hotter hot side means a higher limit."}},
        {"expression": "pointing", "dialogue": "Look at this diagram.", "action": "append", "format": "engine", "body": "",
         "engine": {"name": "pv-diagram", "params": {}}},
    ]}],
}

SLIDES_LESSON = {
    "subject": "x", "chapter": "y", "concept": "z", "title": "Entropy From Your Slides",
    "pages": [{"page": 1, "title": "Slide 2", "steps": [
        {"expression": "relaxed", "dialogue": "Your slides say entropy never decreases in an isolated system.",
         "action": "replace", "format": "markdown", "body": "ΔS ≥ 0", "caption": "Slide 2 · second law"}]}],
}

DETOUR = {"title": "Why not 100%", "steps": [
    {"expression": "thinking", "dialogue": "Because some heat must always go to the cold side.",
     "action": "append", "format": "markdown", "body": "Q_c > 0"}]}

ENGINE_CODE = """LIBRARIES: none
```js
function createEngine(root, params, kit) {
  const label = kit.label('');
  return {
    update(current) { label.set('efficiency: ' + kit.format(1 - current.cold / 600, 2)); },
    state() { return { efficiency: 1 - params.cold / 600 }; },
  };
}
```"""

SLIDES_PLAN = {
    "deck_title": "Lecture 4: Entropy", "language": "English", "subject": "Physics",
    "chapters": [{"name": "Thermodynamics", "concepts": [
        {"name": "Entropy", "summary": "What entropy is and why it grows",
         "sections": [{"title": "4.1 Entropy", "slides": [2, 3]}]}]}],
    "skipped": [{"title": "Title page", "slides": [1, 1], "reason": "no content"}],
}

# (phrase found in the request, kind, reply). The first match wins, so more specific phrases come first.
ONE_SHOT_REPLIES = [
    ("Reply with just: ok", "config-test", "ok"),
    ("You are the careful co-teacher", "review", json.dumps({"fixes": [{"step": 0, "dialogue": "Today Aiko runs a steam engine, and Bunta keeps it cool."}]})),
    ("You are the illustrator", "illustrations", json.dumps({"drawings": [
        {"index": 0, "caption": "Engine sketch", "body": "<svg viewBox='0 0 480 270' xmlns='http://www.w3.org/2000/svg'><rect width='40' height='40'/></svg>"}]})),
    ("You are choosing real pictures", "pictures-plan", json.dumps({"pictures": [
        {"index": 0, "query": "Sadi Carnot", "caption": "Sadi Carnot, who found the limit",
         "dialogue": "Meet Sadi Carnot, the young engineer behind today's limit!"}]})),
    ("real pictures were searched for some spots", "pictures-choose", json.dumps({"chosen": [{"spot": 1, "file": "File:Sadi Carnot.jpeg"}]})),
    ("never declared it", "declare-engine", json.dumps({"name": "pv-diagram", "title": "PV diagram", "kind": "plot",
                                                        "description": "Pressure against volume.", "params": [], "state": []})),
    ("Improve this interactive teaching engine", "improve-engine", ENGINE_CODE),
    ("This interactive teaching engine crashed", "repair-engine", ENGINE_CODE),
    ("You write small, reusable interactive teaching simulations", "build-engine", ENGINE_CODE),
    ("finishing a lesson. Write ONE open final question", "final-question", json.dumps({
        "ask": "Your turn: explain it in your own words!", "prompt": "Why can no engine between 300 K and 600 K reach 60% efficiency?",
        "answer": "The Carnot limit is 50%.", "scheme": [{"point": "Uses the Carnot limit", "marks": 4},
                                                         {"point": "Computes 50%", "marks": 3},
                                                         {"point": "Concludes 60% is impossible", "marks": 3}]})),
    ("marking a student's typed answer", "grade", json.dumps({
        "solution": "1 - 300/600 = 0.5 < 0.6.",
        "points": [{"index": 0, "verdict": "met", "reason": "Names Carnot."},
                   {"index": 1, "verdict": "partly", "reason": "Ratio right, no percentage."},
                   {"index": 2, "verdict": "not", "reason": "No conclusion."}],
        "incorrect": [], "feedback": "You found the limit; now say why 60% is out of reach.", "expression": "concerned"})),
    ("Write the TL;DR review notes", "notes", "## The big idea\nA heat engine turns some heat into work.\n\n## Key ideas\n- $\\eta \\le 1 - T_c/T_h$"),
    ("planning lessons from a student's lecture slides", "slides-plan", json.dumps(SLIDES_PLAN)),
    ("clicked the term", "keyword", "The highest efficiency any engine between two temperatures can reach."),
    ("helping a student review a flashcard", "card-explain", json.dumps({"reply": "Think of it like a waterfall.", "expression": "relaxed"})),
    ("turning study material from", "make-cards", json.dumps({"cards": [
        {"front": "What is the Carnot efficiency limit?", "back": "η = 1 - T_c / T_h, using temperatures in Kelvin."},
        {"front": "Why can no engine between 300 K and 600 K reach 60%?", "back": "Its Carnot ceiling is 1 - 300/600 = 50%, so 60% is impossible."}]})),
    ("redrawing ONE chalkboard SVG figure", "redraw-figure", json.dumps({
        "svg": "<svg viewBox='0 0 480 270' xmlns='http://www.w3.org/2000/svg'><rect x='40' y='40' width='120' height='60' fill='none' stroke='#ffe58a'/><text x='60' y='75' fill='#f7f7ef'>Redrawn</text></svg>"})),
]


def _message(content: str = "", tool_calls: list | None = None):
    return SimpleNamespace(content=content, tool_calls=tool_calls or None)


def _tool_call(call_id: str, name: str, arguments: dict):
    return SimpleNamespace(id=call_id, type="function",
                           function=SimpleNamespace(name=name, arguments=json.dumps(arguments)))


def _has_tool_results(messages: list) -> bool:
    return any(message.get("role") == "tool" for message in messages)


class FakeModel:
    def __init__(self):
        self.calls = []
        self._lock = threading.Lock()

    # ---- what llm.py sees
    def settings(self) -> dict:
        provider = os.environ.get("PROVIDER", "custom")  # what Settings saved (in the sandbox's own .env.secret)
        return {"api_key": "test-key", "base_url": "https://example.invalid/v1", "model": "fake-model",
                "max_tokens": 8192, "reasoning_effort": "", "thinking": False, "provider": provider}

    def anthropic_call(self, settings, messages, tools, max_tokens, thinking=None):
        """The "Anthropic" provider in tests: answered by this fake too, never by the real API."""
        response = self.create(messages=messages, tools=tools or [], max_tokens=max_tokens)
        return response.choices[0].message, response.choices[0].finish_reason

    def gemini_call(self, settings, messages, tools, json_mode=False, max_tokens=None, thinking=None):
        """The "Gemini" provider in tests: answered by this fake too, never by the real API."""
        extra = {"response_format": {"type": "json_object"}} if json_mode else {}
        response = self.create(messages=messages, tools=tools or [], max_tokens=max_tokens, **extra)
        return response.choices[0].message, response.choices[0].finish_reason

    def client(self):
        return SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=self.create)))

    def install(self) -> None:
        llm.current = self.settings
        llm.get_client = self.client
        anthropic_messages.call = self.anthropic_call
        gemini_messages.call = self.gemini_call
        # never the real settings, keys or network: the provider settings are made up too
        llm.key_for = lambda provider: "test-key-1234" if provider == "custom" else ""
        llm.model_for = lambda provider: f"{provider}-test-model"
        llm.base_url_for = lambda provider: "https://example.invalid/v1" if provider == "custom" else ""
        # looking things up: canned pages, never the network
        web_lookup.run_search = lambda query: [{"title": "Carnot cycle", "url": "https://example.org/wiki/Carnot_cycle",
                                                "text": f"(fake result for: {query}) The Carnot efficiency is 1 - Tc/Th."}]
        web_lookup.fetch_page = lambda url: ("A fake page", f"The text of {url}.")
        web_images.search_images = lambda query: [CARNOT_PICTURE]
        web_images._image_info = lambda titles: [CARNOT_PICTURE] if "File:Sadi Carnot.jpeg" in titles else []
        # the visual check: a made-up picture instead of Chrome, one figure at a time (a fixed order)
        figure_check.render_figure = lambda svg: b"fake-png:" + svg.encode()[:40]
        figure_check.PARALLEL_FIGURES = 1
        llm.available_models = lambda provider: {"models": [{"id": f"{provider}-test-model", "name": "Test model"}],
                                                 "live": True, "note": ""}

    # ---- answering
    def create(self, **request):
        kind, message = self.answer(request["messages"])
        with self._lock:
            self.calls.append({"kind": kind, "messages": request["messages"],
                               "tools": [tool["function"]["name"] for tool in request.get("tools") or []],
                               "json_mode": "response_format" in request, "max_tokens": request.get("max_tokens")})
        return SimpleNamespace(choices=[SimpleNamespace(message=message, finish_reason="stop")])

    def answer(self, messages: list):
        system = messages[0]["content"] if messages[0]["role"] == "system" else ""
        first_user = next(message["content"] for message in messages if message["role"] == "user")
        if isinstance(first_user, list):  # text and a picture: the figure check
            first_user = " ".join(part.get("text", "") for part in first_user if part.get("type") == "text")
        if "You check one figure on a teacher's blackboard" in first_user:
            return self._figure_check(first_user)
        if "outside of class" in system:
            return self._chat(messages)
        if system:
            return self._lesson(system, messages)
        for phrase, kind, reply in ONE_SHOT_REPLIES:
            if phrase in first_user:
                return kind, _message(reply)
        raise AssertionError("The fake model got a request it does not know:\n" + first_user[:300])

    def _figure_check(self, prompt: str):
        """The illustrator's square is drawn too close to the edge: moved once, then accepted."""
        if "<rect width='40' height='40'/>" in prompt:
            return "figure-check", _message(json.dumps({"ok": False, "problems": ["the square touches the edge"],
                                                        "svg": "<svg viewBox='0 0 480 270' xmlns='http://www.w3.org/2000/svg'><rect x='20' y='20' width='40' height='40'/></svg>"}))
        return "figure-check", _message(json.dumps({"ok": True}))

    def _chat(self, messages: list):
        if not _has_tool_results(messages):
            return "chat", _message(tool_calls=[_tool_call("call_name", "remember_about_student", {"fact": "name", "value": "Mika"}),
                                                _tool_call("call_age", "remember_about_student", {"fact": "age", "value": "21"}),
                                                _tool_call("call_search", "web_search", {"query": "Carnot efficiency"})])
        return "chat", _message(json.dumps({"reply": "Nice to meet you, Mika! Ready to learn?", "expression": "waving",
                                            "image": "File:Sadi Carnot.jpeg"}))

    def _lesson(self, system: str, messages: list):
        if "mid-lecture question" in system:
            return "interrupt", _message(json.dumps(DETOUR))
        if "This Is a TEST" in system:
            return "test-lesson", _message(json.dumps(TEST_LESSON))
        if "Built From the Student's Lecture Slides" in system:
            return "slides-lesson", _message(json.dumps(SLIDES_LESSON))
        if not _has_tool_results(messages):  # the first turn uses a tool, to exercise the agent loop
            return "lesson", _message(tool_calls=[_tool_call("call_calc", "calculate", {"lines": ["1 - 300/600"]}),
                                                  _tool_call("call_read", "read_web_page", {"url": "https://example.org/carnot"}),
                                                  _tool_call("call_picture", "find_image", {"query": "Sadi Carnot"})])
        return "lesson", _message(json.dumps(LECTURE))
