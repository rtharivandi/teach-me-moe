"""
One scripted walk through the whole app against the fake model: lessons, raised hands, final
questions, notes, the library, tests, slides, chat, flashcards, engines and some error cases.

`run()` returns, for every step, the request, the response (status + JSON) and every prompt the
model received during that step. Ids, timestamps and dates are replaced by placeholders, so two
runs can be compared exactly: test_scenario.py compares a run with golden/scenario.json.
"""
from __future__ import annotations

import json
import random
import re

from . import sandbox

ID_PATTERN = re.compile(r"(?<![0-9A-Za-z])([a-z]?)(1[0-9]{12})(?![0-9])")
DATE_PATTERN = re.compile(r"\b20[0-9]{2}-[01][0-9]-[0-3][0-9]\b")


class Normalizer:
    """Replaces what differs between runs (ids, times, dates, the temp folder) with placeholders."""

    def __init__(self, memory_dir):
        self.ids = {}
        self.memory_dir = str(memory_dir)

    def _id(self, match) -> str:
        number = match.group(2)
        if number not in self.ids:
            self.ids[number] = len(self.ids) + 1
        return f"{match.group(1)}<id {self.ids[number]}>"

    def _tutor_id(self, match) -> str:
        token = match.group(1)
        if token not in self.ids:
            self.ids[token] = len(self.ids) + 1
        return f"t<id {self.ids[token]}>"

    def text(self, value: str) -> str:
        value = value.replace(self.memory_dir, "<memory>")
        value = ID_PATTERN.sub(self._id, value)
        return DATE_PATTERN.sub("<date>", value)

    def __call__(self, value):
        if isinstance(value, dict):
            return {self.text(key): self(item) for key, item in value.items()}
        if isinstance(value, list):
            return [self(item) for item in value]
        if isinstance(value, (int, float)) and not isinstance(value, bool) and value > 1e9:
            return "<time>"
        if isinstance(value, str):
            return self.text(value)
        return value


def run() -> list:
    memory_dir = sandbox.start()
    random.seed(20261207)  # the question options are shuffled
    from fastapi.testclient import TestClient
    from .fake_model import FakeModel
    import server

    model = FakeModel()
    model.install()
    client = TestClient(server.app, base_url="http://localhost")
    normalize = Normalizer(memory_dir)
    steps = []

    def call(name, method, url, body=None, raw=None, headers=None):
        calls_before = len(model.calls)
        if raw is not None:
            response = client.request(method, url, content=raw, headers=headers or {})
        else:
            response = client.request(method, url, json=body)
        try:
            payload = response.json()
        except ValueError:
            payload = response.text[:200]
        prompts = model.calls[calls_before:]
        # requests made from several threads at once can arrive in any order
        prompts = sorted(prompts, key=lambda entry: json.dumps(entry, sort_keys=True))
        steps.append(normalize({"step": name, "request": f"{method} {url}", "body": body, "status": response.status_code,
                                "response": payload, "model_calls": prompts}))
        return payload

    try:
        # ---- an empty app
        call("empty library", "GET", "/api/library")
        call("lines", "GET", "/api/lines")
        call("sprites", "GET", "/api/sprites")
        call("config", "GET", "/api/config")
        call("no student facts yet", "GET", "/api/student")

        # ---- a lesson: agent loop with a tool call, review fixes, a new engine, illustrations, notes
        lesson = call("new lesson", "POST", "/api/lecture", {"topic": "How do heat engines work?"})
        session_id = lesson["id"]
        call("sessions list", "GET", "/api/sessions")
        record = call("open lesson", "GET", f"/api/sessions/{session_id}")
        library_tree = call("library after lesson", "GET", "/api/library")
        chapter = library_tree["subjects"][0]["chapters"][0]
        concept_id = chapter["concepts"][0]["id"]
        first_step = record["lecture"]["pages"][0]["steps"][0]

        # ---- raised hand, keyword card, final question
        call("raise hand", "POST", "/api/interrupt", {"session_id": session_id, "after_id": first_step.get("id", "1.1"),
                                                      "question": "Why can't it reach 100%?", "context": "Page 1"})
        call("keyword card", "POST", "/api/keyword", {"term": "Carnot efficiency", "subject": "Physics", "sentence": "The best possible score."})
        call("keyword card again (cached)", "POST", "/api/keyword", {"term": "Carnot efficiency", "subject": "Physics", "sentence": "x"})
        question = call("final question", "POST", f"/api/sessions/{session_id}/final", {})
        call("grade answer", "POST", f"/api/sessions/{session_id}/final/grade", {"question_id": question["id"], "latest_id": question["latest_id"],
                                                                                 "answer": "The Carnot limit is 1 - 300/600."})
        call("check one point", "POST", f"/api/sessions/{session_id}/final/practice", {
            "question_id": question["id"], "latest_id": question["id"], "point_index": 2,
            "answer": "60% exceeds the 50% limit.",
        })
        call("practice shelf", "GET", "/api/sessions")
        call("another final question", "POST", f"/api/sessions/{session_id}/final", {"fresh": True})
        call("lesson with detour and finals", "GET", f"/api/sessions/{session_id}")

        # ---- notes
        call("chapter notes", "GET", f"/api/chapters/{chapter['id']}/notes")
        call("rewrite notes", "POST", f"/api/concepts/{concept_id}/notes")

        # ---- library editing
        new_concept = call("new concept", "POST", "/api/library/concepts", {"name": "Refrigerators", "chapter_id": chapter["id"]})
        call("rename concept", "POST", "/api/library/rename", {"kind": "concept", "id": concept_id, "name": "Heat Engines 101"})
        call("rename chapter", "POST", "/api/library/rename", {"kind": "chapter", "id": chapter["id"], "name": "Thermo"})
        call("change subject icon", "POST", "/api/library/subject-icon", {"id": library_tree["subjects"][0]["id"], "icon": "graph"})
        tree = call("library after edits", "GET", "/api/library")
        fridge_id = next(item["id"] for item in tree["subjects"][0]["chapters"][0]["concepts"] if item["name"] == "Refrigerators")
        call("move lesson", "POST", "/api/library/move", {"kind": "lesson", "id": session_id, "to": fridge_id})
        call("move concept to new chapter", "POST", "/api/library/move",
             {"kind": "concept", "id": fridge_id, "new_chapter": "Cooling", "subject_name": "Physics"})
        after_moves = call("library after moves", "GET", "/api/library")
        cooling_chapter = after_moves["subjects"][0]["chapters"][0]

        # ---- Test me (a lesson that uses an engine it never declared)
        test = call("test me", "POST", "/api/study", {"mode": "test", "chapter_ids": [cooling_chapter["id"]]})

        # ---- slides: upload, plan, approve, build the concept
        deck = (sandbox.FIXTURES / "slides.html").read_bytes()
        upload = call("upload slides", "POST", "/api/slides", raw=deck, headers={"x-filename": "entropy.html"})
        call("open upload", "GET", f"/api/slides/{upload['id']}")
        plan = call("plan slides", "POST", f"/api/slides/{upload['id']}/plan", {})
        call("approve plan", "POST", f"/api/slides/{upload['id']}/approve", {"plan": plan["plan"], "subject_name": "Physics"})
        tree = call("library after slides", "GET", "/api/library")
        entropy_id = next(concept["id"] for subject in tree["subjects"] for chapter_entry in subject["chapters"]
                          for concept in chapter_entry["concepts"] if concept["name"] == "Entropy")
        call("build concept from slides", "POST", f"/api/concepts/{entropy_id}/build")

        # ---- chat with remembering facts
        call("chat", "POST", "/api/chat", {"messages": [{"role": "user", "content": "Hi! I'm Mika, 21."}]})
        call("student facts", "GET", "/api/student")
        call("set name in settings", "POST", "/api/student/name", {"value": "Mika-chan"})
        call("forget age", "DELETE", "/api/student/age")

        # ---- flashcards
        cards = (sandbox.FIXTURES / "cards.txt").read_bytes()
        deck_info = call("import cards", "POST", "/api/anki/import", raw=cards, headers={"x-filename": "heat.txt"})
        call("deck list", "GET", "/api/anki")
        deck_record = call("open deck", "GET", f"/api/anki/{deck_info['id']}")
        call("explain card", "POST", "/api/anki/explain", {"set_id": deck_info["id"], "card_id": deck_record["cards"][0]["id"], "question": "Why?"})
        call("delete deck", "DELETE", f"/api/anki/{deck_info['id']}")

        # ---- engines
        call("engines", "GET", "/api/engines")
        call("improve engine", "POST", "/api/engines/carnot-limit/improve", {"feedback": "Show the number bigger."})
        call("repair engine", "POST", "/api/engines/carnot-limit/repair", {"error": "TypeError: x is undefined"})
        call("delete engine", "DELETE", "/api/engines/pv-diagram")


        # ---- settings and clean-up
        call("test connection", "POST", "/api/config/test")
        call("delete test session", "DELETE", f"/api/sessions/{test['id']}")
        call("delete concept with a lesson (refused)", "DELETE", f"/api/library/concepts/{new_concept['concept_id']}")
        empty = call("new empty concept", "POST", "/api/library/concepts", {"name": "Scratch", "chapter_id": cooling_chapter["id"]})
        call("delete empty concept", "DELETE", f"/api/library/concepts/{empty['concept_id']}")
        call("final library", "GET", "/api/library")

        # ---- the organiser creates a subject and its first chapter in one request
        call("notebook subject", "POST", "/api/library/concepts", {
            "subject_name": "Astronomy", "chapter_name": "Stars", "name": "Stars",
        })
        call("notebook subject list", "GET", "/api/library")

        # A normal, completed non-streaming request leaves no recovery prompt.
        call("pending lesson generation", "GET", "/api/generations")

        # ---- errors
        call("missing session", "GET", "/api/sessions/1999999999999")
        call("empty topic", "POST", "/api/lecture", {"topic": ""})
        call("bad move", "POST", "/api/library/move", {"kind": "planet", "id": "x"})
    finally:
        sandbox.stop(memory_dir)
    return steps
