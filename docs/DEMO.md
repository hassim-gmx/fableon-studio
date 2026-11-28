# Demo video script (under 3 minutes)

What the video shows (the brief's ask): a person using StoryForge from input to output on the sample
planner, "The Boy Who Cried Wolf". About 330 words of voiceover, so there is room to breathe.

Record on the live product, https://storyforge-studio-lemon.vercel.app. If it is down or slow,
record the same steps on the local stack (`pnpm dev`, http://localhost:3000); the screens are the
same.

## Before you record (about 15 minutes)

**Data**

1. On the finished project ("The Boy Who Cried Wolf"):
   - Export step: click **Build the export** and wait for **Ready**. Download the ZIP once and unzip
     it in Finder, so the folder is ready to show at the end.
   - Review keyframes: find one keyframe with a small visible flaw to fix live (S01_SH03 end, or any
     tile outlined in orange). Note which one.
   - Storyboards: pick a panel whose AI review shows "What is wrong" and "Suggested change" (one you
     redrew earlier, for example S02_SH04). Note which one.
2. Have `docs/brief/Shot-Planner_The-Boy-Who-Cried-Wolf.pdf` on the Desktop for the upload.
3. Spend for the take: reading the planner (about $0.08) and one keyframe area redraw (about $0.08).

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
| 1 | 0:00 to 0:12 | Home. Rest on the project card, the Waiting on you list and Recent activity. | "This is StoryForge. You give it an approved Shot Planner, and it gives you an on-model reference library, a storyboard for every scene, and a final keyframe for every shot. A person approves every step that costs money." |
| 2 | 0:12 to 0:30 | Click **New project**. Name it "Wolf demo", drop the PDF, click Create. Import shows "Reading the planner". *Pause.* (Cut the wait.) Import shows 3 scenes, 17 shots, 13 lines, 73 s, and Villagers suggested. | "I'll start a new project with the sample planner. It reads the PDF and checks itself against the planner's own header: three scenes, seventeen shots, thirteen lines of dialogue, seventy-three seconds. It also spotted villagers in the shots who aren't in the cast table." |
| 3 | 0:30 to 0:42 | Click **Plan and Bible**. Open Theo's character file, then one shot file. Hover the Approve button without clicking. | "The plan becomes the Production Bible: small, versioned files for every character, place and shot. Every prompt is built from these, and every review is graded against them." |
| 4 | 0:42 to 1:05 | Switch to the finished project. **Library**: scroll Style, Characters, Expression sheets, Environments. Click Ben's image to open it full size; show the AI review. Close. | "Here's the same story, further along. The style frame came first, then the characters, expression sheets for only the faces the story needs, each place at each time of day, and the props. Every image is reviewed attribute by attribute, fixed automatically once if it fails, and then a person approves it." |
| 5 | 1:05 to 1:30 | **Storyboards**, scene S03. Let the board sit for a second. Open the panel you noted. In AI review, open a failed check to show "What is wrong" and "Suggested change", and point at the suggestion chips. | "One board per scene, with captions laid out in code, never drawn by the image model. Open any panel and the review says exactly what is wrong and how to fix it, with a suggested redraw ready to click." |
| 6 | 1:30 to 1:50 | **Keyframe run**: show the summary row (keyframes, cost) and Scene by scene selected. Then **Run monitor**: the finished run, per-scene progress and thumbnails, the activity feed. | "Once the boards are approved, the keyframe run shows the cost and time before anything is drawn. It runs scene by scene, pausing for approval at each gate, and it keeps going if you close the tab." |
| 7 | 1:50 to 2:20 | **Review keyframes**: open the keyframe you noted. Click **Compare** to show panel against keyframe. Back to AI review. Pick the dashed-box tool, drag around the flaw, type the change, click **Redraw area**. *Pause.* (Cut the wait, about 40 s.) Show the new version: only the box changed. | "Each keyframe is checked against its approved panel. If one detail is off, I drag a box around it and describe the change. Only that patch is redrawn, for about eight cents, and every pixel outside the box stays exactly as it was." |
| 8 | 2:20 to 2:38 | **Animatic**: choose S03, press Play for about 6 seconds with subtitles on. Click **Comment at this moment**, type "Hold this beat a little longer", Comment. A dot appears on the timeline. | "The animatic plays the keyframes at the planner's timing, with subtitles for each scene. Anyone can comment at a moment, and the whole team sees it on the timeline." |
| 9 | 2:38 to 2:58 | **Export**: the four figures and the cost-per-shot table. Then cut to Finder with the unzipped folder: library, storyboards, keyframes, subtitles, usage-log.csv. | "The export matches the brief's folders, with the usage log and the cost of every shot. The whole sample cost eight dollars fifty in model calls, about forty-five cents per approved keyframe, and every call is logged." |

Total: about 2:58 with the two waits cut. If you run long, shorten shot 4 (skip opening Ben) and
shot 6 (skip the pre-flight).

## Editing

- Two cuts: the planner reading (shot 2) and the area redraw (shot 7). A plain jump cut is fine;
  no "40 seconds later" caption needed.
- Optional zoom-ins (2x, 1 second each): the header counts in shot 2, "What is wrong" in shot 5,
  the patched area in shot 7, the per-keyframe cost in shot 9.
- Export 1080p, under 3:00. Name it `storyforge-demo.mp4`.

## If something goes wrong

| Problem | Do this |
| --- | --- |
| The live site does not load or a step spins | Railway's free plan may have paused it. Record on `pnpm dev` locally instead; the steps are identical. |
| Reading the planner fails | Click **Read again** on Import. If it fails twice, show the finished project's Import step for shot 2. |
| The area redraw takes over a minute | Keep recording; it finishes in the background. Cut the wait. |
| An older version thumbnail is blank on the live site | Expected: older versions were not copied to hosted storage. Stay on current versions. |
| The "Development mode" badge shows on sign-in | Expected on Clerk development keys; start recording after sign-in. |

## After recording

1. Tell me, so the take's spend (about $0.16) goes into `docs/SPEND.md` and the usage sheet.
2. Upload the video and paste its link into `docs/SUBMISSION.md`.
3. Delete the "Wolf demo" project if you don't want it in the judges' view.

## Numbers to quote

Sample project as of 29 Nov 2026: $8.50 in model calls for the project (238 logged calls); $0.447
per approved keyframe including the library, boards and every retry; 19 keyframes (17 shots plus 2
end frames for moving shots); 47% of panels and 74% of keyframes right first time.
