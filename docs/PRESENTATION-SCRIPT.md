# FABLEON presentation script (about 12 to 13 minutes)

Deck: "FABLEON: what makes it different", 13 slides. Speak at a calm pace, about 130 words a
minute. Times are targets; the total is about 12 minutes 40 seconds. Pauses are marked *(pause)*.

| # | Slide | Time | Running total |
| --- | --- | --- | --- |
| 1 | Cover | 0:40 | 0:40 |
| 2 | The result | 1:10 | 1:50 |
| 3 | The problem | 1:00 | 2:50 |
| 4 | The workflow | 1:00 | 3:50 |
| 5 | The Production Bible | 1:00 | 4:50 |
| 6 | AI review | 1:00 | 5:50 |
| 7 | Fix all | 1:15 | 7:05 |
| 8 | Change one area | 1:00 | 8:05 |
| 9 | Memory and emotion | 1:05 | 9:10 |
| 10 | Cost control | 1:00 | 10:10 |
| 11 | Built for studios, built to scale | 1:05 | 11:15 |
| 12 | Made in code, ready to hand off | 0:45 | 12:00 |
| 13 | Close | 0:40 | 12:40 |

---

## 1. Cover (0:40)

Good morning. This is FABLEON: from vision to every frame.

Every animated film starts with a Shot Planner: a document that lists every scene, every shot,
every character, every line of dialogue and the emotion behind it. FABLEON takes that approved
planner and turns it into the pictures a production actually needs: an on-model reference library,
a storyboard for every scene, and a final keyframe for every shot. *(pause)*

Let me start with what it delivered.

## 2. The result (1:10)

We gave FABLEON the brief's sample planner, "The Boy Who Cried Wolf": three scenes, seventeen shots,
seventy-three seconds of film.

Forty-three minutes later, all nineteen keyframes were approved. That is seventeen shots, plus end
frames for the two shots where the camera moves. Those forty-three minutes include the time people
spent reviewing and approving.

The whole film cost five dollars eighty-five in model calls. That is about thirty-one cents per
approved keyframe, with the library, the storyboards, every review and every retry included.

Nine in ten keyframes were right the first time, and so were eighty-six percent of the library
references. *(pause)* And not a single word in any image was drawn by the image model: every
caption is typeset in code.

So how does it get there?

## 3. The problem (1:00)

Planning a film shot by shot is the easy part. Keeping every frame on model is the hard part.

Anyone who has tried to turn a planner into images, prompt by prompt, hits four walls.

Drift: the boy's face, his clothes, his shepherd's crook change from one shot to the next.

Overacting: image models push every emotion to the maximum. "Worried" comes out as terror.

Blind redraws: you ask for one small fix and two new mistakes appear somewhere else.

And unknown cost: nobody can tell you what a frame cost, or stop the spending before it happens.

FABLEON answers all four. AI checks every image against the plan, and a person approves every step
that costs money.

## 4. The workflow (1:00)

Here is the workflow: nine steps, from import to export.

You upload the planner, and FABLEON reads it. You approve the plan. It draws the library: the style
frame first, then the characters, their expressions, every place at every time of day, and the
props. Then the storyboards, one per scene. Then the keyframe run, scene by scene.

Notice the gates. Every step that spends money waits for a person, and shows its price before it
starts. You can close the browser in the middle of a run: it keeps going, it pauses at each scene
for approval, and it even resumes on its own after an outage.

At the end there is an animatic to play the film, and an export for the next teams.

## 5. The Production Bible (1:00)

The first method is the Production Bible. It is why the images stay consistent.

When FABLEON reads the planner, it checks itself against the planner's own header. On the sample:
three scenes, seventeen shots, thirteen lines of dialogue, seventy-three seconds. Every number
matched before a single image was drawn.

The plan then becomes the Bible: small, versioned files for every character, place and shot, which
a person can edit and approve. Nobody writes prompts by hand. Every image request is assembled in
code from the Bible and the approved references. Even details are handled: when the shot table
says "REN" and the cast table says "Ren Takeda", FABLEON knows it is the same person.

## 6. AI review (1:00)

The second method: every image is reviewed by AI, check by check.

Eleven checks for every panel and keyframe: the story beat, the right characters, their faces,
their clothes and props, the expression, the framing, the place and time of day, continuity with
the neighbouring shots, anatomy, the story's rules, and no text in the image.

And a check never just says "fail". It says what is wrong: "Theo's crook is missing from his right
hand". It suggests the change: "put the wooden crook in his right hand". And it draws a box where
the problem is.

That turns review from a guessing game into a one-click fix.

## 7. Fix all (1:15)

Which brings us to the third method: Fix all.

One click fixes every problem the review found, in a single redraw. And FABLEON decides how to fix
it, not the user.

If the problem is the whole picture, like the wrong framing or a missing character, an edit cannot
fix it, so the panel is drawn again from the references, with every fix numbered. If the problems
are local, like a prop or a hand, they are patched together in one area. Either way, the redraw is
told why the last version failed, so it does not repeat it. *(pause)*

We measured this on real failed panels. Repeated problems after a redraw fell from five to one. And
on the latest sample run, six redraws in total were all it took to get nineteen out of nineteen
keyframes approved.

## 8. Change one area (1:00)

The fourth method answers the most frustrating thing in AI images: you ask for a tiny change, and
the whole picture collapses.

In FABLEON you drag a box around the detail and describe the change. Only a small patch, with a
little context around it, goes to the image model. The model paints just that patch, and then our
code pastes it back with a soft edge.

Every pixel outside the box is the original. The model never sees the rest of the frame, so it
cannot change it. It costs about eight cents, and every earlier version is one click away, for free.

## 9. Memory and emotion (1:05)

Two more methods, both about getting smarter as the film goes on.

First, memory. When a review finds a mistake, or a person makes a correction, FABLEON keeps it as a
lesson, filed under the character, the shot size or the shot. Later images are told to avoid it,
and later reviews check it closely. The team can see these rules, remove them or write their own.

Second, emotion. FABLEON reads the strength of each emotion from the planner's own words. "Bored,
muttered" is a one out of five. "Fake panic, over-acted" is a theatrical three. "Fear, shouting" is
a four. In a family film it never goes past four: no grimaces, no bared teeth. And the reviewer
flags any face that is stronger than asked.

## 10. Cost control (1:00)

Now, money. In FABLEON every cent is known before it is spent, and traced afterwards.

Every paid step shows its price first. Each project has a budget cap: it warns at seventy percent
and stops at ninety. An item is fixed automatically at most twice, then a person decides: no
endless retry loops.

Every model call passes through one gateway. It checks the budget, serves identical requests from a
cache for free, and writes one ledger row per call, tagged with the shot it served. That is how the
export can tell you exactly what each shot cost: thirty-one cents per approved keyframe on the
sample.

## 11. Built for studios, built to scale (1:05)

This is production software, built for a whole team.

Every long job runs as a durable workflow on Temporal. Close the tab, lose a server, have an outage:
the work resumes where it stopped, and nothing is drawn twice. We test exactly that, with a chaos
test that replaces every worker in the middle of a run.

The API is stateless and each kind of work has its own worker pool, so each part scales on its own.
Every studio's data is fenced off at the database level.

And it is built for teams: comments on an exact area of an image or a moment in the animatic,
mentions that land on that spot, roles for owners, editors, reviewers and viewers, live updates in
every open tab, and an audit trail of every approval. More than two hundred and eighty automated
tests run on every change.

## 12. Made in code, ready to hand off (0:45)

Two last things. Image models misspell text, so FABLEON never asks them for any. Boards, captions,
subtitles, review notes and the animatic are all made in code: exact every time, and free.

And when the film is approved, the export is built in about twenty seconds, in the brief's folder
layout, with the usage log and the cost of every shot. It is delivered automatically to the voice
and video teams with a signed webhook.

## 13. Close (0:40)

So that is FABLEON. A Shot Planner in, every final frame out: on model, at a known cost, with a
person in control of every step. Forty-three minutes and under six dollars for the sample film.
*(pause)*

You can try it now at fableon-studio.vercel.app, and the code is on GitHub at
hassim-gmx/fableon-studio. Thank you.

---

## If you are asked

- **Why these models?** OpenAI `gpt-6.2-sol` reads, writes and reviews; `gpt-image-2.6-sunburst`
  draws. Both are called only through FABLEON's gateway.
- **Where do the cost figures come from?** Real token and image counts from the usage log,
  multiplied by the configured model rates. The OpenAI billing page is the exact figure.
- **What if the AI is wrong?** A person can approve anyway with a reason, change one area, or
  revert to any earlier version. Every decision is recorded.
- **Does it scale?** The live build runs on free tiers for the hackathon; the same code is
  designed for many studios at once: stateless API, durable workflows, separate worker pools,
  tenant isolation.
