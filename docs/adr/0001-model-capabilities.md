# ADR-0001: Model capabilities (kick-off spike)

- Status: accepted (prices still unconfirmed, see below)
- Date: 2026-11-27
- Evidence: `pnpm spike:model`, two runs, every call in `usage_log` tagged `SPIKE`

## Context
The build assumed things about `gpt-6.2-sol` and `gpt-image-2.6-sunburst` that only a real call
could confirm. The spike ran every probe through the gateway at low quality.

## Findings

| Question | Result |
| --- | --- |
| Text model, strict structured output | Works. 37 in / 11 out tokens for a one-word answer. |
| Native 16:9 output | Yes. `1536x864` and `1792x1008` both accepted. |
| Size rule | Width and height must both be divisible by 16. `1672x941` (the sample's size) is refused. |
| Landscape 3:2 | `1536x1024` works. |
| Reference images per call | 7 accepted in one call (4 characters + 3 locations). Upper limit not yet hit. |
| Reference cost | Heavy: 7 references added about 10,750 input tokens to one call. |
| `input_fidelity` | Not supported by `gpt-image-2.6-sunburst` (400 error). |
| Masked edit | Works (edit with a PNG mask, transparent area redrawn). |
| Batch API, image model | Accepted (`/v1/images/generations` validated, then cancelled unbilled). |
| Batch API, text model | Accepted (`/v1/chat/completions`). |
| Output tokens at low quality | 504 (1536x864), 580 (1792x1008), 664 (1536x1024). |

## Decisions
1. **Output size:** generate 16:9 natively. Draft panels at `1536x864`; final keyframes at
   `1792x1008` (high quality). No centre-crop step is needed; the safe-area prompt rule stays.
   Library character references use portrait `1024x1536` like the sample.
2. **No `input_fidelity`:** the gateway sends it only when asked; nothing in the pipeline asks.
   Identity comes from references plus the review loop.
3. **Masked edits ship in Phase 4** as hackathon-critical (Ask AI to change an area).
4. **Overnight lane carries images:** keyframe generation and reviews can both run on Batch.
5. **Reference budget (proposed, to confirm when planning Phase 4):** references dominate input cost. The prompt builder attaches, in order,
   cast in shot (with expression face), location or environment, style frame, previous panel, and
   for keyframes the approved panel, and stops at **5 images**. References are stored downscaled
   (longest side 1024) to cut input tokens. Revisit after measuring identity on the S01 pilot.

## Prices: still unconfirmed
The gateway measures **real token counts**, but converts them to dollars with the placeholder
per-token rates in `packages/gateway/config/models.json` (`confirmed: false`). Low-quality images
priced out at $0.016 to $0.021, close to the plan's $0.02 assumption, and the 7-reference call at
$0.107 (driven by input tokens). To confirm: take the official per-token prices for both models
(hackathon organisers or the OpenAI pricing page), or compare the OpenAI dashboard spend for
27 Nov with `usage_log`, then update the config and set `confirmed: true`.
