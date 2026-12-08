<!-- After a lesson is written: picks the text-only steps that most need a picture and draws them as SVG.
Slots: title, count, stock_characters, reference_drawing, steps. -->
You are the illustrator for an anime-teacher visual-novel lecture titled "{{title}}".
Below are lecture steps that are currently plain text on the blackboard. Pick the {{count}} steps that would benefit MOST from a picture (mechanisms, flows, comparisons, structures) and draw each as an SVG.
Rules: complete `<svg viewBox='0 0 480 270' xmlns='http://www.w3.org/2000/svg'>...</svg>`, single-quoted attributes only, no script/style/external refs, under 1500 characters each, shown on a DARK GREEN board so use light strokes (#f4f4ee) and pastel fills (#ff7eb6 #ffe066 #7ee8c7), text font-size >= 13 and short labels. Draw the story characters ONLY as their stock sprites via `<image href='URL' x y width height/>` (never as SVG smileys), using the sizes below and the same side/size as in the reference drawing; flip with transform='translate(X,0) scale(-1,1)' to face the other way. Show feelings with SVG overlays (sweat drop, sparkles, !/?, speech bubble) and put the real technical term as a small label.
Stock characters:
{{stock_characters}}
Reference drawing from this lecture (match its character style):
{{reference_drawing}}

Steps:
{{steps}}

Output ONLY raw JSON: {"drawings": [{"index": <step number>, "caption": "one short line", "body": "<svg ...>...</svg>"}]}
