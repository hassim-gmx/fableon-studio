# StoryForge: Track 02 Build Plan & Architecture

Nov 27, 2026 · @Hassim

## v2: what changed and why

v2 turns StoryForge from a click-through studio into an automated production line. The creator touches it at five points: approve the plan, approve the library, approve each storyboard, press Start on the keyframe run, and bulk-approve the results. Everything between those points generates, reviews itself and regenerates without a human.

| Area | v1 | v2 |
| --- | --- | --- |
| Plan intake | Typed JSON plan | **Production Bible**: versioned memory files per film, character, location, scene and shot, read by every prompt and every review (section 4b) |
| Library | Generate, creator approves | Generate, AI reviews each attribute against the Bible, auto-regenerates failures, then the creator approves |
| Storyboards | Generate, review, creator fixes | All scenes generate and self-correct before the creator sees them; creator reviews and requests changes per panel |
| Keyframes | One click per batch, live | **Pre-flight summary, then a background cloud job** that can run overnight, with an agent review on every keyframe and a notification when done (section 6b) |
| Orchestration | BullMQ queues | Durable workflows (Temporal) that survive restarts and wait days for approvals |
| Model calls | Synchronous only | Two lanes: Live (sync, streams) and Overnight (OpenAI Batch API, 50% cheaper) |
| Output | Folder export | Folder export plus an import manifest the Voice and Video tracks can consume |

**Three rules from the brief that v2 keeps, on purpose**

- **A person approves before every expensive step.** The keyframe pre-flight screen is that approval: the creator sees counts, characters and cost, then presses Start.
- **Automatic retries stop at 2.** Every auto-regeneration loop (library, panels, keyframes) is capped at 2 attempts, then the item is flagged "Needs you" instead of burning budget.
- **Each final image is approved.** Keyframes that pass the agent review arrive pre-checked; the creator approves them in bulk with one click and only looks closely at the flagged ones.

**Keyframe count rule.** Every shot gets one keyframe (what the brief requires). Shots with camera movement or a clear action change also get an end keyframe, so the Video track can interpolate start to end. In the sample, S01\_SH03 (slow push-in) and S03\_SH05 (tracking left) qualify, so the run is **17 shots, 19 keyframes**. End frames are a toggle on the pre-flight screen.

## 1. What we are actually solving

The hard problem is not making a pretty image. It is keeping Theo the same boy across 17 shots, in the right place, with the right face, at the lowest cost per approved final image. Everything in this plan serves those two numbers: on-model rate and cost per final.

**How we are judged, and what each criterion means for the build**

| Criterion | What judges will look at | What we build for it |
| --- | --- | --- |
| Quality | Same face, hair, tunic, crook in every shot; panels match the plan | Reference library attached to every call, locked style frame, AI review per panel |
| Efficiency | Cost per approved final image, retries included | Low quality drafts, single panel regen, cost ledger, budget guard |
| Completeness | Library, 3 boards, 17 finals from the sample plan | One end to end run on the sample, all deliverable folders exported |
| Ease of use | Approve a board, fix one panel, fast and clear | One-click approve, click panel + one line comment, live updates |

**The input, read closely**

- 3 scenes, 17 shots: S01 has 7, S02 has 4, S03 has 6. Note S02 has only 4 panels, below the brief's 6 to 10 range. The board layout must adapt (2x2) instead of breaking or padding.
- 4 named characters (Theo, Mara, Ben, the wolf) plus unnamed **villagers** in S01\_SH05, S01\_SH06, S02\_SH03, S03\_SH04. Villagers are not in the character table, so we create one extras reference to stop the crowd changing every shot.
- 3 locations, but each scene has a different time of day: morning, afternoon, dusk into night. The location reference stays neutral daylight; lighting comes from the scene, not the reference.
- 13 dialogue lines with delivery notes ("voice cracking", "over-acted"). We use these to drive facial expression, not only the caption.
- Creator's intent sets the style: warm, hand-painted, animated. First two cries playful, the third has to hurt. Nobody is eaten.

**What the sample output tells us**

- The board is a 3x2 grid of full-colour painted panels, not rough sketches. Captions sit under each panel: shot ID, framing, action, then dialogue in italics.
- Captions are clean typography. We will never ask the image model to render text. Panels are generated one by one, then our code composes the board. This is also what makes single panel regeneration possible.
- The final keyframe for S03\_SH03 keeps the board's composition but adds detail, lighting and texture. So the approved panel is the composition input for the final.

**Hard constraints**

- Models: gpt-6.2-sol (text and vision) and gpt-image-2.6-sunburst (images). $50 OpenAI budget. Modal has $30 free GPU credit, optional.
- Rules: log every call tagged with shot ID; a person approves before every expensive step; cap automatic retries at 2, then hand to a person; keys never in the repo.
- Deadline: submissions close Sunday 29 Nov, 9 PM. Deliver repo + README, a demo video under 3 minutes, outputs, and the usage log CSV with cost per shot.

## 2. The product: StoryForge

StoryForge turns an approved Shot Planner into an on-model reference library, one storyboard per scene and one final keyframe per shot, with a human gate before every expensive step and a live cost meter on every screen.

**Positioning in one line:** a continuity engine for AI storyboards. Other tools generate images; we guarantee the same character shows up in shot 17 as in shot 1, and we show what that cost.

**Core principles**

1. **References, not adjectives.** Every image call carries the approved reference images for whoever is in the shot. Words alone drift.
2. **Generate small, compose in code.** Panels are separate 16:9 images. Boards, captions, layouts and exports are composed by our code. Text never comes from the image model.
3. **Pay only for approved work.** Drafts at low quality, finals at high quality only after the board is approved. A fix regenerates one panel, never the board.
4. **Every call is a ledger entry.** One model gateway. Nothing calls OpenAI directly, so nothing escapes the log or the budget guard.
5. **Humans decide, AI checks.** The reviewer flags problems and proposes fixes. The creator approves.

**Scope: built for scale, shipped for Sunday**

The architecture is multi-tenant and horizontally scalable from day one: stateless API, queue-backed workers, object storage, idempotent jobs, per-tenant rate limits and cost ledger. That design costs nothing extra to write correctly now. What we do not spend hackathon hours on is cluster ops. The same code runs on a small managed footprint for the demo and scales by adding worker replicas.

| Layer | Hackathon deploy | Production at scale |
| --- | --- | --- |
| API + web | 1 instance (Vercel / Railway) | Autoscaled stateless pods behind a load balancer + CDN |
| Workflow engine | Temporal Cloud (or dev server) + 1 Redis for cache | Temporal Cloud, a task queue per worker pool, per-tenant fairness |
| Workers | 1 to 2 replicas | Autoscale on queue depth, separate pools for image, vision, text |
| Database | Managed Postgres | Postgres with read replicas, partitioned usage ledger |
| Storage | S3-compatible bucket (R2) | Same, with CDN and lifecycle rules for drafts |
| Model access | One team key | Key pool, Live and Overnight (Batch API) lanes, rate-limit aware scheduler |

## 3. End-to-end pipeline

Six stages, five human decisions. Every generating stage now reviews its own output against the Production Bible and regenerates what fails, so the creator only sees work that already passed a check.

&#91;embedded content: StoryForge pipeline · 7 stages, 6 human gates\]

Read it top down: the left column runs on its own, including its review and fix loops; the right column is the only place a person spends time.

**Stage details**

1. **Read and enrich the plan.** PDF text is extracted in code, then gpt-6.2-sol writes the Production Bible (section 4b): typed files for the film, every character, location, scene and shot, plus a continuity ledger. A validator checks shot IDs, cast and location references, and the PDF header counts (3 / 17 / 13 / 73 s). The creator approves plan and Bible together.
2. **Build the library, self-checked.** Style frame, characters, villagers and locations generate in parallel. Each image is reviewed attribute by attribute against its Bible file (hair, freckles, tunic colour, crook, and so on). Failures regenerate automatically with the reviewer's correction, up to 2 times. The approved image is then captioned back into the Bible, so text and picture agree from here on.
3. **Storyboard every scene.** The pilot scene boards first; after it passes review the other scenes follow with the pilot's panels as extra references. Each panel is checked against its shot file and its neighbours, and failing panels regenerate on their own. The creator then reviews each board and can request a change on any single panel.
4. **Keyframe pre-flight.** Once every board is approved, the system plans the run: scenes, shots, keyframes, characters and locations involved, cost estimate, time estimate, and lane (Live or Overnight).
5. **Keyframe run in the cloud.** A durable workflow generates every keyframe at high quality, runs the agent review on each, regenerates failures up to 2 times, and notifies the creator when the run finishes (section 6b).
6. **Import and export.** Approved keyframes go out in the brief's folder layout, with review notes, the usage log, and a JSON manifest the Voice and Video tracks can import directly.

**State machine (every asset, panel and final follows it)**

| State | Meaning | Next |
| --- | --- | --- |
| queued | Job waiting for a worker | generating |
| generating | Model call in flight | in\_review or failed |
| in\_review | AI check running (panels only) | awaiting\_approval |
| awaiting\_approval | Waiting on the creator | approved or rejected |
| rejected | One comment attached | queued, with feedback applied |
| failed | Error or 2 failed auto attempts | needs\_human |
| approved | Locked; downstream jobs may start | (terminal) |

An approved upstream item is immutable. If the creator later changes Theo's reference, every panel and final that used it is marked stale, not silently regenerated. The creator decides what to redo, and sees the cost first.

## 4. System architecture

Stateless API, durable workflows, pooled workers, one model gateway, and two external compute lanes. Each tier scales on its own, so the code we demo on Sunday is the code that runs thousands of overnight keyframe jobs; only replica counts change.

&#91;embedded content: StoryForge system architecture · stateless tiers, shared state, one gateway\]

Approvals reach the workflow engine as signals, so a run can wait days for a creator and resume exactly where it stopped. The browser and the workers never call OpenAI or Modal directly.

**Why a workflow engine now.** An overnight run of 50 keyframes is hours of work with review loops and retries inside it. A plain queue loses track of that if a worker restarts. Temporal stores every step, retries activities with backoff, and lets the Keyframe-run workflow sleep until the Batch API finishes, at no compute cost while it waits.

**Two lanes, one interface.** The gateway routes each image or review call to the **Live lane** (synchronous API, results stream to the UI, full price) or the **Overnight lane** (OpenAI Batch API: [50% cheaper, results within 24 hours, often sooner](https://developers.openai.com/api/docs/guides/batch.md)). The workflow code is the same; only the lane flag changes. The hackathon demo uses Live so judges see images appear; production defaults keyframe runs to Overnight.

Tools, libraries, DevOps and the hosting plan now live in the companion doc: Doc

**Data model (core tables)**

| Table | Key fields | Purpose |
| --- | --- | --- |
| project | tenant\_id, title, quality\_mode, budget\_usd, status | One film per project |
| bible\_file | project\_id, path (film, characters/theo, shots/S03\_SH03), version, json, approved\_at | The Production Bible, versioned file by file (section 4b) |
| asset | kind (character, extra, location, style, expression), slug, bible\_path, source (upload or generated), status | Library entries such as theo, hillside-pasture |
| asset\_version | asset\_id, image\_key, quality, prompt\_hash, review\_id | Every candidate and the locked reference |
| scene / shot | code (S03, S03\_SH03), time\_of\_day, framing, camera, characters, location, keyframe\_plan (start, end) | Structured plan rows the prompt builder reads |
| panel\_version | shot\_id, image\_key, prompt\_spec\_json, input\_refs, parent\_version\_id, review\_id, status | Storyboard panels with their exact inputs |
| keyframe\_run | project\_id, lane (live or overnight), counts, cost\_estimate, cost\_actual, eta, status, started\_by | One row per pre-flight approval and run |
| keyframe | run\_id, shot\_id, slot (start or end), attempt, image\_key, review\_id, status | Each keyframe and its retries |
| review | target (asset, panel, keyframe), version\_id, checks\_json, scores\_json, verdict, fix\_delta | Every AI review result, kept for audit and tuning |
| batch\_job | run\_id, openai\_batch\_id, model, endpoint, request\_count, status, input\_file, output\_file | Tracks Overnight lane submissions |
| approval | entity, version\_id, decision, comment, actor, at | Audit trail for every gate |
| notification | user\_id, channel (email, in-app, Slack, push), event, sent\_at | Run started, needs you, run finished |
| usage\_log | time, shot\_id, step, model, input\_tokens, output\_tokens, images, gpu\_seconds, cost\_usd, lane, attempt | The brief's ledger, partitioned by month in production |

**Reliability and scale rules**

- **Idempotent jobs.** Job key = hash of entity, version, prompt spec, reference versions and quality. A double click or a retried message is a no-op, and the same key powers the image cache.
- **Retries that respect the rules.** Rate-limit (429) backoff does not count as an attempt; a bad output does. After 2 failed attempts the job dead-letters to needs\_human.
- **Separate worker pools** for text, vision, image and compose, so a 30-second image render never blocks a 1-second caption job.
- **Fair queuing per tenant** and a token bucket per model and key, so one large project cannot starve others or trip org-level rate limits.
- **Tenant isolation** with tenant\_id on every row and row-level security; presigned URLs expire; keys live only in the secrets manager, never in the client or the repo.
- **Storage lifecycle.** Content-addressed keys; drafts expire after 30 days in production, approved references and finals are kept.

**Model gateway contract**

```markdown
gateway.image({ projectId, shotId, step, promptSpec, refs[], quality, size, lane }) -> { imageKey, usage }
gateway.text({ projectId, shotId, step, messages, schema, lane }) -> { json, usage }
gateway.vision({ projectId, shotId, step, images[], messages, schema, lane }) -> { json, usage }
gateway.score({ projectId, shotId, image, refs[] }) -> { identity, quality, gpuSeconds }   // Modal

Live lane:      budget check -> cache lookup -> rate limit -> OpenAI sync -> usage_log -> return
Overnight lane: budget check -> cache lookup -> append to JSONL -> submit batch -> workflow sleeps
                -> batch done -> split results by custom_id (= keyframe id) -> usage_log per row -> return
```

## 4b. Production Bible: the project's memory

The Shot Planner is a few lines per character; a reviewer needs a checklist. The Production Bible turns the plan into small, versioned memory files that every prompt is built from and every review is graded against, so "utmost accuracy" has something concrete to measure.

**File layout per project**

```markdown
bible/
  film.json              title, logline, creator intent, style rules, tone per scene, hard story rules
  style.json             palette, brush texture, line weight, lighting language, locked style frame id
  characters/theo.json   canonical attribute checklist, signature props, expression map, ref image ids
  characters/mara.json   ...
  characters/villagers.json
  locations/hillside-pasture.json   landmarks, layout (oak left of wall, forest on one side), lighting per time of day
  scenes/S03.json        time of day progression, cast present, prop and wardrobe state in and out
  shots/S03_SH03.json    normalised shot spec, derived expression, camera, keyframe plan (start, end)
  continuity.json        cross-scene ledger: who holds what, wardrobe, lighting, open threads
```

**What a character file looks like (trimmed)**

```markdown
{ "id": "theo", "age": 10, "role": "shepherd boy",
  "must_have": ["tousled chestnut-brown hair", "freckles across nose and cheeks", "big brown eyes",
                "oversized mustard-yellow wool tunic, sleeves rolled", "brown belt", "olive trousers",
                "worn leather boots", "wooden crook taller than him"],
  "must_not": ["different hair colour", "modern clothing", "crook missing in pasture shots"],
  "expressions": { "bored": "heavy lids, chin in hand", "panic": "wide eyes, tears, mouth open shouting" },
  "refs": { "main": "asset_version:theo@v3", "crying": "asset_version:theo-crying@v1" },
  "visual_caption": "filled in from the approved reference image" }
```

**How each stage uses it**

| Stage | Reads | Writes back |
| --- | --- | --- |
| Library generation | characters/*, locations/*, style.json | visual\_caption from the approved image, ref ids |
| Library review | must\_have and must\_not as a scored checklist | review result per attribute |
| Storyboard panels | shots/*, scenes/*, the cast and location files, continuity.json | prop and position state after each approved panel |
| Panel and keyframe review | the same files plus neighbour shots | pass / warn / fail per check |
| Keyframe pre-flight | every shot file's keyframe plan and cast list | run summary |

**Rules that keep it trustworthy**

- **Plan text is the source of truth.** The model can add detail (freckle placement, crook shape) but never contradict the Shot Planner. The validator diffs every Bible field against the PDF text.
- **Write-back after approval.** Once Theo's reference is approved, a vision call captions it into visual\_caption. From then on prompts and reviews describe the Theo that actually exists, not a guess.
- **Versioned and stale-aware.** Every file is versioned. Changing characters/theo.json marks every panel and keyframe that used the old version as stale, and the creator sees the cost to redo them before anything regenerates.
- **Small files, small prompts.** A panel prompt loads only its shot, its scene, its cast and its location, not the whole film. That keeps tokens and cost per call low, and the repeated system prompt benefits from prompt caching.

## 5. Consistency engine: keeping Theo on model

Consistency comes from three locked layers that every image call inherits: the style frame, the reference library, and a deterministic prompt builder. The LLM never free-writes an image prompt from scratch.

**Layer 1: Style frame (locked first)**

Before any character, we generate 3 low-cost style candidates from the creator's intent ("warm, hand-painted animated look") and the creator picks one. That image plus a fixed style text block travels with every later call. This follows the brief's tip to fix the look first, and it stops Theo's references from being drawn in a different style from the finals.

**Layer 2: Reference library rules**

| Asset | Reference spec | Notes |
| --- | --- | --- |
| Theo, Mara, Ben | One character per image, full body, 3/4 front view, neutral expression, plain warm-grey background, no text, no props except signature ones | Signature props stay in the reference: Theo's crook, Mara's spectacles, Ben's hammer and apron |
| The wolf | Full body side profile, natural, amber eyes, plain background | "Natural, not monstrous" is a hard rule checked by the reviewer |
| Villagers (extras) | One group reference of 4 to 5 villagers, same palette as the village | Not in the plan's table; we add it so crowds stay the same people across S01, S02, S03 |
| Hillside pasture, village square, forest edge | Empty establishing shot, neutral daylight, no characters, landmarks clearly placed (oak, wall, bell tower, anvil) | Lighting is applied per scene; the reference fixes layout and landmarks |
| Expression sheet (bonus) | Per main character: happy, scared, crying, generated from the approved reference | Attached only when the shot emotion maps to it, e.g. S03\_SH03 "panic, desperation" uses Theo crying |

Uploaded references from the creator are used as-is and skip generation. They still pass a quick AI check (one character, no text, readable face) and the approval gate.

**Layer 3: Deterministic prompt builder**

Every panel and keyframe prompt is assembled by code from the structured plan, in a fixed order. The LLM only fills two slots: the expression line from emotion plus delivery note, and the fix delta when the creator comments.

```markdown
[STYLE] Warm hand-painted 2D animated film still, soft painterly texture, cinematic 16:9. Match the attached style frame.
[LIGHT] {scene.time_of_day}: S01 soft morning light | S02 warm afternoon | S03 dusk golden-violet sky, SH06 moonlit night with lantern glow
[PLACE] {location.name}, same layout as the attached location reference: {location.landmarks}
[CAST] Exactly these characters, matching their attached references exactly: {for each: name, canonical look, signature prop}
[ACTION] {shot.what_we_see}
[FACE] {derived expression from emotion + dialogue delivery}
[CAMERA] {framing}, {camera}, {angle}; keep the main action inside the centre 16:9 safe area
[CONTINUITY] {notes from previous approved panel: screen direction, prop hand, position}
[NEVER] No text, letters, captions or watermarks. No extra named characters. Do not change faces, hair or clothing from the references.
```

**Attachment rules per call**

1. Always: style frame.
2. Every character listed in the shot: its approved reference (plus expression sheet crop when mapped).
3. The shot's location reference.
4. For panels after the first in a scene: the previous approved panel, for light and continuity.
5. For final keyframes: the approved panel as the composition source, plus all of the above.

**Risk to verify at kick-off:** the exact input limits of gpt-image-2.6-sunburst (number of reference images, supported sizes, input fidelity option). If 16:9 is not a native size, we generate the nearest landscape size and centre-crop to 16:9 in code, which is why the prompt keeps action in the safe area. This is a 30-minute spike in hour one, not an assumption we build on blind.

## 6. AI review and the one-panel fix

The reviewer is a strict continuity supervisor: one gpt-6.2-sol vision call per board, returning structured pass / warn / fail per panel, plus a ready-to-apply fix for anything that fails. Only regenerated panels are re-reviewed.

The same reviewer runs on the library before the creator sees it. Each asset is graded against its Bible file's must\_have and must\_not lists (Theo: hair colour, freckles, tunic colour, rolled sleeves, belt, trousers, boots, crook) plus one-character-per-image and no-text rules. A failed attribute regenerates the asset with the correction, at most twice, then it goes to the creator as "Needs you".

**Review call inputs**

- Every panel of the scene as a separate low-detail image (not the composed board, so notes map cleanly to shot IDs).
- Thumbnails of the approved references for every character and location in the scene.
- The structured shot specs for the scene, plus the last approved panel of the previous scene for cross-scene checks.

**Checks per panel**

| Check | What fails it in this film |
| --- | --- |
| Characters | Wrong count, missing wolf in S03\_SH02, an extra named character, Mara without spectacles |
| Identity and wardrobe | Theo's tunic not mustard, hair not chestnut, boots missing; Ben without apron |
| Expression | S03\_SH03 must read as real panic with tears, not playful like S02\_SH02 |
| Framing and camera | Close-up drawn as medium; S01\_SH04 not low angle |
| Location and time | Village square shown for a pasture shot; S03\_SH06 not night |
| Continuity | Crook switches hands between adjacent panels, screen direction flips, lighting jumps |
| Story rules | Wolf looks monstrous; any panel implying someone is eaten |
| Clean frame | Any rendered text or watermark in the image |

**Output contract (JSON schema, enforced with structured outputs)**

```markdown
{ shot_id, verdict: pass|warn|fail, score: 0-100,
  checks: { characters, identity, expression, framing, location_time, continuity, story_rules, clean_frame }: pass|warn|fail,
  note: "one or two short lines for the creator",
  fix_prompt_delta: "what to change, nothing else" | null }
```

Example note: *S03\_SH02 · warn · Wolf and Theo correct, dread reads well. Crook is in his left hand; S03\_SH01 and SH03 show it on his right side.*

**Auto-fix policy (respects the retry rule)**

1. A **fail** at draft quality triggers one automatic regeneration of that panel using fix\_prompt\_delta. Draft panels are the cheapest unit, so this does not need a human gate.
2. If it fails again, the panel is flagged "Needs you" with both versions shown. Hard cap: 2 automatic attempts per item, then a person decides.
3. **Warn** never auto-regenerates. It shows the note and a one-click "Apply suggested fix" button.
4. Final quality images never auto-retry. Every final rerender is a human click.

**The one-panel fix flow**

1. Creator clicks a panel, types one line, for example "make him look more scared, less angry".
2. gpt-6.2-sol turns the comment into a minimal delta against the stored prompt spec. It may only change the slots the comment touches; the rest is frozen.
3. The image call is an **edit** of the current panel version with the same references attached, so composition and identity carry over (revision fidelity).
4. New version appears in place with a before / after toggle. Only that panel is re-reviewed. The board recomposes in code at zero model cost.
5. All versions are kept; revert is one click and costs nothing.

## 6b. Keyframe batch engine: one click, then walk away

This is where v2 saves the most time. The creator approves every storyboard, opens the pre-flight screen, checks one summary and presses Start. The run happens in the cloud, every keyframe is reviewed by an agent, failures regenerate on their own, and the creator gets a notification with a gallery that is already sorted into passed and flagged.

**Pre-flight summary (what the creator sees before pressing Start, sample plan)**

| Item | Value |
| --- | --- |
| Scenes | 3 (S01 morning, S02 afternoon, S03 dusk into night) |
| Shots | 17 |
| Keyframes | 19: one per shot, plus end frames for S01\_SH03 and S03\_SH05 |
| Characters | Theo in 13 shots, Mara in 5, Ben in 5, villagers in 4, the wolf in 2 |
| Locations | Hillside pasture, village square, forest edge |
| Lane | Overnight (Batch API) or Live |
| Cost estimate | About $3.20 Overnight or $6.40 Live, retries included (assumed rates, see section 7) |
| Time estimate | Live: minutes, limited by rate limits. Overnight: within 24 hours, usually much sooner |
| Budget after run | Shown against the project cap; Start is disabled if the run would cross it |

**What happens after Start**

1. **Freeze inputs.** The run snapshots the approved Bible versions, library references and storyboard panels. Edits made during the run cannot change it halfway.
2. **Build requests.** The prompt builder writes one request per keyframe: approved panel as composition source, cast and location references, style frame, shot file. Each request carries custom\_id = keyframe ID (for example S03\_SH05:end).
3. **Round 1: generate.** All keyframes at high quality, in one batch (Overnight) or with a concurrency cap (Live). The workflow sleeps while the batch runs and costs nothing while waiting.
4. **Round 1: agent review.** Every keyframe gets the vision review plus the Modal identity score. Results land in the review table.
5. **Rounds 2 and 3: fix.** Failures are regenerated with the reviewer's fix delta, as an edit of the failed image. Hard stop after 2 regenerations; anything still failing is flagged "Needs you" with all attempts kept.
6. **Run-level continuity pass.** One more review over each scene's keyframes in order: wardrobe, props, lighting progression (S03 must get darker, not lighter), start and end frame pairs.
7. **Finish and notify.** Email, in-app and optional Slack: "19 keyframes ready. 17 passed, 2 need you. Cost $3.05." with a link to the gallery.

**Agent review: what "good" means for every keyframe**

| Metric | How it is measured | Hard fail? |
| --- | --- | --- |
| Needed and relevant | Shows the shot's beat from the shot file; not a near-duplicate of its neighbour; story readable without the caption | Yes |
| Identity | Vision check per character against its reference, plus DINOv2 similarity of the character crop to the reference on Modal | Yes, below threshold |
| Wardrobe and props | Every must\_have item from the character's Bible file present; crook, lantern, hammer where the shot needs them | Yes |
| Expression | Matches the emotion and delivery note (playful vs real panic) | No, warn |
| Framing and camera | Matches framing, angle and 16:9; end frame differs from start the way the camera move says | Yes for framing |
| Location and time | Right place, landmarks in layout, correct time of day lighting | Yes |
| Continuity | Consistent with neighbouring keyframes and continuity.json | No, warn |
| Technical quality | No extra fingers or broken anatomy, no text or watermark, sharp, no artefacts | Yes |
| Story rules | Wolf natural, not monstrous; nobody harmed on screen | Yes |

A keyframe passes when every hard check passes and the composite score is 85 or more. When the vision judge and the numeric identity score disagree, the keyframe is flagged instead of passed. Two independent checks are what make bulk approval safe.

**Batch mechanics that matter**

- Reference images go in as uploaded file IDs or signed URLs, not inline base64, to keep batch files small.
- Results are matched by custom\_id, because batch output order is not guaranteed.
- If a batch expires or partially fails, only the missing keyframes are resubmitted, and the creator can push them to the Live lane with one click.
- Batch support is confirmed for gpt-image-2.5-sunburst and gpt-6.2-sol in OpenAI's docs. **gpt-image-2.6-sunburst batch support must be checked at kick-off**; if it is missing, the image calls run Live and only reviews go Overnight.

**Results and import**

- Gallery grouped by scene, filter "Needs you", panel vs keyframe slider, review notes on hover, approve all passed in one click.
- Export in the brief's folder layout plus `manifest.json`: shot ID, slot (start or end), image URL, seconds, framing, camera move, characters, dialogue and delivery note. The Voice and Video tracks can import that file directly, or subscribe to a webhook when a run is approved.

## 7. Cost model, logging and budget guard

With keyframes on the Overnight lane, the full sample run should land around $7.30, about 15% of the $50 budget, or roughly $0.38 per approved keyframe with library, reviews and retries included. Running keyframes Live instead adds about $3. Rates below are placeholders until we read the real prices at kick-off; they live in one config file, so every estimate on screen updates when we change them.

**Estimated run on the sample plan (assumed rates: low $0.02, medium $0.07, high $0.25 per image; Batch at 50% off)**

| Step | Images | Quality and lane | Est. cost (USD) |
| --- | --- | --- | --- |
| Plan to Production Bible | n/a | text | 0.20 |
| Style frame candidates | 3 | low, Live | 0.06 |
| Library: 2 candidates per asset, \~25% auto-regen, lock chosen, attribute reviews | 20 + 8 | low, then high, Live | 2.65 |
| Expression sheets (bonus, optional) | 9 | medium, Live | 0.63 |
| Storyboard panels: 17 + \~30% auto or manual fixes, board reviews | 22 | low, Live | 0.74 |
| Keyframes: 19 + \~15% auto-regen, agent reviews, identity scores on Modal | 22 | high, Overnight | 3.00 |
| **Total** | **84** |  | **\~7.30** |

**Efficiency levers built into the pipeline**

- Draft everything at low quality; high quality only for locked references and approved finals.
- One review call per board, with low-detail panel images. Re-review only the panel that changed.
- **Content-addressed cache:** each image job has a hash of its prompt spec, reference versions and quality. Same hash, same image, zero cost. Reverting a panel or re-exporting a board never calls the model.
- Boards, captions, contact sheets and exports are composed in code, never by the image model.
- Expression sheets are optional and off by default; turn on only if drift shows up on emotional shots.

**Usage log (one gateway writes every row)**

Every model call goes through a single ModelGateway that writes one row before returning. Export uses exactly the brief's columns: `time, shot_id, step, model, input_tokens, output_tokens, images, gpu_seconds, cost_usd`. Internally we also keep job\_id, attempt number, quality, tenant and project for auditing.

- Shot-level calls (panel, review note, fix, final) carry the shot ID directly.
- Shared calls are tagged `LIBRARY:theo`, `STYLE`, `PLAN`, `BOARD:S03` and **allocated to shots by appearance**. Theo's reference cost is split across the 13 shots he appears in; the wolf's across 2; style and plan parse evenly across all 17.
- A second export, `cost-per-shot.csv`, shows direct cost, allocated cost, retries and total per shot, plus approved-panel yield.

**Budget guard**

- Every expensive button shows a pre-click estimate, for example "Render 6 finals for S03, about $1.50".
- Warning banner at 70% of budget, hard stop at 90% ($45) that needs an explicit override.
- Per-project and per-tenant caps in production, enforced in the gateway, not the UI.

## 8. What the market leaders do, and what we borrow

The leading tools converge on one idea: characters and locations are saved project assets, and shots are edited one at a time without touching the rest. None of them shows the creator what each approved frame cost. That is our gap to own.

| Tool | Strongest idea | What we borrow | Source |
| --- | --- | --- | --- |
| LTX Studio | Script auto-split into scenes and shots; characters, objects, locations extracted as reusable **Elements** and tagged per shot; regenerate one panel or rewrite its description without touching the board | Plan review screen showing extracted cast, places and shots before any image is made; per-shot asset tags | [LTX blog](https://ltx.io/blog/how-to-storyboard), [LTX features](https://ltx.io/blog/top-ltx-studio-features) |
| LTX Studio | **Retake**: reshape part of a shot without a full re-render | One-line panel fix that edits the existing panel instead of starting fresh | [LTX features](https://ltx.io/blog/top-ltx-studio-features) |
| Boords | Frame-level comments, frame statuses, sign-off recorded with name, version and timestamp | Status chip on every panel and asset; approval audit trail | [Boords approvals](https://boords.com/collaborate/commenting-feedback) |
| Boords | Versions with comments and statuses copied forward; side-by-side compare | Panel version strip with A/B compare and one-click revert | [Boords tour](https://boords.com/tour) |
| Boords | Share link with no login; animatic with timing; PDF, image, MP4 export | Read-only review link; animatic preview using the plan's seconds per shot; ZIP export in the brief's folder layout | [Boords collaborate](https://boords.com/collaborate), [Boords home](https://boords.com/) |
| Storyboarder.ai, Katalist | Persistent characters and scenes, frame-level regeneration, framing and shot type controls | Framing and camera chips on each panel editable before regen | [DIY AI comparison](https://diyai.io/ai-tools/video-generation/ai-storyboard-generator/) |
| LTX Canvas | All shots side by side to audit the ratio of wides to closes | Coverage strip per scene: wide, medium, close counts at a glance | [LTX techniques](https://ltx.io/blog/storyboard-techniques) |

**Lessons from independent testing that shape our design**

- Revision fidelity matters as much as character consistency. Changing one shot must leave everything else unchanged. That is exactly our single panel fix rule.
- Hard failures: identity changing across panels, a lost hero prop, flipped screen direction, or a whole-board regen for one note. Our AI reviewer checks each of these explicitly. For this film the hero props are Theo's crook, Mara's lantern and spectacles, and Ben's hammer.
- Track **approved-panel yield**: approved panels divided by generated panels. A cheap generator that needs four tries per frame costs more. We show this number on the cost dashboard next to cost per final.
- Multi-character shots expose identity blending. S01\_SH06 (Theo, Ben, Mara, villagers) and S03\_SH06 (Theo and Mara) are our stress tests.

**Our differentiators against all of them**

1. Live cost per shot and per approved final, with a pre-click estimate on every expensive button.
2. AI continuity review with pass / warn / fail per check, not just generation.
3. Auto-fix proposals: the reviewer writes the fix, the creator accepts it with one click.
4. Cross-scene continuity report: wardrobe, props, time of day and lighting across S01 to S03.

## 9. UX: seven screens, one obvious next step

The UI is a stepper across the top (Plan, Style, Library, Boards, Finals, Export) where each step unlocks only when the gate before it is approved. Every screen has one primary button, a live cost meter in the header, and a Draft / Final quality toggle.

| # | Screen | What the creator does | Details that make it feel good |
| --- | --- | --- | --- |
| 1 | Import | Drops the Shot Planner PDF; optionally drags reference images onto character or location slots | Parsing shows live: "Found 4 characters, 3 locations, 17 shots" |
| 2 | Plan Review | Checks extracted cast, places and shots in an editable table, then approves | Self-check against the PDF's own header: 3 scenes, 17 shots, 13 dialogue lines, 73 s. A mismatch is flagged in red. Villagers suggested as an extra asset |
| 3 | Style Lock | Picks 1 of 3 style frames or uploads one | Side by side with the creator's intent text |
| 4 | Library | Approves or rejects each asset card; reject takes one comment | 2 candidates per card, "7 of 8 approved" progress, appears-in list ("Theo: 13 shots"), upload to replace |
| 5 | Storyboard Studio | Per scene tab: sees the board exactly like the sample, reviews AI badges, fixes panels, approves the board | Click a panel to open a drawer: shot spec, AI note, version strip, one-line fix box, "Apply suggested fix". Keyboard: arrows to move, A approve, F fix |
| 6 | Finals | Watches keyframes stream in one by one, approves or rejects each | Panel vs final slider; reject with one comment; filter "Needs you" |
| 7 | Export and Report | Downloads ZIP in the brief's folder layout, usage CSVs, review notes | Cost per shot chart, approved-panel yield, cross-scene continuity report, animatic preview using shot durations |

**Pilot scene first.** Following the brief's tip, the Boards step opens with one pilot scene (default S01, the creator can pick). Only after it is approved do the other scenes generate, and they take the pilot's approved panels as extra style references. One bad look gets caught on 7 panels, not 17.

**Board layout rules (code-composed, matching the sample)**

- Title bar: film title, scene number, scene name.
- Grid adapts to panel count: 4 panels in 2x2, 6 in 3x2, 7 to 9 in 3x3, 10 in 4x3 with one empty slot.
- Caption under each panel: **shot ID**, framing, short action; second line in italics: SPEAKER: "dialogue", or (No dialogue. {sound}) as in the sample.
- Status chips (Approved, Warn, Fail, Fixing) show in the app only; the exported PNG is clean.

**Live feel.** Server-sent events push every job state change, so cards flip from "Generating" to the image without refresh. Finals appear as soon as each one is ready, which the brief asks for explicitly.

**Share for review.** A read-only link with no login lets a director approve or comment on a board, recorded with name and time, borrowed from Boords.

**v2 additions to the UI**

- **Keyframe pre-flight screen:** the summary table from section 6b, a lane switch (Live or Overnight), an end-frame toggle, and one Start button with the cost on it.
- **Run monitor:** progress by round (generating, reviewing, fixing), live counts of passed and flagged, cancel button. The creator can close the tab; the run keeps going.
- **Notifications:** email and in-app by default, Slack and browser push optional. Events: run started, item needs you, run finished, budget warning.
- **Keyframe gallery:** passed items pre-checked for one-click bulk approval, flagged items first, every review note one hover away, Import button for the manifest.

## 10. Build plan, demo and risks

We build the thin end-to-end path first, prove it on one scene by Saturday evening, then widen. If S01 is not on model by 20:00 Saturday, we stop adding features and fix consistency, because quality is the first criterion.

&#91;embedded content: Build roadmap · 6 phases, 5 gates, Fri 27 to Sun 29 Nov\]

Each gate is a go / no-go; nothing in the next phase starts until it passes.

**v2 changes to the build plan.** The Saturday 20:00 to 02:00 phase now builds the keyframe engine: pre-flight screen, Keyframe-run workflow, agent review, notifier. The Overnight lane is wired on Saturday night and tested with a real batch while we sleep; the demo shows a Live run so judges watch images arrive, then shows the finished Overnight run and its lower cost side by side. The Production Bible moves into the Friday foundations phase, because every later stage reads it.

**Work split (works for 1 to 3 builders; solo, follow the phases in order)**

| Owner | Owns | First thing to ship |
| --- | --- | --- |
| Pipeline | Gateway, usage log, queues, workers, plan parser, prompt builder | A logged image call tagged with a shot ID |
| Studio UI | Stepper, library cards, board studio, panel drawer, finals stream, cost meter | Board view rendering S01 panels from the API |
| Quality and demo | Style frame, reference specs, review prompt, tuning on S01, composer layout, demo video | Theo reference approved and reused in 3 test shots |

**Demo script, under 3 minutes**

1. 0:00 to 0:15. The problem in one line: 17 shots, same boy every time, lowest cost per final.
2. 0:15 to 0:35. Drop the PDF. Plan Review shows 4 characters, 3 locations, 17 shots, counts matching the PDF. Approve.
3. 0:35 to 1:00. Library: approve Theo; reject Ben with "beard shorter", watch it come back. Show villagers suggested automatically.
4. 1:00 to 1:45. S03 board appears exactly like the sample. AI badges show one warn on S03\_SH02. Click it, type "crook in his right hand", before / after, board updates, nothing else changed.
5. 1:45 to 2:15. Approve the board; finals stream in one by one. Open S03\_SH03 next to the sample keyframe.
6. 2:15 to 2:40. Cost dashboard: cost per approved final, approved-panel yield, total spend against $50.
7. 2:40 to 3:00. Export: folders in the brief's layout, usage-log.csv, continuity report.

**Risks and fallbacks**

| Risk | Likelihood | Fallback |
| --- | --- | --- |
| Image model takes fewer reference images than we need | Medium | Prioritise: characters in shot, then location, then style frame; merge style into the location reference |
| 16:9 is not a native output size | Medium | Generate nearest landscape size, centre-crop in code, prompt keeps action in the safe area |
| Identity blends in multi-character shots (S01\_SH06, S03\_SH06) | High | Per-character review check; fix pass that edits only the drifting character with its reference attached |
| Text or watermarks appear inside panels | Medium | Negative instruction in every prompt plus the clean-frame check; captions are always ours |
| Rate limits during the full run | Medium | Concurrency cap per model in the gateway; 429 backoff that does not burn an attempt |
| Budget overrun | Low | Estimates before every click, 70% warning, 90% hard stop; full run is planned at about $10 |
| Time | High | Bonus features only after Gate D; the S01 pilot gate decides what gets cut |

**Definition of done**

- [ ] library/characters/: theo.png, mara.png, ben.png, wolf.png (plus villagers.png)
- [ ] library/locations/: hillside-pasture.png, village-square.png, forest-edge.png
- [ ] storyboards/: S01\_storyboard.png, S02\_storyboard.png, S03\_storyboard.png
- [ ] keyframes/: all 17, S01\_SH01.png to S03\_SH06.png
- [ ] Review notes per panel (JSON and readable markdown)
- [ ] usage-log.csv in the brief's columns, plus cost-per-shot.csv
- [ ] README with run steps, models called and where keys go; no keys in the repo
- [ ] Demo video under 3 minutes

**Open questions for kick-off**

- Exact prices, size options and reference-image limit of gpt-image-2.6-sunburst and gpt-6.2-sol.
- Do the sample's AI review notes in output/ follow a format we should match exactly?
- Team size, so the work split above can be assigned by name.
