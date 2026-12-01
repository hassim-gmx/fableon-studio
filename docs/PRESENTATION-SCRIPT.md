# FABLEON pitch script (about 12 to 13 minutes)

Deck: "FABLEON: the pitch", 11 slides. The story is simple: the brief names the pain, and every slide
shows one pain, how FABLEON answers it, and the proof from a real run. Speak at a calm pace, about
130 words a minute. Pauses are marked *(pause)*. Every clip loops by itself while its slide is shown;
let it play and talk over it.

| # | Slide | Clip on screen | Time | Running total |
| --- | --- | --- | --- | --- |
| 1 | Fix one thing. Nothing else moves. | 01 area fix | 1:00 | 1:00 |
| 2 | Why this track exists | none | 1:00 | 2:00 |
| 3 | Pain 1: fix one detail, break three others | 01 area fix | 1:40 | 3:40 |
| 4 | Pain 2: the re-prompting loop | 02 Fix all | 1:40 | 5:20 |
| 5 | Pain 3: nobody can check sixty frames by eye | 03 AI review | 1:15 | 6:35 |
| 6 | Pain 4: drift | 06 boards and keyframes | 1:10 | 7:45 |
| 7 | Pain 5: money | 08 export and cost | 1:10 | 8:55 |
| 8 | Pain 6: time | 07 animatic | 1:00 | 9:55 |
| 9 | The brief, line by line | none | 0:50 | 10:45 |
| 10 | Built to be bought | none | 1:05 | 11:50 |
| 11 | Close | none | 0:40 | 12:30 |

---

## 1. Fix one thing. Nothing else moves. (1:00)

*(Let the clip play for three seconds before you speak.)*

Watch this panel. The review says the red cord is on the sword, not on his wrist. *(pause)*

I draw a box around it, and I type what I want. One line. Redraw area.

Only that patch goes to the image model. The rest of the frame is never sent, so it cannot change.
His face, his pose, the rain, the shrine: every pixel outside the box is exactly as it was.

The review score goes from 84 to 92. The failed check now passes. It cost about five cents.

Good morning. This is FABLEON: from vision to every frame.

## 2. Why this track exists (1:00)

Your brief starts with one sentence that every artist in this room has lived. *(read the quote)*

"Generating one beautiful image is easy. Generating sixty where the same boy has the same face, hair
and clothes in every shot is not. People end up re-prompting and checking every frame by eye."

That is the job. And you told us how you would judge it: quality, efficiency, completeness and ease
of use.

Here is our answer to each, measured on your sample planner. Quality: 19 of 19 keyframes approved,
on model. Efficiency: 31 cents per approved keyframe. Completeness: the whole film, library to final
frames, in 43 minutes. Ease of use: a fix is one click.

Let me take the daily pains one at a time: the pain, how FABLEON answers it, and the proof.

## 3. Pain 1: fix one detail, break three others (1:40)

This is the pain everyone knows. You ask for one small change, and most AI image tools redraw the
whole picture. The face drifts. The pose moves. The light shifts. You fixed one thing and broke three.

FABLEON never does that. You drag a box around the detail and describe the change. FABLEON cuts out
that area, with a margin of context around it so the model can match the surroundings, and sends
only that patch. When it comes back, our code pastes it into the original with a soft edge.

*(point at the clip)* The model never sees the rest of the frame, so it cannot change it. That is
not a prompt asking it to be careful. It is a guarantee.

And it is cheaper: a small patch costs a fraction of a full redraw. Here, about five cents. The
wardrobe check went from fail to pass, the score from 84 to 92.

If you do not like the result, every earlier version is one click away, and going back is free.

## 4. Pain 2: the re-prompting loop (1:40)

The second pain is the loop. Prompt, look, prompt again, and the same mistake comes back. That
happens because most AI image tools forget why the last try failed.

FABLEON's review lists every problem with a suggested change. One click on Fix all repairs all of
them in a single redraw, and FABLEON decides how. If the problem is the whole picture, like the wrong
framing or a missing character, it draws the frame again from the approved references, with every
fix numbered. If the problems are local, like a prop or a hand, it patches them in place. Either way,
the redraw is told exactly why the last version failed.

Then it remembers. Every mistake the review finds, and every correction a person makes, becomes a
lesson, filed under the character, the shot size or the shot. Later images are told to avoid it, and
later reviews check it closely. The team can read these rules, delete them, or write their own.

We measured it on real failed panels: repeated problems after a redraw fell from five to one. The
sample film taught FABLEON 24 lessons.

## 5. Pain 3: nobody can check sixty frames by eye (1:15)

Third pain: checking every frame by eye. It is slow, and a wrong prop or an overacted face still
slips through.

FABLEON reviews every panel and every keyframe with eleven checks: the story beat, the right
characters, faces against the references, clothes and props, expression, framing, place and time of
day, continuity with the neighbouring shots, anatomy, the story's rules, and no text in the image.

A check never just says fail. It says what is wrong, it suggests the change, and it draws a box on
the spot. *(point at the clip)*

It even reads how strong each emotion should be from the planner's own words, one to five. "Bored,
muttered" is a one. "Fear, shouting" is a four. So "worried" never comes out as terror.

The result: 89 percent of keyframes were right the first time. People only look at what the AI flags.

## 6. Pain 4: drift (1:10)

Fourth pain: drift. Your brief says it: describing a face in words alone drifts.

So in FABLEON nobody writes prompts. It reads the planner and checks itself against the planner's
own header: three scenes, seventeen shots, thirteen lines of dialogue, seventy-three seconds. All
matched before a single image is drawn.

The plan becomes the Production Bible: small, versioned files for every character, place and shot,
which a person approves. Every image request is assembled in code from the Bible plus the approved
reference images. When the shot table says "REN" and the cast list says "Ren Takeda", FABLEON knows it
is the same person.

*(point at the clip)* One storyboard per scene, and 19 of 19 keyframes approved: the same boy, the
same crook, in every shot.

## 7. Pain 5: money (1:10)

Efficiency is one of your four criteria, and it is usually a black box.

In FABLEON every cent is known before it is spent and traced after. Every paid button shows its
price. Each project has a budget cap: it warns at seventy percent and stops at ninety. Automatic
retries stop at two, then a person decides. No endless loops.

Every model call goes through one gateway, which writes one ledger row tagged with the shot it
served. That is why the export can show the cost of every shot. *(point at the table)*

The whole sample film cost five dollars eighty-five: library, storyboards, nineteen keyframes,
every review and every retry. Thirty-one cents per approved keyframe. About twelve percent of the
fifty dollar budget.

## 8. Pain 6: time (1:00)

And time. From uploading the PDF to the last approved keyframe: forty-three minutes. That includes
the time people spent reviewing and approving.

A person approves at every gate: the plan, each library reference, each board, each keyframe. And
you do not have to babysit it. Close the browser in the middle of a run: it keeps going, pauses at
each scene for approval, and even resumes on its own after an outage.

At the end, the animatic plays the film at the planner's timing, with subtitles. *(point at the
clip)* Anyone on the team can comment on the exact moment.

## 9. The brief, line by line (0:50)

Here is your brief, line by line. Read the plan. Build the library. One board per scene. AI review.
Fix one panel. Final images, shown as soon as they are ready. Draft or final quality. A person before
every expensive step, every call logged, retries capped at two. All done.

And both bonuses are built: expression sheets per character, and a continuity check across scenes.

## 10. Built to be bought (1:05)

Last point. This is not a demo. It is a product a studio can run tomorrow.

Every long job runs as a durable workflow: close the tab, lose a server, and the work resumes where it
stopped. Nothing is drawn twice. The API is stateless and each kind of work has its own worker pool,
so each part scales on its own. Every studio's data is fenced off in the database itself, with roles
from owner to viewer and an audit trail of every approval.

It is made for teams: comments on an exact area of an image or a moment in the animatic, mentions,
live updates in every open tab. The export follows your folder layout in about twenty seconds, with
the usage log and the cost of every shot.

And it is tested: more than 280 automated tests, including a chaos test that replaces every worker
in the middle of a run.

## 11. Close (0:40)

So: no more re-prompting. No more checking every frame by eye. *(pause)*

A Shot Planner in, every final frame out: on model, at a known cost, with a person in control of
every step. Nineteen of nineteen keyframes, in forty-three minutes, for five dollars eighty-five.

You can try it now at fableon-studio.vercel.app, and the code is on GitHub at
hassim-gmx/fableon-studio. Thank you.

---

## If you are asked

- **Why is the area fix cheaper?** Only a small crop goes to the image model, and the output is
  small. Code does the paste-back for free.
- **Can the area fix change anything outside the box?** No. The model never receives the rest of
  the frame; the paste-back keeps every outside pixel from the original.
- **What if the AI review is wrong?** A person can approve anyway with a reason, change one area, or
  go back to any earlier version. Every decision is recorded.
- **Which models?** OpenAI `gpt-6.2-sol` reads, writes and reviews; `gpt-image-2.6-sunburst` draws.
  Both are called only through FABLEON's gateway.
- **Where do the cost figures come from?** Real token and image counts from the usage log,
  multiplied by the configured model rates. The OpenAI billing page is the exact figure.
- **Does it scale?** The live build runs on free tiers for the hackathon; the same code is built for
  many studios at once: stateless API, durable workflows, separate worker pools, tenant isolation.
