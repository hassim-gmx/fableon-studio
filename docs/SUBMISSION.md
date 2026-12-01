# Submission: Track 02

Due Sunday 29 Nov 2026, 9 PM IST. What the brief asks for, and where it is.

| Item | Brief asks | Where |
| --- | --- | --- |
| Code | A repository with a short README: how to run it, which models it calls, where keys go | This repository. `README.md`: Run it locally, Models it calls, Where keys go, Export and hand-off |
| Demo | A video of 3 minutes or less, a person using the product from input to output | Script: `docs/DEMO.md`. Record and upload; add the link below |
| Outputs | What the product produced from the sample input | The Export step on the sample project: one ZIP (library/, storyboards/ with review notes, keyframes/, subtitles/, manifest.json). Attach the ZIP or a link to it |
| Usage log | A CSV of every model call: shot ID, step, model, tokens or GPU seconds, cost; total cost per shot | In the same ZIP: `usage-log.csv` (the brief's exact columns) and `cost-per-shot.csv`. Both total the ledger exactly |

Links to fill in before submitting:

- Live product: https://fableon-studio.vercel.app (sign in with Google or email)
- Repository: https://github.com/hassim-gmx/fableon-studio (default branch must contain the final work)
- Demo video:
- Outputs ZIP:

## Requirements checklist

| # | Requirement | Status |
| --- | --- | --- |
| 01 | Read the plan: every character, location and shot | Done (Import, Plan and Bible) |
| 02 | Build the library; use an uploaded reference or generate one; creator approves; reused in every image | Done |
| 03 | One board per scene, one 16:9 panel per shot, captioned with shot ID, action and dialogue | Done (captions composed in code) |
| 04 | AI review of every panel against the plan | Done (per check, with what is wrong and a suggested fix) |
| 05 | Fix single panels with a short comment | Done (whole panel, or one area as a patch) |
| 06 | One high-quality 16:9 image per shot from its approved panel and the references; show each as soon as it is ready | Done (keyframe run, live monitor) |
| 07 | Draft or final quality setting | Done (Draft, Standard, High on the run) |
| Checkpoints | Each reference, each storyboard, each final image approved by a person | Done |
| Rule 01 | Log every model call with tokens and cost, tagged with the shot ID | Done (gateway, `usage_log`) |
| Rule 02 | A person approves before every expensive step | Done (estimates on every expensive button) |
| Rule 03 | Keys private, never committed | Done (gitleaks in CI) |
| Rule 04 | At most 2 automatic attempts, then a person | Done (gateway refuses attempt 3) |
| Bonus | Expression sheets; continuity check across scenes | Done (faces the story needs; continuity in every review) |

## Results on the sample

Latest end-to-end run of the sample planner (29 Nov 2026):

- 3 scenes, 17 shots, 73 s; 35 library references, 3 boards and 19 keyframes (2 end frames), all
  approved; export of 69 files.
- Model spend for the run: $5.85 in 168 logged calls (94 images); about $0.31 per approved keyframe
  with the library, boards and every retry included.
- Right first time: 86% of library references (30 of 35), 76% of panels (13 of 17), 89% of
  keyframes (17 of 19). The rest were fixed by 5 library fixes, 4 panel redraws and 2 keyframe
  redraws.
- 27 minutes of working time from uploading the PDF to the last approved keyframe, including review time (43 on the clock, with a 16-minute pause in between).

## Before submitting

1. Merge the phase branches into `main` (each phase is a branch on top of the previous one;
   `feature/phase-9-hardening` contains everything) so the default branch has the final code.
2. Build a fresh export on the Export step and download the ZIP.
3. Record the demo with `docs/DEMO.md`; upload it.
4. Fill in the links above.
