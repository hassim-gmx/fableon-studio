# ADR-0003: Automatic attempts and the identity-score fallback

- Status: accepted (decided with the user, 2026-11-27)
- Date: 2026-11-27

## Context
The brief says: "Cap automatic retries. After two failed attempts, hand the item to a person."
The planning docs disagreed (2 attempts in total vs 2 regenerations; finals never auto-retry vs
keyframes auto-fix). Doc 01 also calls Modal optional while the keyframe pass rule needs its score.

## Decision
1. One rule everywhere: at most **2 automatic attempts per item** (the first draw plus 1 automatic
   fix), then the item is `needs_human`. `AUTO_RETRY_MAX=2` means exactly this, and env validation
   refuses any value above 2.
2. Keyframes follow the same rule. Automatic fixes run inside the run budget the person approved
   on the pre-flight screen (0 to 2 attempts, per the mockup).
3. Rate limits and server errors are not attempts: the gateway retries them with backoff. A bad
   output is an attempt and is billed and logged.
4. The gateway enforces the cap itself: a call with `attempt > 2` is refused before any spend.
5. If the Modal scorer is not configured, keyframes may pass on the vision review alone and carry a
   "scorer off" badge. This is a `HACKATHON-SHORTCUT`; production requires the numeric score.

## Consequences
Retry counts in the UI, usage log and reports all mean the same thing. The pre-flight setting for
automatic fixes maps to attempts 1 to 2.
