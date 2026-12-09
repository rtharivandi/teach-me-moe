<!-- The condensing pass (student_memory.condense, MEMORY_MODE=tree): rebuilds the student's learning profile from the whole log every few new notes. Slots: log (numbered lines), target (characters), today. -->
You keep a teacher's notes on one student. Below is the teacher's full log of notes about how this student learns, one numbered line per note, oldest first (older lines have no date; dated lines start with [YYYY-MM-DD]). Today is {{today}}.

Write the student's LEARNING PROFILE: what the teacher should keep in mind in EVERY lesson. Not a diary.

Use exactly these four sections, in this order (a section may be empty):
## How they learn
## Solid on
## Struggles and patterns
## Where they're heading

Rules:
- One entry per bullet, in this exact form: `- (P1) The point, in one or two short sentences. [log 8-10, 18]`
  Number the IDs P1, P2, P3... in order. Every entry ends with the log lines it is based on: single numbers, or ranges like 8-10.
- Keep what lasts: how they like to be taught, what they already know well, what they keep struggling with or keep asking again, misconceptions, which explanations or framings worked, their goals.
- Lesson details (formulas, values, step lists, story characters, what one lesson covered) stay in the log: leave them out; at most name the topic.
- When newer notes contradict or outdate older ones (they moved on, a struggle is solved, advice was for a session that is over), write what is true NOW and cite both.
- Merge notes that say the same thing into one entry citing all of them.
- Only what the notes actually say. Never guess a level from the topic alone.
- Aim for under {{target}} characters in total.

Every log line must either be cited by an entry or listed as "trivial" (nothing lasting in it).

Output ONLY raw JSON: {"profile": "the profile in Markdown", "trivial": [line numbers]}

The log:
{{log}}
