<!-- Asks for the declaration of an engine a lesson used without declaring it. Slots: name, uses. -->
In a lesson you showed an interactive engine called "{{name}}" but never declared it, so it does not exist yet.
How you used it (the steps' dialogue and captions): {{uses}}
Declare it as a GENERAL, reusable engine. Output ONLY raw JSON:
{"name": "{{name}}", "title": "Short Title", "kind": "plot | stepper | simulation",
  "description": "what it shows and how the controls change it",
  "params": [{"name": "...", "label": "...", "type": "number", "min": 0, "max": 10, "step": 0.1, "default": 1}],
  "state": ["values it reports for challenges"]}
