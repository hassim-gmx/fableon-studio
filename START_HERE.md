# Start here: StoryForge kickoff pack

## 1. Put the pack in your repo
Unzip into the root of an empty Git repository. You should have:

```
CLAUDE.md                       standing rules Claude Code reads every session
docs/KICKOFF.md                 the full kickoff prompt: vision, constraints, architecture, phased plan
docs/PROGRESS.md                progress log Claude Code keeps updated
docs/brief/                     brief PDF, sample Shot Planner, sample storyboard and keyframe
docs/mockup/storyforge-mockup.html   clickable UI mockup (UX source of truth)
docs/setup/StoryForge_Setup_Tracker.xlsx   accounts and env variables tracker
docs/adr/                       decision records (empty)
```

## 2. Add the three planning docs (export from claude.ai)
Open each doc, download as Markdown, and save with these exact names:

| Doc | Save as |
| --- | --- |
| StoryForge: Track 02 Build Plan & Architecture | `docs/01-plan-architecture.md` |
| StoryForge: Production Stack, DevOps & Hosting | `docs/02-production-stack.md` |
| StoryForge: Accounts, API Keys & Env Setup Guide | `docs/03-accounts-env-setup.md` |

## 3. Before the first session
- Create the accounts in `docs/03-accounts-env-setup.md` (at least the Must rows in the tracker).
- Do not paste keys into Claude Code chat. Put them in `.env` yourself after Phase 0 creates `.env.example`.

## 4. Start Claude Code in the repo root and paste this as the first message

```
Read CLAUDE.md and docs/KICKOFF.md completely, then every reference file listed in KICKOFF section 1, and open docs/mockup/storyforge-mockup.html to understand every screen. Then do KICKOFF section 8: give me your understanding of the product, the gaps or contradictions you found, your questions, and the detailed Phase 0 plan. Do not write any code or files until I approve the plan.
```

## 5. Each phase after that
Approve the plan, let it build, check the acceptance list in KICKOFF section 7, then say: `Phase N approved. Plan Phase N+1.`
