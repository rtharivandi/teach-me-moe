"""Small, fast tests for the pure helpers: the calculator, stars, Net-san's lines file, slides, names."""
from __future__ import annotations

import unittest

from . import sandbox  # noqa: F401  (puts backend/ on the import path)

from ai import calculator
from lessons import finals
from materials import library
from materials import slides


class Calculator(unittest.TestCase):
    def test_arithmetic_and_variables(self):
        self.assertEqual(calculator.calculate(["x = 3", "x**2 + 1"]), ["x = 3", "x**2 + 1 = 10"])

    def test_statistics_helpers(self):
        self.assertEqual(calculator.calculate(["normal_cdf(0)"]), ["normal_cdf(0) = 0.5"])

    def test_refuses_anything_but_maths(self):
        result = calculator.calculate(['__import__("os")'])[0]
        self.assertIn("ERROR: not allowed", result)

    def test_refuses_huge_numbers(self):
        self.assertIn("ERROR", calculator.calculate(["10**10**10"])[0])


class Finals(unittest.TestCase):
    def test_stars_from_marks(self):
        self.assertEqual([finals.stars_from_marks(marks, 10) for marks in (10, 9, 7, 5, 2.5, 0)], [5, 5, 4, 3, 2, 1])

    def test_only_first_attempts_count(self):
        record = {"finals": [{"id": "f1", "prompt": "Why?", "attempts": []}]}
        finals.record_attempt(record, "first try", {"score": 2})
        finals.record_attempt(record, "practice", {"score": 5})
        self.assertEqual(finals.best_score(record), 2)

    def test_answers_stay_hidden(self):
        final = {"id": "f1", "prompt": "Why?", "answer": "secret", "scheme": [{"point": "p", "marks": 1}], "attempts": []}
        public = finals.public_final(final)
        self.assertNotIn("answer", public)
        self.assertNotIn("scheme", public)


class NetsanLines(unittest.TestCase):
    def test_own_lines_replace_temp_ones(self):
        import tempfile
        from pathlib import Path
        with tempfile.TemporaryDirectory() as folder:
            lines_file = Path(folder) / "NETSAN_LINES.md"
            lines_file.write_text("## quiz_right\n> When: ...\n- [TEMP] placeholder\n- My own line\n\n## wrong_1\n- [TEMP] only temp\n\n## empty\n",
                                  encoding="utf-8")
            found = _read_lines_from(lines_file)
        self.assertEqual(found["quiz_right"], ["My own line"])
        self.assertEqual(found["wrong_1"], ["only temp"])
        self.assertEqual(found["empty"], [])


def _read_lines_from(lines_file):
    from core import lines
    from core import paths
    original, paths.LINES_FILE = paths.LINES_FILE, lines_file
    try:
        return lines.read_lines()
    finally:
        paths.LINES_FILE = original


class Slides(unittest.TestCase):
    def test_html_deck_gives_one_text_per_section(self):
        deck = (sandbox.FIXTURES / "slides.html").read_bytes()
        found = slides.extract_slides(deck, "entropy.html")
        self.assertEqual(len(found), 3)
        self.assertTrue(found[2].startswith("4.1 Second law"))


class Names(unittest.TestCase):
    def test_folder_names_are_safe(self):
        self.assertEqual(library.safe_folder_name("Heat / Engines: 101?"), "Heat Engines 101")


if __name__ == "__main__":
    unittest.main()


class AnthropicTranslation(unittest.TestCase):
    """anthropic_messages.py: the app's OpenAI-format conversation <-> Claude's Messages API (offline)."""

    def setUp(self):
        from ai import anthropic_messages
        self.translator = anthropic_messages

    def test_conversation_with_tools(self):
        thinking = {"type": "thinking", "thinking": "", "signature": "abc"}
        tool_use = {"type": "tool_use", "id": "call_1", "name": "calculate", "input": {"lines": ["1+1"]}}
        messages = [
            {"role": "system", "content": "You are Net-san."},
            {"role": "user", "content": "Teach me"},
            {"role": "assistant", "content": "", "provider_blocks": [thinking, tool_use],
             "tool_calls": [{"id": "call_1", "type": "function", "function": {"name": "calculate", "arguments": "{}"}}]},
            {"role": "tool", "tool_call_id": "call_1", "content": "1+1 = 2"},
            {"role": "assistant", "content": "[my previous answer was not valid JSON and was discarded]"},
            {"role": "user", "content": "Output ONLY the raw JSON object."},
        ]
        system, converted = self.translator.convert_messages(messages)
        self.assertEqual(system, "You are Net-san.")
        self.assertEqual([message["role"] for message in converted], ["user", "assistant", "user", "assistant", "user"])
        self.assertEqual(converted[1]["content"], [thinking, tool_use])  # Claude's blocks go back unchanged
        self.assertEqual(converted[2]["content"], [{"type": "tool_result", "tool_use_id": "call_1", "content": "1+1 = 2"}])
        self.assertEqual(converted[3]["content"], [{"type": "text", "text": "[my previous answer was not valid JSON and was discarded]"}])

    def test_tool_results_of_one_turn_share_a_message(self):
        messages = [{"role": "user", "content": "hi"},
                    {"role": "assistant", "content": "", "tool_calls": [
                        {"id": "a", "type": "function", "function": {"name": "f", "arguments": '{"x": 1}'}},
                        {"id": "b", "type": "function", "function": {"name": "g", "arguments": ""}}]},
                    {"role": "tool", "tool_call_id": "a", "content": "1"},
                    {"role": "tool", "tool_call_id": "b", "content": "2"}]
        _, converted = self.translator.convert_messages(messages)
        self.assertEqual(converted[1]["content"][0], {"type": "tool_use", "id": "a", "name": "f", "input": {"x": 1}})
        self.assertEqual(len(converted), 3)
        self.assertEqual([block["tool_use_id"] for block in converted[2]["content"]], ["a", "b"])

    def test_after_a_fallback_only_text_before_it_is_sent_back(self):
        blocks = [{"type": "thinking", "thinking": "", "signature": "x"}, {"type": "text", "text": "Hel"},
                  {"type": "tool_use", "id": "t", "name": "f", "input": {}},
                  {"type": "fallback", "from": {"model": "a"}, "to": {"model": "b"}},
                  {"type": "thinking", "thinking": "", "signature": "y"}, {"type": "text", "text": "lo"}]
        echoed = self.translator._blocks_to_echo(blocks)
        self.assertEqual([block["type"] for block in echoed], ["text", "fallback", "thinking", "text"])

    def test_tools_and_refusals(self):
        tools = [{"type": "function", "function": {"name": "calculate", "description": "Maths", "parameters": {"type": "object"}}}]
        self.assertEqual(self.translator.convert_tools(tools), [{"name": "calculate", "description": "Maths", "input_schema": {"type": "object"}}])
        from types import SimpleNamespace
        with self.assertRaisesRegex(RuntimeError, "declined"):
            self.translator._reply([], "refusal", SimpleNamespace(category="cyber"))

    def test_web_tools_become_anthropics_own(self):
        from ai import tools
        converted = self.translator.convert_tools(tools.WEB_TOOLS, "claude-opus-5-5")
        self.assertEqual([(tool.get("type", "custom"), tool["name"]) for tool in converted],
                         [("web_search_20260209", "web_search"), ("web_fetch_20260209", "web_fetch"),
                          ("custom", "find_image")])  # pictures are found by the app, also with Claude
        self.assertEqual(self.translator.convert_tools(tools.WEB_TOOLS, "claude-haiku-5-5")[0]["type"], "web_search_20250305")

    def test_sources_from_citations_or_else_the_top_results(self):
        from internet import web_lookup
        cited = [{"type": "web_search_tool_result", "tool_use_id": "s", "content": [
                     {"type": "web_search_result", "title": "A", "url": "https://a.example"},
                     {"type": "web_search_result", "title": "B", "url": "https://b.example"}]},
                 {"type": "text", "text": "Fact.", "citations": [{"type": "web_search_result_location", "title": "B", "url": "https://b.example"}]}]
        with web_lookup.collect_sources() as sources:
            self.translator.note_sources(cited)
        self.assertEqual(sources, [{"title": "B", "url": "https://b.example"}])
        with web_lookup.collect_sources() as sources:
            self.translator.note_sources(cited[:1])
        self.assertEqual([source["url"] for source in sources], ["https://a.example", "https://b.example"])


class WebLookup(unittest.TestCase):
    """web_lookup.py without the network."""

    def test_private_addresses_are_refused(self):
        # a fresh copy: the scenario test's fake model replaces web_lookup.fetch_page in this process
        import importlib.util
        from internet import web_lookup as installed
        spec = importlib.util.spec_from_file_location("web_lookup_unpatched", installed.__file__)
        web_lookup = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(web_lookup)
        for address in ("http://localhost:8000/api/config", "http://127.0.0.1/", "http://10.0.0.1/", "file:///etc/passwd"):
            self.assertTrue(web_lookup.read_web_page(address).startswith("Could not read that page"), address)

    def test_page_text_skips_scripts_and_menus(self):
        from internet import web_lookup
        page = web_lookup._PageText()
        page.feed("<html><head><title>Heat</title><script>evil()</script></head><body><nav>Menu</nav>"
                  "<h1>Engines</h1><p>Heat flows   from hot to cold.</p></body></html>")
        self.assertEqual(page.title, "Heat")
        self.assertEqual(page.text(), "Engines\nHeat flows from hot to cold.")


class FigureCheck(unittest.TestCase):
    """The visual check (figure_check.py), with a made-up picture and model."""
    DRAWN = "<svg viewBox='0 0 480 270' xmlns='http://www.w3.org/2000/svg'><text x='0' y='5'>cut</text></svg>"
    FIXED = "<svg viewBox='0 0 480 270' xmlns='http://www.w3.org/2000/svg'><text x='20' y='30'>cut</text></svg>"

    def setUp(self):
        from visuals import figure_check
        from unittest import mock
        self.figure_check = figure_check
        self.replies = []
        self.requests = []
        figure_check._models_without_vision.clear()
        self.patches = [
            mock.patch.object(figure_check, "render_figure", lambda svg: b"png of " + svg.encode()),
            mock.patch.object(figure_check.llm, "current", lambda: {"provider": "custom", "model": "test-vision"}),
            mock.patch.object(figure_check.llm, "llm_call", self.fake_call),
        ]
        for patch in self.patches:
            patch.start()

    def tearDown(self):
        for patch in self.patches:
            patch.stop()
        self.figure_check._models_without_vision.clear()

    def fake_call(self, messages, json_mode=False):
        import json
        from types import SimpleNamespace
        self.requests.append(messages)
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return SimpleNamespace(content=json.dumps(reply))

    def step(self):
        return {"format": "svg", "body": self.DRAWN, "dialogue": "Look at this.", "caption": ""}

    def test_a_problem_is_fixed_and_the_fix_looked_at_again(self):
        self.replies = [{"ok": False, "problems": ["text cut off"], "svg": self.FIXED}, {"ok": True}]
        step = self.step()
        self.assertEqual(self.figure_check.check_figures([step], "Heat"), 1)
        self.assertEqual(step["body"], self.FIXED)
        self.assertEqual(len(self.requests), 2)
        picture = self.requests[0][0]["content"][1]
        self.assertEqual(picture["type"], "image_url")
        self.assertTrue(picture["image_url"]["url"].startswith("data:image/png;base64,"))

    def test_a_model_that_refuses_pictures_is_skipped_from_then_on(self):
        refusal = RuntimeError("this model does not support image input")
        refusal.status_code = 400
        self.replies = [refusal]
        steps = [self.step(), self.step()]
        self.assertEqual(self.figure_check.check_figures(steps, "Heat"), 0)
        self.assertEqual(len(self.requests), 1)
        self.assertEqual(steps[1]["body"], self.DRAWN)

    def test_a_fix_that_is_not_an_svg_is_ignored(self):
        self.replies = [{"ok": False, "svg": "<div>oops</div>"}]
        step = self.step()
        self.assertEqual(self.figure_check.check_figures([step], "Heat"), 0)
        self.assertEqual(step["body"], self.DRAWN)

    def test_without_chrome_nothing_is_asked(self):
        from unittest import mock
        with mock.patch.object(self.figure_check, "render_figure", lambda svg: None):
            self.assertEqual(self.figure_check.check_figures([self.step()], "Heat"), 0)
        self.assertEqual(self.requests, [])

    def test_the_casts_pictures_are_found_on_disk(self):
        page = self.figure_check._board_page("<svg><image href='/sprites/stock_characters/aiko.png'/></svg>")
        self.assertIn("href='file://", page)
        self.assertIn("/sprites/stock_characters/aiko.png'", page)

    def test_pictures_reach_claude_as_image_blocks(self):
        from ai import anthropic_messages
        system, converted = anthropic_messages.convert_messages([{"role": "user", "content": [
            {"type": "text", "text": "Look."},
            {"type": "image_url", "image_url": {"url": "data:image/png;base64,QUJD"}}]}])
        self.assertEqual(converted[0]["content"], [
            {"type": "text", "text": "Look."},
            {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": "QUJD"}}])

    def test_a_failure_inside_the_check_never_breaks_the_lesson(self):
        from unittest import mock

        def broken_renderer(svg):
            raise OSError("[Errno 66] Directory not empty: 'index-dir'")

        with mock.patch.object(self.figure_check, "render_figure", broken_renderer):
            step = self.step()
            self.assertEqual(self.figure_check.check_figures([step, self.step()], "Heat"), 0)
        self.assertEqual(step["body"], self.DRAWN)


class WebImages(unittest.TestCase):
    """Which pictures may be shown (web_images.py), from made-up Wikimedia answers."""

    def page(self, repository="shared", mime="image/jpeg", width=900, non_free="", url="https://upload.wikimedia.org/a/b/Lenin.jpg",
             artist="Dmitry Ilyich Leshchenko (1876–1937): Lenin. Collection Of Photographs And Stills"):
        from internet import web_images
        info = {"mime": mime, "width": width, "height": 1200, "thumburl": url + "?utm_source=x", "thumbwidth": 640, "thumbheight": 853,
                "descriptionurl": "https://commons.wikimedia.org/wiki/File:Lenin.jpg",
                "extmetadata": {"Artist": {"value": f"<a href='x'>{artist}</a>"}, "LicenseShortName": {"value": "Public domain"},
                                "ImageDescription": {"value": "<p>Lenin in 1917</p>"}, "NonFree": {"value": non_free}}}
        return web_images._picture_from({"title": "File:Lenin.jpg", "imagerepository": repository, "imageinfo": [info]})

    def test_a_free_commons_picture_is_described_for_the_page(self):
        picture = self.page()
        self.assertEqual(picture["url"], "https://upload.wikimedia.org/a/b/Lenin.jpg")
        self.assertEqual(picture["author"], "Dmitry Ilyich Leshchenko (1876–1937)")
        self.assertEqual((picture["license"], picture["description"]), ("Public domain", "Lenin in 1917"))

    def test_only_free_pictures_from_commons_big_enough_to_show(self):
        self.assertIsNone(self.page(non_free="true"))
        self.assertIsNone(self.page(mime="image/svg+xml"))   # an SVG only as its PNG thumbnail:
        self.assertIsNotNone(self.page(mime="image/svg+xml", url="https://thumb.wikimedia.org/c/Anaphase.svg.png"))
        self.assertIsNone(self.page(width=120))
        self.assertIsNone(self.page(url="https://example.org/Lenin.jpg"))

    def test_file_names_are_read_however_the_model_writes_them(self):
        from internet import web_images
        self.assertEqual(web_images.file_name("Sadi_Carnot.jpeg"), "File:Sadi Carnot.jpeg")
        self.assertEqual(web_images.file_name("file:Sadi Carnot.jpeg"), "File:Sadi Carnot.jpeg")


class PicturePass(unittest.TestCase):
    """Real pictures put into a finished lesson (picture_pass.py), with a made-up model and search."""

    def run_pass(self, plan, choice, search=None):
        import json
        from types import SimpleNamespace
        from unittest import mock
        from visuals import picture_pass
        replies = [plan, choice]
        portrait = {"file": "File:Lenin 1917.jpg", "url": "https://upload.wikimedia.org/x/Lenin.jpg", "page": "", "width": 640,
                    "height": 800, "description": "Lenin in 1917", "author": "someone", "license": "Public domain"}
        lecture = {"title": "Russia, 1917", "subject": "History", "pages": [
            {"page": 1, "title": "February", "steps": [{"format": "markdown", "body": "Bread riots", "dialogue": "It starts with bread."},
                                                        {"format": "svg", "body": "<svg/>", "dialogue": "The Tsar gives up."}]},
            {"page": 2, "title": "October", "steps": [{"format": "markdown", "body": "Lenin returns", "dialogue": "Then Lenin comes back."}]}]}
        with mock.patch.object(picture_pass, "llm_call", lambda messages, json_mode=False: SimpleNamespace(content=json.dumps(replies.pop(0)))), \
             mock.patch.object(picture_pass.web_images, "search_images", search or (lambda query: [portrait])), \
             mock.patch.object(picture_pass.web_lookup, "enabled", lambda: True):
            added = picture_pass.add_pictures(lecture)
        return added, lecture

    def test_a_chosen_picture_is_pinned_right_after_its_step(self):
        added, lecture = self.run_pass(
            {"pictures": [{"index": 2, "query": "Lenin 1917", "caption": "Lenin in 1917", "dialogue": "Look at his cap!"}]},
            {"chosen": [{"spot": 1, "file": "File:Lenin_1917.jpg"}]})
        self.assertEqual(added, 1)
        october = lecture["pages"][1]["steps"]
        self.assertEqual([step["format"] for step in october], ["markdown", "image"])
        self.assertEqual((october[1]["action"], october[1]["dialogue"]), ("append", "Look at his cap!"))
        self.assertEqual(october[1]["image"]["url"], "https://upload.wikimedia.org/x/Lenin.jpg")

    def test_only_listed_pictures_and_real_steps_are_used(self):
        added, lecture = self.run_pass(
            {"pictures": [{"index": 9, "query": "nowhere"}, {"index": 0, "query": "bread riots 1917", "caption": "Riots"}]},
            {"chosen": [{"spot": 1, "file": "File:Made up.jpg"}]})
        self.assertEqual(added, 0)
        self.assertEqual(len(lecture["pages"][0]["steps"]), 2)

    def test_a_lesson_that_needs_no_picture_is_left_alone(self):
        added, lecture = self.run_pass({"pictures": []}, {})
        self.assertEqual(added, 0)

    def test_a_failing_search_never_breaks_the_lesson(self):
        def failing_search(query):
            raise OSError("network down")
        added, lecture = self.run_pass({"pictures": [{"index": 0, "query": "x"}]}, {}, search=failing_search)
        self.assertEqual(added, 0)

    def test_translated_copies_of_diagrams_are_skipped(self):
        from internet import web_images
        for file in ("File:Map Europe alliances 1914-sr.svg", "File:Spindle apparatus-es.svg", "File:Calvin-cycle4-ptbr.svg"):
            self.assertTrue(web_images.in_another_language(file), file)
        for file in ("File:Photosynthesis en.svg", "File:HMS Dreadnought 1906 H63596.jpg", "File:Le Serment du Jeu de paume.jpg",
                     "File:Anaphase during Mitosis.svg", "File:Calvin-cycle4.svg"):
            self.assertFalse(web_images.in_another_language(file), file)


class NameInChat(unittest.TestCase):
    """After Net-san says the student's name in chat, the next replies are reminded to leave it out."""

    def note(self, replies, name="Mika"):
        from unittest import mock
        from ai import prompts
        history = [{"role": "assistant", "content": reply} for reply in replies]
        with mock.patch.object(prompts, "student_profile", lambda: {"name": {"value": name}} if name else {}):
            return prompts.name_rest_note(history)

    def test_a_recent_name_means_no_name_this_time(self):
        self.assertIn('do NOT say "Mika"', self.note(["Hehe, thank you, mika!"]))

    def test_no_reminder_when_she_has_not_said_it_lately(self):
        self.assertEqual(self.note(["Mika, welcome!", "One.", "Two.", "Three.", "Four."]), "")
        self.assertEqual(self.note(["Mikado? That's a nice game."]), "")
        self.assertEqual(self.note(["Hi!"], name=None), "")


class FactsOverTime(unittest.TestCase):
    """A fact saved with "tomorrow" is shown with the date it meant, and whether that is past (prompts.meant_day)."""

    def test_tomorrow_becomes_a_date(self):
        import datetime
        from ai import prompts
        saved = (datetime.date.today() - datetime.timedelta(days=2)).isoformat()
        meant = (datetime.date.today() - datetime.timedelta(days=1)).isoformat()
        self.assertEqual(prompts.meant_day("Oral attestation tomorrow evening", saved), f'; "tomorrow" = {meant}, now past')
        self.assertIn("still ahead", prompts.meant_day("exam the day after tomorrow", datetime.date.today().isoformat()))
        self.assertEqual(prompts.meant_day("studies computer science", saved), "")
        self.assertEqual(prompts.meant_day("exam tomorrow", "?"), "")


class LocalHostsOnly(unittest.TestCase):
    """The server answers only requests addressed to this computer (no DNS rebinding)."""

    def test_foreign_host_is_refused(self):
        from fastapi.testclient import TestClient
        import server
        self.assertEqual(TestClient(server.app, base_url="http://evil.example").get("/api/lines").status_code, 400)
        self.assertEqual(TestClient(server.app, base_url="http://localhost").get("/api/lines").status_code, 200)
        self.assertEqual(TestClient(server.app, base_url="http://127.0.0.1:8000").get("/api/lines").status_code, 200)
