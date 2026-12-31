"""Exercise library and generation failures on disposable data, without model requests."""
from __future__ import annotations

import os
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

from . import sandbox
from core import files, paths
from lessons import lesson_requests, session_store
from materials import library, search


class Reliability(unittest.TestCase):
    def setUp(self):
        root = sandbox.start()
        self.addCleanup(sandbox.stop, root)
        from routes import lessons
        self.routes = lessons
        self.first = "1700000000000"
        self.second = "1700000000001"
        self.save(self.first, "Entropy")
        self.place = library.file_lesson(self.first, "Physics", "Heat", "Gas")

    def save(self, identifier, title):
        lecture = dict(subject="Physics", chapter="Heat", concept="Gas", title=title, pages=[])
        library.write_session(dict(id=identifier, lecture=lecture))

    def study(self, mode="test", chapter=None):
        return self.routes.study(self.routes.StudyRequest(mode=mode, chapter_ids=[chapter or self.place["chapter_id"]]))

    def test_material_tracks_moves(self):
        library.save_notes(self.place["concept_id"], "Fresh summary", [self.first])
        with patch.object(self.routes, "generate_lecture", side_effect=lambda *args, **kwargs: {}) as generate:
            self.study()
            self.assertIn("Fresh summary", generate.call_args.args[0])
            self.save(self.second, "Kinetics")
            for mode in ("review", "test"):
                self.study(mode)
                self.assertIn("Kinetics", generate.call_args.args[0])
            destination = library.create_concept("Motion", chapter_name="Forces", subject_name="Physics")
            library.save_notes(self.place["concept_id"], "Kinetics", [self.first, self.second])
            library.move_lesson(self.second, destination["concept_id"])
            for mode in ("review", "test"):
                self.study(mode)
                self.assertNotIn("Kinetics", generate.call_args.args[0])
                self.study(mode, destination["chapter_id"])
                self.assertIn("Kinetics", generate.call_args.args[0])

    def test_rename_during_study(self):
        def rename(*args, **kwargs):
            library.rename_subject(self.place["subject_id"], "Thermal physics")
            return {}
        with patch.object(self.routes, "generate_lecture", rename):
            result = self.study()
        for attempt in range(2):
            subjects = library.load_library()["subjects"]
            self.assertEqual([(item["name"], item["studies"]) for item in subjects],
                             [("Thermal physics", [result["id"]])])

    def test_removed_subject(self):
        def remove(*args, **kwargs):
            library.remove_session(self.first)
            return {}
        with patch.object(self.routes, "generate_lecture", remove), self.assertRaises(library.LibraryError):
            self.study()
        self.assertEqual(library.saved_session_ids(), [])

    def test_same_millisecond(self):
        def create(title):
            with library.LIBRARY_LOCK:
                identifier = session_store.new_session_id()
                self.save(identifier, title)
                return identifier
        with patch("time.time", return_value=1700000000), patch.object(files, "_last_identifier", 0), \
                ThreadPoolExecutor(max_workers=2) as pool:
            identifiers = list(pool.map(create, ["Ice", "Steam"]))
        self.assertEqual(len(set(identifiers + [self.first])), 3)
        self.assertEqual([library.read_session(identifier)["lecture"]["title"] for identifier in identifiers],
                         ["Ice", "Steam"])

    def test_failed_replace(self):
        with patch.object(Path, "replace", side_effect=OSError("disk full")), self.assertRaises(OSError):
            library.rename_lesson(self.first, "Lost")
        self.assertEqual(library.read_session(self.first)["lecture"]["title"], "Entropy")
        self.assertEqual(list(paths.SESSIONS_DIR.iterdir()), [library.session_path(self.first)])

    def test_budget(self):
        concepts = [dict(name=str(index), notes="Z" * 1200, lessons=[]) for index in range(30)]
        chapters = [dict(name="First", concepts=concepts[:-1]), dict(name="Last", concepts=concepts[-1:])]
        prompt = lesson_requests.study_request("test", "Science", chapters)
        self.assertEqual(prompt.count("Z"), 12000)
        self.assertIn("### Concept: 29\nZZ", prompt)
        records = [dict(lecture=dict(title="A" * 2000, pages=[])) for index in range(40)]
        material = lesson_requests.concept_material(dict(notes="", lessons=records), 12000)
        self.assertLessEqual(len(material), 12000)
        self.assertEqual(material.count("Title:"), 40)

    def test_cache_switch(self):
        for name in ("Entropy", "Kinetics"):
            paths.use_memory_dir(paths.MEMORY_DIR / name)
            self.save(self.first, name)
            location = library.session_path(self.first)
            os.utime(location, (1700000000, 1700000000))
            self.assertEqual(session_store.summary(location)["title"], name)
            self.assertIn(self.first, search.search_library(name)["lessons"])

    def test_mixed_material(self):
        concepts = [dict(name="Tiny", notes="tiny", lessons=[]),
                    dict(name="Slides", notes="", lessons=[], slides="Z" * 20000),
                    dict(name="Record", notes="", lessons=[library.read_session(self.first)])]
        prompt = lesson_requests.study_request("review", "Science", [dict(name="Mixed", concepts=concepts)])
        self.assertIn("Entropy", prompt)
        self.assertGreater(prompt.count("Z"), 11000)
        with self.assertRaises(lesson_requests.SelectionTooLarge):
            lesson_requests.study_request("test", "Science", [dict(name="Large", concepts=[concepts[1]] * 150)])

    def test_import_does_not_block(self):
        import asyncio
        import threading
        from fastapi import Request
        from routes import slide_decks, library_notes

        started = threading.Event()
        release = threading.Event()

        def slow_upload(*args):
            started.set()
            release.wait(3)
            return dict(id="sample", filename="sample.pdf", slides=[])

        async def receive():
            return dict(type="http.request", body=b"sample")

        async def measure():
            request = Request(dict(type="http", headers=[]), receive)
            pending = asyncio.create_task(slide_decks.upload_slides(request))
            try:
                self.assertTrue(await asyncio.to_thread(started.wait, 2))
                await asyncio.to_thread(library_notes.get_library)
                self.assertFalse(pending.done())
            finally:
                release.set()
                await pending

        with patch.object(slide_decks.slides, "create_upload", slow_upload):
            asyncio.run(measure())

    def test_upload_limit_without_length(self):
        import asyncio
        from fastapi import Request, HTTPException
        from materials import uploads

        chunks = iter([b"123", b"456"])

        async def receive():
            return dict(type="http.request", body=next(chunks), more_body=True)

        request = Request(dict(type="http", headers=[]), receive)
        with self.assertRaises(HTTPException) as failure:
            asyncio.run(uploads.process(request, 5, "sample.pdf", self.fail))
        self.assertEqual(failure.exception.status_code, 413)


class Recovery(unittest.TestCase):
    def setUp(self):
        root = sandbox.start()
        self.addCleanup(sandbox.stop, root)
        from fastapi.testclient import TestClient
        from .fake_model import FakeModel
        import server
        FakeModel().install()
        self.client = TestClient(server.app, base_url="http://localhost")

    def last_event(self, path, body=None):
        import json
        response = self.client.post(path, json=body)
        events = [json.loads(line[5:]) for line in response.text.splitlines() if line.startswith("data:")]
        return events[-1]

    def pending(self):
        return self.client.get("/api/generations").json()

    def test_resume_at_review_and_after_commit(self):
        from lessons import lesson_pipeline, checkpoints
        with patch.object(lesson_pipeline, "review_lecture", side_effect=RuntimeError("pause")):
            failure = self.last_event("/api/lecture?stream=1", {"topic": "Entropy"})
        self.assertEqual(failure["type"], "error")
        saved, = self.pending()
        self.assertEqual(saved["stage"], "reviewing")
        path = "/api/generations/" + saved["id"]
        with patch.object(lesson_pipeline, "run_teacher_agent", side_effect=AssertionError("repeated draft")), \
                patch.object(checkpoints.Checkpoint, "finish", side_effect=OSError("restart")), self.assertLogs(level="ERROR"):
            self.assertEqual(self.last_event(path + "/resume")["type"], "error")
        self.assertEqual(self.pending()[0]["stage"], "saving")
        with patch.object(lesson_pipeline, "run_teacher_agent", side_effect=AssertionError("repeated draft")):
            result = self.last_event(path + "/resume")
            repeated = self.last_event(path + "/resume")
        self.assertEqual(result["record"]["id"], repeated["record"]["id"])
        self.assertEqual(library.saved_session_ids(), [result["record"]["id"]])
        self.assertEqual(self.client.delete(path).status_code, 200)
        self.assertEqual(self.pending(), [])
        self.assertEqual(self.client.post(path + "/resume").status_code, 404)

    def test_two_streams_share_one_worker(self):
        import threading
        from lessons import lesson_pipeline
        entered = threading.Event()
        release = threading.Event()
        original = lesson_pipeline.run_teacher_agent

        def pause(*arguments, **options):
            entered.set()
            release.wait(5)
            return original(*arguments, **options)

        with patch.object(lesson_pipeline, "run_teacher_agent", side_effect=pause) as draft, \
                ThreadPoolExecutor(max_workers=2) as pool:
            first = pool.submit(self.last_event, "/api/lecture?stream=1", {"topic": "Entropy"})
            self.assertTrue(entered.wait(3))
            job, = self.pending()
            self.assertTrue(job["running"])
            path = "/api/generations/" + job["id"]
            self.assertEqual(self.client.delete(path).status_code, 409)
            second = pool.submit(self.last_event, path + "/resume")
            release.set()
            self.assertEqual(first.result()["record"]["id"], second.result()["record"]["id"])
            self.assertEqual(draft.call_count, 1)

    def test_slide_and_study_recovery(self):
        from lessons import lesson_pipeline
        upload = self.client.post("/api/slides", content=(sandbox.FIXTURES / "slides.html").read_bytes(),
                                  headers={"x-filename": "entropy.html"}).json()
        path = "/api/slides/" + upload["id"]
        plan = self.client.post(path + "/plan", json={}).json()["plan"]
        self.client.post(path + "/approve", json={"plan": plan, "subject_name": "Physics"})
        tree = library.load_library()
        subject = tree["subjects"][0]
        chapter = subject["chapters"][0]
        concept = chapter["concepts"][0]
        for endpoint, body in [
            ("/api/concepts/" + concept["id"] + "/build", {}),
            ("/api/study", {"mode": "test", "chapter_ids": [chapter["id"]]}),
            ("/api/study", {"mode": "review", "chapter_ids": [chapter["id"]]}),
        ]:
            with patch.object(lesson_pipeline, "_illustrate", side_effect=RuntimeError("pause")):
                self.assertEqual(self.last_event(endpoint + "?stream=1", body)["type"], "error")
            saved, = self.pending()
            self.assertEqual(saved["stage"], "visuals")
            job = "/api/generations/" + saved["id"]
            with patch.object(lesson_pipeline, "_review", side_effect=AssertionError("repeated review")):
                result = self.last_event(job + "/resume")
            self.assertEqual(result["type"], "done")
            self.assertEqual(result["record"]["filing"]["subject_id"], subject["id"])
            self.assertEqual(self.client.delete(job).status_code, 200)
        self.assertEqual(len(library.saved_session_ids()), 3)
        library.library_file().unlink()
        recovered = library.load_library()["subjects"]
        self.assertEqual(sum(len(item["studies"]) for item in recovered), 2)
