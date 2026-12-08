"""
The whole app, end to end, against the fake model (see scenario.py), compared with a recorded run.

If a change is SUPPOSED to change what the app sends or answers (a reworded prompt, a new field),
re-record the snapshot and look at the diff before keeping it:
    UPDATE_GOLDEN=1 .venv/bin/python -m unittest tests.backend.test_scenario
"""
from __future__ import annotations

import difflib
import json
import os
import unittest
from pathlib import Path

from . import scenario

GOLDEN = Path(__file__).parent / "golden" / "scenario.json"


def _pretty(value) -> str:
    return json.dumps(value, ensure_ascii=False, indent=1, sort_keys=True)


class WholeAppScenario(unittest.TestCase):
    maxDiff = None

    def test_matches_recorded_run(self):
        steps = scenario.run()
        if os.environ.get("UPDATE_GOLDEN") or not GOLDEN.exists():
            GOLDEN.parent.mkdir(exist_ok=True)
            GOLDEN.write_text(_pretty(steps) + "\n", encoding="utf-8")
            self.skipTest(f"recorded {len(steps)} steps to {GOLDEN.name}")
        expected = json.loads(GOLDEN.read_text(encoding="utf-8"))
        self.assertEqual([step["step"] for step in steps], [step["step"] for step in expected])
        for actual, wanted in zip(steps, expected):
            if actual != wanted:
                diff = "\n".join(difflib.unified_diff(_pretty(wanted).splitlines(), _pretty(actual).splitlines(),
                                                      "recorded", "now", lineterm="", n=2))
                self.fail(f'Step "{actual["step"]}" changed:\n{diff[:6000]}')

    def test_no_step_crashed(self):
        for step in scenario.run():
            self.assertLess(step["status"], 500, f'{step["step"]} crashed: {step["response"]}')


if __name__ == "__main__":
    unittest.main()
