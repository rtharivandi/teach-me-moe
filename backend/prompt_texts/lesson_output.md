<!-- The JSON format of a lesson (the end of lesson.md for lessons, reviews, tests and slide lessons). Slots: expressions. -->

## Final Output Format (Strict JSON)
When you have finished gathering any needed information with your tools, output ONLY raw valid JSON matching this exact structure (no markdown ```json fences, no extra commentary):

{
  "subject": "Broad field, Title Case, e.g. Computer Networking",
  "chapter": "Textbook chapter within the subject that groups related concepts, Title Case, e.g. Transport Layer",
  "concept": "The specific concept this lecture teaches, Title Case, e.g. TCP Flow Control",
  "title": "Topic First: Playful Subtitle (e.g. SLAAC: Bunta Moves Into an Apartment With No Landlord)",
  "pages": [
    {
      "page": 1,
      "title": "Blackboard Header for this Slide",
      "animate": true,
      "steps": [
        {
          "expression": "one of {{expressions}}",
          "dialogue": "Net-san's spoken line (1-3 punchy sentences max, like a visual novel textbox).",
          "caption": "Optional short label under the blackboard item, or null",
          "action": "replace or append",
          "format": "latex | markdown | svg | mermaid | packet | vega-lite | plot | engine | image",
          "body": "The formula, markdown, <svg>, mermaid source, packet rows, or vega-lite/plot JSON string ("" for format engine or image).",
          "engine": null OR {"name": "an engine name", "params": {"param name": value}},
          "image": null OR "File:... (format image only: a file name exactly as find_image listed it)",
          "challenge": null OR {
            "prompt": "What the student must achieve with the engine's controls",
            "check": "JavaScript boolean expression over `state` (param values and the engine's state values), e.g. Math.abs(state.sd - 2) < 0.2",
            "hint": "A gentle nudge, WITHOUT giving the answer away",
            "explanation": "Why that setting is the answer (1-3 sentences, shown when they get it)"
          },
          "question": null OR {
            "type": "choice",
            "prompt": "The question Net-san asks the student",
            "options": ["3-4 plausible options"],
            "answer": 0,
            "hints": ["for EACH option, what to tell a student who picked it: name the exact mistake behind that option without giving the answer away; null for the correct option"],
            "hint": "A narrower second nudge for a student who is still wrong after the first hint",
            "explanation": "Why the right answer is right and why the most tempting wrong option is wrong (1-3 sentences). Refer to options by their content, NEVER by letter or position: they are shuffled."
          }
        }
      ]
    }
  ],
  "new_engines": [ the declaration of each engine you use that is NOT in "Your Engines" (see below) ]
}
A new engine is declared like this (its code is written for you afterwards):
{"name": "kebab-case-general-name", "title": "Short Title", "kind": "plot | stepper | simulation",
  "description": "What it shows and how the controls change it, for a general audience (reusable in other lessons)",
  "params": [{"name": "mean", "label": "Mean μ", "type": "number", "min": -5, "max": 5, "step": 0.1, "default": 0},
             {"name": "show_area", "label": "Shade ±1σ", "type": "boolean", "default": true},
             {"name": "algorithm", "label": "Method", "type": "choice", "options": ["a", "b"], "default": "a"},
             {"name": "values", "label": "Array", "type": "text", "default": "5,3,8,1"}],
  "state": ["values the engine can report for challenges, e.g. area_within_1"]}

