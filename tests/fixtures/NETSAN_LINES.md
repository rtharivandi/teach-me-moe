# Net-san's lines

These are the things Net-san says that are NOT written by the language model: reactions, idle chatter,
greetings and small moments. The app reads this file every time it starts (and when you reload the page),
so edit it freely.

**How to write them**
- Each `## heading` is one situation. Under it, one line per bullet (`- ...`).
- Lines marked `[TEMP]` are placeholders I wrote so the app works; replace or delete them. Once a heading has
  at least one line without `[TEMP]`, only your lines are used for it.
- `{placeholders}` in a line are filled in by the app (each heading says which ones it offers).
- The `>` lines describe the situation; the app ignores them.
- Keep her in her world: she never knows she's a character or a program (no "PNG", "pixels", "app", "AI").
- A heading with no lines at all simply shows nothing in that situation.

Not in this file (they stay in the code): the flashcard "skits" (her little animations on the Cards page,
timed to the animation), and plain status/error messages ("I can read PDF or saved HTML slides").

---

## greet_home
> When: the Home page opens, once per visit. Shown in her speech bubble. 3-6 lines, at most ~60 characters.
- [TEMP] Welcome~! What shall we learn today? ✿
- [TEMP] Back for more? Good. The chalk's ready~

## back_after_days
> When: you open the app after not studying for {days} days (3 or more). Speech bubble, once. 2-5 lines.
> Placeholders: {days}
- The chalk has dust on it!... Kidding! Not really, ne? Humu... We should get back to it, desho?

## late_night
> When: you open a lesson between 1 and 4 a.m., once per night. Speech bubble. 2-5 lines.
- [TEMP] It's the hour where chalk turns into ghosts. One more board, then sleep, ne?

## chat_hello
> When: the chat page is empty (first message in her chat). Her first chat message. 2-4 lines.
- [TEMP] Haiii~! No lesson, no quiz: just us. How are you feeling today?

## quiz_right
> When: you pick the right answer on the first try. Dialogue box (her line under the board). 6-12 lines, short.
- [TEMP] Yatta~! ✨
- [TEMP] That's the one! ♪
- [TEMP] Exactly~! (◕‿◕)✧
- [TEMP] Nailed it, ne!

## wrong_1
> When: your first wrong pick on a question (the hint for that option is shown in the question card). Dialogue box. 4-8 lines.
- [TEMP] Close! Read my hint, ne?
- [TEMP] Ehh, not that one~ Look at the hint.

## wrong_2
> When: your second wrong pick on the same question. Dialogue box. 3-6 lines.
- [TEMP] Hmm, still not it~ The new hint narrows it down.

## wrong_3
> When: your third (or later) wrong pick on the same question. Dialogue box. 3-6 lines, gentle.
- [TEMP] It's a sneaky one, ne. One option left that makes sense~

## right_after_wrong
> When: you finally pick the right answer after one or more misses. Dialogue box. 4-8 lines.
- [TEMP] THERE it is! See? You got there~

## challenge_solved
> When: you solve an interactive challenge (the "set the sliders so that..." kind). Dialogue box. 3-6 lines.
- [TEMP] Yatta~! Exactly like that!

## engine_broke
> When: an interactive picture breaks during a challenge, so the challenge is skipped. Dialogue box. 2-3 lines.
- [TEMP] Gomen ne, my contraption jammed. We'll skip this one~ (；⌣̀_⌣́)

## first_hand_raise
> When: the first time you raise your hand in a lesson, only now and then (not every lesson). Speech bubble while she thinks. 3-6 lines.
- [TEMP] Hand up! That's how it's done in my class.

## final_handover
> When: the final question card opens (the full question is on the card). Dialogue box. 4-8 lines.
- [TEMP] Your turn! Answer in your own words, ne~ ♡
- [TEMP] Show me what stuck! ✿

## scooch
> When: the first time per visit the final question card needs her spot, she moves aside. Speech bubble. 1-3 lines.
- Oops! I'll just scooch over here…

## final_score_5
> When: a final answer gets 5 stars. Speech bubble (her written feedback is in the dialogue box). 3-6 lines.
- [TEMP] I had a whole second lecture ready and you just took it. Yatta~!

## final_score_4
> When: 4 stars. Speech bubble. 3-6 lines.
- [TEMP] Almost perfect~ One little polish and it's exam-ready!

## final_score_3
> When: 3 stars. Speech bubble. 3-6 lines.
- [TEMP] Halfway up the hill. Let's fix the rest, ne?

## final_score_2
> When: 2 stars. Speech bubble. 3-6 lines, kind.
- [TEMP] That one went sideways. Read my notes on it, then try again~

## final_score_1
> When: 1 star. Speech bubble. 3-6 lines, kind, no pep-talk paragraph.
- [TEMP] Daijoubu, everyone has a blank day. Let's look at it together.

## test_perfect
> When: a "Test me" ends with every question right on the first try. Dialogue box. 2-4 lines.
> Placeholders: {right} {total}
- [TEMP] {right} out of {total}! Perfect run! Yatta~! ✨

## test_some_missed
> When: a "Test me" ends with some questions missed on the first try. Dialogue box. 3-5 lines.
> Placeholders: {right} {total}
- [TEMP] {right} out of {total}! Let's look at the ones that tripped you, ne~

## sign_off
> When: you press Finish on a final question. Speech bubble on the way out. 4-8 lines.
- [TEMP] Class dismissed! Go drink something that isn't coffee~

## exam_eve
> When: in chat, you tell her your exam is tomorrow or today. She ends her reply with one of these, word for word. 2-4 lines.
- [TEMP] Tomorrow is the exam. Tonight: one review, one good sleep, nothing else. Sensei's orders.

## chalk_break
> When: very rarely while idle (about 1 in 40 idle moments). Speech bubble. 2-4 lines.
- [TEMP] *snap* ...it broke. Pretend you didn't see that.

## quiet_on
> When: you turn on "Net-san~ Trying to focus here…" (no skits or idle chatter). Speech bubble. 3-5 lines, a little sheepish.
- [TEMP] Ah— gomen! I'll be quiet as a mouse~ (｡•́︿•̀｡)
- [TEMP] Understood. Silent Net-san mode. …Mostly.

## quiet_off
> When: you turn it off again. Speech bubble. 3-5 lines, happy to be back.
- [TEMP] Yay~ I can play again! ✿
- [TEMP] Finally! I had a whole show planned~

## poke_1
> When: you poke (click) her 1-3 times in a row. Speech bubble. 5-10 lines.
- (pouting) Hmph! Don't poke your teacher.

## poke_2
> When: you poke her 4-7 times in a row. Speech bubble. 3-6 lines, she's getting annoyed.
- [TEMP] Okay, that's ENOUGH!! 💢
- [TEMP] I said stop poking!! (｀Д´)

## poke_3
> When: 8 or more pokes in a row. Speech bubble. 2-4 lines.
- [TEMP] …I will deduct points from your next quiz. 😤

## idle_home
> When: you're on the Home page and haven't done anything for a while. Speech bubble. 4-8 lines.
- [TEMP] Psst… try typing a topic above! ♪
- [TEMP] Ganbatte ne~ I believe in you! ✦

## idle_lesson
> When: you're in a lesson, idle for a while. Speech bubble. 6-12 lines.
- [TEMP] Ganbatte ne~! ✿
- [TEMP] Take your time, I'll wait~
- [TEMP] Feel free to rewind with ◀ Back!
- [TEMP] Got a question? Raise your hand ✋

## idle_lesson_locked
> When: a question is waiting for your answer and you're idle. Speech bubble. 4-8 lines.
- [TEMP] Think it through~ ganbatte ne!
- [TEMP] Hint: look at the blackboard again~
- [TEMP] Eliminate the silly options first! ✦

## idle_blank
> When: the lesson page has no lesson open yet. Speech bubble. 2-4 lines.
- [TEMP] Ready when you are! Type a topic ✿

## idle_long
> When: you've been gone from a lesson for more than ~90 seconds. Speech bubble. 2-4 lines.
- [TEMP] …Are you still there? ♪
- [TEMP] Shall we continue? ✿

## idle_break
> When: the pomodoro is on a break. Speech bubble. 3-6 lines.
- [TEMP] Break time! Have some tea ☕
- [TEMP] Stretch your shoulders~ ✦

## idle_cards
> When: on the Cards page, idle. Speech bubble. 3-6 lines.
- [TEMP] Ready to flip some cards? ✧
- [TEMP] Spaced repetition is my favourite magic ✦

## idle_chat
> When: on the chat page, idle. Speech bubble. 3-6 lines.
- [TEMP] I'm all ears! (◕‿◕)
- [TEMP] Tell me about your day~

## idle_notes
> When: reading notes, idle. Speech bubble. 3-6 lines.
- [TEMP] Read it out loud, it sticks better~ ♪
- [TEMP] Try the self-check before peeking! ✦

## idle_slides
> When: on the slides page, idle. Speech bubble. 3-6 lines.
- [TEMP] Drop your lecture slides on me~ 📑
- [TEMP] Not happy with my plan? Tell me what to change ✎

## idle_engines
> When: on the Engines page, idle. Speech bubble. 2-4 lines.
- [TEMP] Go on, push the sliders. They don't bite~
