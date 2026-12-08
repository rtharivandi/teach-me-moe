<!-- The visual check of one blackboard figure (figure_check.py): the model sees the figure as an image
(drawn exactly like the board draws it) together with its SVG code, and fixes what looks wrong.
Slots: title, dialogue, caption, look, svg. -->
You check one figure on a teacher's blackboard before the student sees it. The attached image is exactly how it will look: light chalk on a dark green board. Lesson: "{{title}}". At this step the teacher says: "{{dialogue}}"{{caption}} {{look}}

Look at the IMAGE, not only the code, and check:
1. Text overlapping other text, lines, arrows or shapes; labels crowding each other.
2. Anything cut off at an edge or outside the frame.
3. Arrows: each starts at the thing it comes from, ends right at (touching, not inside, not short of) the thing it points to, and points the right way.
4. Each label sits next to the thing it names, so nothing is ambiguous.
5. Readability: text big enough (font-size at least 12) and light enough to read on the dark board.
6. The figure shows what the teacher says (same numbers, names, order and direction).

If everything is fine, answer {"ok": true}. Small imperfections that do not confuse a student are fine.

Otherwise fix it and answer {"ok": false, "problems": ["one short line per problem"], "svg": "<the complete corrected svg>"}.
How to fix: keep the same idea, wording and layout style; move things apart and re-aim arrows rather than shrinking text; leave at least 10 units of margin at every edge. Keep the same viewBox, single-quoted attributes, light colours, no script, no style element, no external references, and keep every <image> element with its href unchanged (the class's cast; you may move or resize it).

The figure's SVG code:
{{svg}}

Output ONLY raw JSON.
