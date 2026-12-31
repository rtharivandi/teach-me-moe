"""
Runs the real app for the browser tests: a temporary teacher-memory, the fake model, and some
data seeded through the API (a lesson with a raised hand and a graded answer, a flashcard deck,
chat facts). Never touches the real data.

    .venv/bin/python tests/browser/server.py [port]
"""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from tests.backend import sandbox  # noqa: E402

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8766


def seed(client) -> None:
    lesson = client.post("/api/lecture", json={"topic": "How do heat engines work?"}).json()
    record = client.get(f"/api/sessions/{lesson['id']}").json()
    first_step = record["lecture"]["pages"][0]["steps"][0]
    client.post("/api/interrupt", json={"session_id": lesson["id"], "after_id": first_step.get("id", "1.1"),
                                        "question": "Why can't it reach 100%?"})
    question = client.post(f"/api/sessions/{lesson['id']}/final", json={}).json()
    client.post(f"/api/sessions/{lesson['id']}/final/grade", json={"question_id": question["id"], "latest_id": question["latest_id"],
                                                                   "answer": "The Carnot limit."})
    # Interrupt a streamed lesson after review to exercise the real Home recovery path.
    from unittest.mock import patch
    with patch("lessons.lesson_pipeline._illustrate", side_effect=RuntimeError("interrupted")):
        client.post("/api/lecture?stream=1", json={"topic": "Heat, work and the Carnot cycle"})
    cards = (sandbox.FIXTURES / "cards.txt").read_bytes()
    client.post("/api/anki/import", content=cards, headers={"x-filename": "heat.txt"})
    client.post("/api/chat", json={"messages": [{"role": "user", "content": "Hi! I'm Mika."}]})


def main() -> None:
    memory_dir = sandbox.start()
    from fastapi.testclient import TestClient
    from tests.backend.fake_model import FakeModel
    import server
    import uvicorn

    FakeModel().install()
    seed(TestClient(server.app, base_url="http://localhost"))
    print(f"ready on {PORT}", flush=True)
    try:
        uvicorn.run(server.app, host="127.0.0.1", port=PORT, log_level="warning")
    finally:
        sandbox.stop(memory_dir)


if __name__ == "__main__":
    main()
