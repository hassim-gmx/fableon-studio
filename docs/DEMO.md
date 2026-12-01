# Demo video script (under 3 minutes)

What the video shows (the brief's ask): a person using FABLEON from input to output on the sample
planner, "The Boy Who Cried Wolf". About 390 words of voiceover, so there is room to breathe.

Record on the live product, https://fableon-studio.vercel.app. If it is down or slow,
record the same steps on the local stack (`pnpm dev`, http://localhost:3000); the screens are the
same.

## Before you record (about 15 minutes)

**Data**

1. On the finished project ("The Boy Who Cried Wolf"):
   - Export step: click **Build the export** and wait for **Ready**. Download the ZIP once and unzip
     it in Finder, so the folder is ready to show at the end.
   - Review keyframes: find one keyframe with a small visible flaw to fix live (S01_SH03 end, or any
     tile outlined in orange). Note which one.
   - Storyboards: use S01_SH04 (Theo's fake panic). Its AI review has failed checks, "What is
     wrong", "Suggested change" and a **Fix all** chip, and its Details tab shows the emotion
     strength ("Playful, pretending · strength 3 of 5, clear, pretending"). Boards are approved, so
     the chip is shown, not clicked.
   - Storyboards: open **What the AI has learned** above the scene tabs once, so you know what is in
     it (4 lessons from reviews so far). Leave it closed.
2. Have `docs/brief/Shot-Planner_The-Boy-Who-Cried-Wolf.pdf` on the Desktop for the upload.
3. Spend for the take: reading the planner (about $0.08) and one keyframe area redraw (about $0.08).

- Settings: open the finished project's **Settings** once and check the cost cap shows (set one if
  it says "No cap", for example $20), so shot 6 has a spend bar to show.

**Screen**

- Browser window at 1440 x 900, zoom 100%, light theme (moon button, top right).
- Hide the bookmarks bar; close other tabs; turn on Do Not Disturb.
- Signed in. Open three tabs in order: Home, the finished project's Storyboards step, the finished
  project's Export step.
- Recorder: QuickTime (File > New Screen Recording) or OBS, 30 fps, microphone on. Do one 10-second
  test and listen back.

**Voice**

Speak slowly, about 2.5 words a second. Pause where the script says *pause*: those are cut points.
Do not narrate the mouse ("now I click"); say what the product does.

## Shot list

| # | Time | On screen (what to do) | Say |
| --- | --- | --- | --- |
| 1 | 0:00 to 0:14 | Home. Rest on the project card, the Waiting on you list and Recent activity. | "This is FABLEON: from vision to every frame. You give it an approved Shot Planner, and it gives you an on-model reference library, a storyboard for every scene, and a final keyframe for every shot. A person approves every step that costs money." |
| 2 | 0:14 to 0:30 | Click **New project**. Name it "Wolf demo", drop the PDF, click Create. Import shows "Reading the planner". *Pause.* (Cut the wait.) Import shows 3 scenes, 17 shots, 13 lines, 73 s, and Villagers suggested. | "I'll start a new project with the sample planner. It reads the PDF and checks itself against the planner's own header: three scenes, seventeen shots, thirteen lines of dialogue, seventy-three seconds. It also spotted villagers in the shots who aren't in the cast table." |
| 3 | 0:30 to 0:40 | Click **Plan and Bible**. Open Theo's character file, then one shot file. Hover the Approve button without clicking. | "The plan becomes the Production Bible: small, versioned files for every character, place and shot. Every prompt is built from these, and every review is graded against them." |
| 4 | 0:40 to 0:58 | Switch to the finished project. **Library**: scroll Style, Characters, Expression sheets, Environments. Click Ben's image to open it full size; show the AI review. Close. | "Here's the same story, further along. The style frame came first, then the characters, the faces the story needs, and each place at each time of day. Every image is reviewed, fixed once if it fails, and approved by a person." |
| 5 | 0:58 to 1:35 | **Storyboards**, scene S01. Let the board sit for a second. Open S01_SH04. In AI review, open a failed check to show "What is wrong" and "Suggested change"; hover the **Fix all** chip. Click the **Details** tab and rest on the emotion strength. Close the editor and open **What the AI has learned** for two seconds. | "One board per scene, with captions laid out in code. Open any panel and the review says exactly what is wrong and how to fix it. Fix all fixes every problem in one redraw: a wrong camera is drawn again, a small detail is patched in place. The strength of each emotion comes from the planner's own words: Theo is only pretending to panic, so it stays a playful three out of five. And every correction is remembered, so later shots avoid the same mistake." |
| 6 | 1:35 to 1:52 | **Settings** (rail, below the steps): rest on Budget for two seconds (spend bar and cost cap). Then **Keyframe run**: the summary row (keyframes, cost). Then **Run monitor**: the finished run and the activity feed. | "Every project has a cost cap in Settings. The keyframe run shows the cost and time before anything is drawn, runs scene by scene with a gate at each, and keeps going if you close the tab." |
| 7 | 1:52 to 2:20 | **Review keyframes**: open the keyframe you noted. Click **Compare** to show panel against keyframe. Back to AI review. Pick the dashed-box tool, drag around the flaw, type the change, click **Redraw area**. *Pause.* (Cut the wait, about 40 s.) Show the new version: only the box changed. | "Each keyframe is checked against its approved panel. If one detail is off, I drag a box around it and describe the change. Only that patch is redrawn, for about eight cents, every pixel outside the box stays as it was, and the change is remembered for this shot." |
| 8 | 2:20 to 2:36 | **Animatic**: choose S03, press Play for about 6 seconds with subtitles on. Click **Comment at this moment**, type "Hold this beat a little longer", Comment. A dot appears on the timeline. | "The animatic plays the keyframes at the planner's timing, with subtitles for each scene. Anyone can comment at a moment, and the whole team sees it on the timeline." |
| 9 | 2:36 to 2:58 | **Export**: the four figures and the cost-per-shot table. Then cut to Finder with the unzipped folder: library, storyboards, keyframes, subtitles, usage-log.csv. | "The export matches the brief's folders, with the usage log and the cost of every shot. The whole sample cost under six dollars in model calls, about thirty cents per approved keyframe, and every call is logged." |

Total: about 2:58 with the two waits cut. If you run long, shorten shot 4 (skip opening Ben) and
shot 6 (skip the pre-flight). Keep shot 5 whole: it shows the newest features.

## Editing

- Two cuts: the planner reading (shot 2) and the area redraw (shot 7). A plain jump cut is fine;
  no "40 seconds later" caption needed.
- Optional zoom-ins (2x, 1 second each): the header counts in shot 2, "What is wrong", the Fix all
  chip and "strength 3 of 5" in shot 5, the patched area in shot 7, the per-keyframe cost in shot 9.
- Export 1080p, under 3:00. Name it `storyforge-demo.mp4`.

## If something goes wrong

| Problem | Do this |
| --- | --- |
| The live site does not load or a step spins | Railway's free plan may have paused it. Record on `pnpm dev` locally instead; the steps are identical. |
| Reading the planner fails | Click **Read again** on Import. If it fails twice, show the finished project's Import step for shot 2. |
| The area redraw takes over a minute | Keep recording; it finishes in the background. Cut the wait. |
| S01_SH04 shows no Fix all chip | Its review passed after a change. Open any panel with an orange chip on the board (S03_SH04 also failed) and use that instead. |
| What the AI has learned is empty | The live site may be on an older build: hard refresh. Lessons are added by every review, so it fills as you work. |
| An older version thumbnail is blank on the live site | Expected: older versions were not copied to hosted storage. Stay on current versions. |
| The "Development mode" badge shows on sign-in | Expected on Clerk development keys; start recording after sign-in. |

## After recording

1. Tell me, so the take's spend (about $0.16) goes into `docs/SPEND.md` and the usage sheet.
2. Upload the video and paste its link into `docs/SUBMISSION.md`.
3. Delete the "Wolf demo" project if you don't want it in the judges' view: **Settings** > **Delete
   project**, type its name, delete. It is refused while the planner is still being read.

## Numbers to quote

Latest sample run, 29 Nov 2026: $5.85 in model calls (168 logged calls); about $0.31 per approved
keyframe including the library, boards and every retry; 19 of 19 keyframes approved (17 shots plus 2
end frames for moving shots); right first time: 86% of library references, 76% of panels and 89% of
keyframes; 27 minutes of working time from PDF to the last approved keyframe (43 on the clock, 16 minutes paused). Redraws after the Fix all change, on 5 real failed panels: problems repeated after
a redraw fell from 5 to 1, and passes after one redraw rose from 2 to 3. Read the final cost figures
off the Export screen after rebuilding the export.
