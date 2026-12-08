"""
The HTTP API (/api/...), one module per feature. server.py includes every router listed here.

    lessons.py          new lessons, opening/deleting them, Explain/Test me, building from slides, raised hands, keywords
    final_questions.py  the final question of a lesson and grading answers
    library_notes.py    the library tree (move, rename, create, delete) and the TL;DR notes pages
    slide_decks.py      uploading slides, Net-san's plan, adding them to the library
    engines_gallery.py  the 🧪 Engines page: list, improve, repair, delete
    chat_settings.py    chat, what she remembers about the student, her lines, her drawings, API settings
    flashcards.py       Anki import, decks, "Quick explain"
"""
from routes import (chat_settings, engines_gallery, final_questions, flashcards, lessons, library_notes,
                    slide_decks)

ROUTERS = [lessons.router, final_questions.router, library_notes.router, slide_decks.router,
           engines_gallery.router, chat_settings.router, flashcards.router]
