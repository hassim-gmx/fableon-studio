# FABLEON pitch script (about 12 to 13 minutes)

Deck: "FABLEON: the pitch", 12 slides. The story is simple: the brief names the pain, and every slide
shows one pain, how FABLEON answers it, and the proof from a real run. Speak at a calm pace, about
130 words a minute. Pauses are marked *(pause)*. Every clip loops by itself while its slide is shown;
let it play and talk over it.

| # | Slide | Clip on screen | Time | Running total |
| --- | --- | --- | --- | --- |
| 1 | Cover: from vision to every frame | none | 0:40 | 0:40 |
| 2 | Why this track exists | none | 1:00 | 1:40 |
| 3 | Meet FABLEON | none | 0:50 | 2:30 |
| 4 | Pain 1: fix one detail, break three others | 01 area fix | 1:40 | 4:10 |
| 5 | Pain 2: the re-prompting loop | 02 Fix all, then 04 lessons on click | 1:30 | 5:40 |
| 6 | Pain 3: nobody can check sixty frames by eye | 03 AI review | 1:15 | 6:55 |
| 7 | Pain 4: drift | 06 boards and keyframes | 1:05 | 8:00 |
| 8 | Pain 5: money | 08 export and cost | 1:05 | 9:05 |
| 9 | Pain 6: time, playable keyframe shots in 27 minutes | 07 animatic | 1:00 | 10:05 |
| 10 | The brief, line by line | none | 0:50 | 10:55 |
| 11 | Built to be bought | none | 1:00 | 11:55 |
| 12 | Thank you and questions | none | 0:45 | 12:40 |

---

## 1. Cover: from vision to every frame (0:40)

Good morning. I'm [your name], and this is FABLEON: from vision to every frame.

FABLEON is AI pre-production for animated film. You give it the approved Shot Planner, and it gives
the studio what the next teams need: an on-model reference library, a storyboard for every scene,
and a final keyframe for every shot, reviewed, priced and approved. *(pause)*

In the next twelve minutes: why this is hard, how FABLEON solves it, and the proof from a real run
on your sample planner.

## 2. Why this track exists (1:00)

Your brief starts with one sentence that every artist in this room has lived. *(read the quote)*

"Generating one beautiful image is easy. Generating sixty where the same boy has the same face, hair
and clothes in every shot is not. People end up re-prompting and checking every frame by eye."

That is the job. And you told us how you would judge it: quality, efficiency, completeness and ease
of use.

Here is our answer to each, measured on your sample planner. Quality: 19 of 19 keyframes approved,
on model. Efficiency: 31 cents per approved keyframe. Completeness: every keyframe, library to final
frames, in 27 minutes. Ease of use: a fix is one click.

Let me take the daily pains one at a time: the pain, how FABLEON answers it, and the proof.

## 3. Meet FABLEON (0:50)

Here is FABLEON in one picture. Four stages.

Read: it reads the planner, checks every count against the planner's own header, and turns it into
a Production Bible that a person approves. Build: the library, style frame first, then characters,
expressions, places and props, and one storyboard per scene. Run: the final keyframes, scene by
scene, each one reviewed by AI and fixed in one click when something is wrong. Deliver: an animatic
that plays the keyframes shot by shot, and an export for the voice and video teams.

Across all of it, a person approves every step that costs money, and sees the price first. Now, the
pains it removes, one at a time.

## 4. Pain 1: fix one detail, break three others (1:40)

This is the pain everyone knows. You ask for one small change, and most AI image tools redraw the
whole picture. The face drifts. The pose moves. The light shifts. You fixed one thing and broke three.

FABLEON never does that. You drag a box around the detail and describe the change. FABLEON cuts out
that area, with a margin of context around it so the model can match the surroundings, and sends
only that patch. When it comes back, our code pastes it into the original with a soft edge.

*(point at the clip)* The model never sees the rest of the frame, so it cannot change it. That is
not a prompt asking it to be careful. It is a guarantee.

And it is cheap: a patch sends far less to the model than a full redraw. Here, about five cents. The
wardrobe check went from fail to pass, the score from 84 to 92.

If you do not like the result, every earlier version is one click away, and going back is free.

## 5. Pain 2: the re-prompting loop (1:30)

The second pain is the loop. Prompt, look, prompt again, and the same mistake comes back. That
happens because most AI image tools forget why the last try failed.

FABLEON's review lists every problem with a suggested change. One click on Fix all repairs all of
them in a single redraw, and FABLEON decides how. If the problem is the whole picture, like the wrong
framing or a missing character, it draws the frame again from the approved references, with every
fix numbered. If the problems are local, like a prop or a hand, it patches them in place. Either way,
the redraw is told exactly why the last version failed.

*(click: the lessons clip replaces the Fix all clip)* Then it remembers. Every mistake the review finds, and every correction a person makes, becomes a
lesson, filed under the character, the shot size or the shot. Later images are told to avoid it, and
later reviews check it closely. The team can read these rules, delete them, or write their own.

*(point at the clip)* Here the review flags Mara's spectacles hiding her eyes. One click on Fix all,
one patch, and the keyframe passes.

We measured it on real failed panels: repeated problems after a redraw fell from five to one. The
sample run taught FABLEON 24 lessons.

## 6. Pain 3: nobody can check sixty frames by eye (1:15)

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

## 7. Pain 4: drift (1:05)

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

## 8. Pain 5: money (1:05)

Efficiency is one of your four criteria, and it is usually a black box.

In FABLEON every cent is known before it is spent and traced after. Every paid button shows its
price. Each project has a budget cap: it warns at seventy percent and stops at ninety. Automatic
retries stop at two, then a person decides. No endless loops.

Every model call goes through one gateway, which writes one ledger row tagged with the shot it
served. That is why the export can show the cost of every shot. *(point at the table)*

The whole sample planner cost five dollars eighty-five: library, storyboards, nineteen keyframes,
every review and every retry. Thirty-one cents per approved keyframe. About twelve percent of the
fifty dollar budget.

## 9. Pain 6: from planner to playable keyframe shots in 27 minutes (1:00)

And time. From planner to playable keyframe shots in twenty-seven minutes: from uploading the PDF to
the last approved keyframe. That includes the time people spent reviewing and approving; the pauses
are left out.

A person approves at every gate: the plan, each library reference, each board, each keyframe. And
you do not have to babysit it. Close the browser in the middle of a run: it keeps going, pauses at
each scene for approval, and even resumes on its own after an outage.

At the end, the animatic plays the approved keyframes shot by shot, at the planner's timing, with
subtitles. *(point at the clip)* They are still frames, ready for the video track: the video team
picks them up from the export. Anyone on the team can comment on the exact moment.

## 10. The brief, line by line (0:50)

Here is your brief, line by line. Read the plan. Build the library. One board per scene. AI review.
Fix one panel. Final images, shown as soon as they are ready. Draft or final quality. A person before
every expensive step, every call logged, retries capped at two. All done.

And both bonuses are built: expression sheets per character, and a continuity check across scenes.

## 11. Built to be bought (1:00)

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

## 12. Thank you and questions (0:45)

To close. FABLEON takes the two things your brief says people hate, re-prompting and checking every
frame by eye, and removes them. *(pause)*

A Shot Planner in, every final frame out: on model, at a known cost, with a person in control of
every step. On your sample: nineteen of nineteen keyframes, in twenty-seven minutes, for five dollars
eighty-five.

You can try it right now at fableon-studio.vercel.app, and the code is on GitHub at
hassim-gmx/fableon-studio. Thank you. I'm happy to take your questions.

---

## If you are asked

- **Why is the area fix cheaper?** Only a crop around the area goes to the image model, with fewer
  reference images than a full redraw, and code does the paste-back for free. A patch costs about
  five cents.
- **Can the area fix change anything outside the box?** No. The model never receives the rest of
  the frame; the paste-back keeps every outside pixel from the original.
- **What if the AI review is wrong?** A person can approve anyway with a reason, change one area, or
  go back to any earlier version. Every decision is recorded.
- **Which models?** OpenAI `gpt-6.2-sol` reads, writes and reviews; `gpt-image-2.6-sunburst` draws.
  Both are called only through FABLEON's gateway.
- **Why 27 minutes, not the clock time?** The run started at 20:27 and the last keyframe was
  approved at 21:10, 43 minutes on the clock. We paused twice, 11 and 5 minutes, while we fixed an
  API issue; the run waited and carried on. Working time was 27 minutes.
- **Where do the cost figures come from?** Real token and image counts from the usage log,
  multiplied by the configured model rates. The OpenAI billing page is the exact figure.
- **Does it scale?** The live build runs on free tiers for the hackathon; the same code is built for
  many studios at once: stateless API, durable workflows, separate worker pools, tenant isolation.
