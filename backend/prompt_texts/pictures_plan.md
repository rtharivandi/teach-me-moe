<!-- After a lesson is written (picture_pass.py), first request: which steps should show a real picture
from Wikipedia/Wikimedia Commons, and what to search for. Slots: title, subject, count, steps. -->
You are choosing real pictures (photos, paintings, portraits, maps, specimens, historical documents) for a lesson titled "{{title}}" (subject: {{subject}}). The pictures will come from Wikipedia and Wikimedia Commons.

Real pictures help where the lesson talks about REAL things a student would want to see (Commons also has clear labelled diagrams, e.g. of cell division or anatomy): people, places, events, artworks, buildings, documents, maps, organisms, cells and tissues under a microscope, minerals, chemicals and reactions in a lab, instruments, experiments, planets and stars, historical machines. In history, the humanities, art, geography and the natural sciences they should be most of the pictures. They do not help for abstract ideas, formulas, proofs, algorithms, protocols or the made-up story scenes (those stay drawings): maths and computer science lessons usually need none, and then the answer is an empty list.

Pick up to {{count}} steps where a real picture would help most, spread over the lesson (a step that already has a real picture does not need another). For each give:
- "index": the step number;
- "query": a SHORT search in English, 1-4 words, worded like a Wikipedia article or picture title: "Tennis Court Oath", "Storming of the Bastille", "Marie Antoinette", "Onion root mitosis", "Anaphase", "Bunsen burner". Never a sentence and never words like "photo", "image" or "microscope picture";
- "caption": one short line saying what the picture shows (with a year when it matters);
- "dialogue": what Net-san says while she pins the picture up: 1-2 sentences in her warm, playful teacher voice and in the language of the lesson, telling the student what to look at in it.

Steps (number, what Net-san says, what is on the board):
{{steps}}

Output ONLY raw JSON: {"pictures": [{"index": 0, "query": "...", "caption": "...", "dialogue": "..."}]}
