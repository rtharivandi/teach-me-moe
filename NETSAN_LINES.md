# Net-san's lines

These are the things Net-san says that are NOT written by the language model: reactions, idle chatter,
greetings and small moments. The app reads this file every time it starts (and when you reload the page),
so edit it freely.

**How to write them**
- Each `## heading` is one situation. Under it, one line per bullet (`- ...`).
- Lines marked `[TEMP]` are placeholders I wrote so the app works; replace or delete them. Once a heading has
  at least one line without `[TEMP]`, only your lines are used for it.
- `{placeholders}` in a line are filled in by the app (each heading says which ones it offers).
- A line may start with her expression in brackets, e.g. `- (pouting) Hmph.` (or `- [TEMP] (pouting) Hmph.`):
  she makes that face while she says it. Without one she uses the face the situation calls for. Names:
  relaxed, casual, determined, concerned, angry, happy, flustered, smug, embarrassed, thinking, sleepy,
  pouting, sympathetic, pointing, chalk, waving, bowing. Outside lessons she goes back to `casual` after a few seconds.
- The `>` lines describe the situation; the app ignores them.
- Keep her in her world: she never knows she's a character or a program (no "PNG", "pixels", "app", "AI").
- A heading with no lines at all simply shows nothing in that situation.

Not in this file (they stay in the code): the flashcard "skits" (her little animations on the Cards page,
timed to the animation), and plain status/error messages ("I can read PDF or saved HTML slides").

---

## greet_home
> When: the Home page opens, once per visit. Shown in her speech bubble. 3-6 lines, at most ~60 characters.
- (waving) Heya~! What shall we learn today?
- (smug) Back for more? Good. Net-san's ready...

## back_after_days
> When: you open the app after not studying for {days} days (3 or more). Speech bubble, once. 2-5 lines.
> Placeholders: {days}
- The chalk has dust on it!... Kidding! Not really, ne? Humu... We should get back to it, desho?

## late_night
> When: you open a lesson between 1 and 4 a.m., once per night. Speech bubble. 2-5 lines.
- [TEMP] (sleepy) It's the hour where chalk turns into ghosts. One more board, then sleep, ne?

## chat_hello
> When: the chat page is empty (first message in her chat). Her first chat message. 2-4 lines.
- [TEMP] (waving) Haiii~! How are you feeling today?

## chat_hello_proud
> When: the chat page is empty and Net-san is in a Proud mood (after a study streak). 1-3 lines.
- [TEMP] (happy) Hehe~ look who's on a roll today! Taking a breather, or want to keep that streak going?

## chat_hello_focused
> When: the chat page is empty and Net-san is in a Focused mood (mid-drill coaching energy). 1-3 lines.
- [TEMP] (determined) Alright, chalk's still warm. What's the snag we're tackling next?

## chat_hello_miffed
> When: the chat page is empty and Net-san is still Miffed from earlier. 1-3 lines.
- [TEMP] (pouting) Hm. What do you want?

## chat_hello_sleepy
> When: the chat page is empty late at night (or during a Pomodoro break) when Net-san is Sleepy. 1-3 lines.
- [TEMP] (sleepy) Mmm… still up, huh? Keep it quick, then get some sleep, ne?

## chat_hello_reading
> When: the chat page is empty while Net-san is quietly Reading during a Pomodoro focus block. 1-3 lines.
- [TEMP] (reading_caught) Oh—! You're supposed to be focusing, you know… something come up?

## quiz_right
> When: you pick the right answer on the first try. Dialogue box (her line under the board). 6-12 lines, short.
- [TEMP] (happy) Yatta~!
- [TEMP] (happy) That's the one!
- [TEMP] (happy) Exactly~!
- [TEMP] (smug) Nailed it, ne!

## wrong_1
> When: your first wrong pick on a question (the hint for that option is shown in the question card). Dialogue box. 4-8 lines.
- [TEMP] (pointing) Close! Read my hint, ne?
- [TEMP] (concerned) Ehh, not that one~ Look at the hint.

## wrong_2
> When: your second wrong pick on the same question. Dialogue box. 3-6 lines.
- [TEMP] (thinking) Hmm, still not it~ The new hint narrows it down.

## wrong_3
> When: your third (or later) wrong pick on the same question. Dialogue box. 3-6 lines, gentle.
- [TEMP] (sympathetic) Hehe~ A sneaky one, this one is, ne? Only one option left that makes sense~

## right_after_wrong
> When: you finally pick the right answer after one or more misses. Dialogue box. 4-8 lines.
- [TEMP] (happy) There it is! See? You got there~

## challenge_solved
> When: you solve an interactive challenge (the "set the sliders so that..." kind). Dialogue box. 3-6 lines.
- [TEMP] (happy) Yatta~! Exactly like that!

## engine_broke
> When: an interactive picture breaks during a challenge, so the challenge is skipped. Dialogue box. 2-3 lines.
- [TEMP] (bowing) Gomen ne, my contraption jammed. We'll skip this one~ (；⌣̀_⌣́)

## first_hand_raise
> When: the first time you raise your hand in a lesson, only now and then (not every lesson). Speech bubble while she thinks. 3-6 lines.
- [TEMP] (happy) Questions, shmweshions, no shame in asking, ne?

## final_handover
> When: the final question card opens (the full question is on the card). Dialogue box. 4-8 lines.
- [TEMP] (pointing) Your turn! Answer in your own words, ne~
- [TEMP] (determined) Show me what stuck!

## scooch
> When: the first time per visit the final question card needs her spot, she moves aside. Speech bubble. 1-3 lines.
- Oops! I'll just scooch over here…

## final_score_5
> When: a final answer gets 5 stars. Speech bubble (her written feedback is in the dialogue box). 3-6 lines.
-  (happy) Ooohh! Great job! Net-san's super proud of you!

## final_score_4
> When: 4 stars. Speech bubble. 3-6 lines.
- [TEMP] (relaxed) Almost perfect~ One little polish and it's exam-ready!

## final_score_3
> When: 3 stars. Speech bubble. 3-6 lines.
- [TEMP] (determined) Halfway up the hill. Let's fix the rest, ne?

## final_score_2
> When: 2 stars. Speech bubble. 3-6 lines, kind.
- [TEMP] (concerned) That one went sideways. Read my notes on it, then try again~

## final_score_1
> When: 1 star. Speech bubble. 3-6 lines, kind, no pep-talk paragraph.
- [TEMP] (sympathetic) Daijoubu, everyone has a blank day. Let's look at it together.

## test_perfect
> When: a "Test me" ends with every question right on the first try. Dialogue box. 2-4 lines.
> Placeholders: {right} {total}
- [TEMP] (happy) {right} out of {total}! Perfect run! Yatta~! ✨

## test_some_missed
> When: a "Test me" ends with some questions missed on the first try. Dialogue box. 3-5 lines.
> Placeholders: {right} {total}
- [TEMP] (determined) {right} out of {total}! Let's look at the ones that tripped you, ne~

## sign_off
> When: you press Finish on a final question. Speech bubble on the way out. 4-8 lines.
- [TEMP] (waving) Class dismissed! Go drink something that isn't coffee~

## exam_eve
> When: in chat, you tell her your exam is tomorrow or today. She ends her reply with one of these, word for word. 2-4 lines.
- [TEMP] (determined) Tomorrow is the exam. Tonight: one review, one good sleep, nothing else. Net-san's orders!

## chalk_break
> When: very rarely while idle (about 1 in 40 idle moments). Speech bubble. 2-4 lines.
- [TEMP] (embarrassed) Hic! S-Sorry!

## quiet_on
> When: you turn on "Net-san~ Trying to focus here…" (no skits or idle chatter). Speech bubble. 3-5 lines, a little sheepish.
- [TEMP] (bowing) Ah— gomen! I'll be quiet as a mouse~ (｡•́︿•̀｡)
- [TEMP] (smug) Understood. Silent Net-san mode. …Mostly.

## quiet_off
> When: you turn it off again. Speech bubble. 3-5 lines, happy to be back.
- [TEMP] (happy) Yay~ I can play again! ✿
- [TEMP] (happy) Finally! I had a whole show planned~

## poke_1
> When: you poke (click) her 1-3 times in a row. Speech bubble. 5-10 lines.
- [TEMP] (flustered) Ow!
- [TEMP] (flustered) Eek! Don't poke me!
- [TEMP] (embarrassed) Hey~ that tickles! ♪
- [TEMP] (pouting) Ouch! Who pokes their teacher?!

## poke_2
> When: you poke her 4-7 times in a row. Speech bubble. 3-6 lines, she's getting annoyed.
- [TEMP] (angry) Okay, that's ENOUGH!!
- [TEMP] (angry) I said stop poking!! (｀Д´)

## poke_3
> When: 8 or more pokes in a row. Speech bubble. 2-4 lines.
- [TEMP] (pouting) …I will deduct points from your next quiz.
- (pouting) Hm... I'll poke you back when you're looking away...

## idle_home
> When: you're on the Home page and haven't done anything for a while. Speech bubble. 4-8 lines.
- [TEMP] (pointing) Psst… try typing a topic above! ♪
- [TEMP] (happy) Ganbatte ne~ I believe in you! ✦

## idle_lesson
> When: you're in a lesson, idle for a while. Speech bubble. 6-12 lines.
- [TEMP] Ganbatte ne~!
- [TEMP] Take your time, I'll wait~
- [TEMP] Feel free to rewind with ◀ Back!
- [TEMP] Got a question? Raise your hand!

## idle_lesson_locked
> When: a question is waiting for your answer and you're idle. Speech bubble. 4-8 lines.
- [TEMP] Think it through~ ganbatte ne!
- [TEMP] Hint: look at the blackboard again~
- [TEMP] Eliminate the silly options first! ✦

## idle_blank
> When: the lesson page has no lesson open yet. Speech bubble. 2-4 lines.
- [TEMP] Ready when you are! Type a topic!

## idle_long
> When: you've been gone from a lesson for more than ~90 seconds. Speech bubble. 2-4 lines.
- [TEMP] Eh… Are you still there? ♪
- [TEMP] Shall we continue? ✿

## idle_break
> When: the pomodoro is on a break. Speech bubble. 3-6 lines.
- [TEMP] Break time! Have some tea
- [TEMP] Stretch your shoulders!
- Walk around! Get those legs moving and stuff!

## idle_cards
> When: on the Cards page, idle. Speech bubble. 3-6 lines.
- [TEMP] (happy) Ready to flip some cards? ✧
- [TEMP] (smug) Spaced repetition is my favourite magic ✦

## idle_chat
> When: on the chat page, idle. Speech bubble. 3-6 lines.
- [TEMP] (happy) I'm all ears!
- [TEMP] (relaxed) Tell me about your day~

## idle_notes
> When: reading notes, idle. Speech bubble. 3-6 lines.
- [TEMP] (pointing) Read it out loud, it sticks better~ ♪
- [TEMP] (determined) Try the self-check before peeking! ✦

## idle_slides
> When: on the slides page, idle. Speech bubble. 3-6 lines.
- [TEMP] (pointing) Drop your lecture slides on me~ 📑
- [TEMP] (thinking) Not happy with my plan? Tell me what to change ✎

## idle_engines
> When: on the Engines page, idle. Speech bubble. 2-4 lines.
- [TEMP] (smug) Go on, push the sliders. They don't bite~

## fih_puton_1
> When: FIH mode is turned on — first frame of her putting the fish suit on (slouching, eye-roll). Speech bubble.
- ... The fish suit? Again?

## fih_puton_2
> When: FIH mode is turned on — second frame (sighing in resignation). Speech bubble.
- Sigh... Fine...

## fih_takeoff
> When: FIH mode is turned off — she pulls the fish head off (fish-4). Speech bubble.
- Finally off this thing...

## fih_on
> When: FIH mode is turned on in Settings, and she finishes putting on the fish suit. Speech bubble. 2-4 lines.
- [TEMP] (angry) Blub blub blub~ Or whatever sounds a fish makes...
- [TEMP] (embarrassed) Ta-da! Net-san, now in fish! …Don't laugh.

## fih_off
> When: FIH mode is turned off, and she walks back in without the suit. Speech bubble. 2-4 lines.
- [TEMP] (relaxed) Phew~ that suit was getting stuffy.
- [TEMP] (pouting) Back to normal! …You liked the fish better, didn't you. (¬_¬)
- (angry) Still don't see how this helps you study...
