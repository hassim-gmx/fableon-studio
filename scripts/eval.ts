/**
 * pnpm eval: the quality gate (KICKOFF section 5). It runs the sample planner through the library,
 * the S01 board and 3 keyframes at low quality and fails if pass rate or identity drops, or cost per
 * keyframe rises more than 15%. It needs the pipeline from Phases 2 to 6, so until then it exits
 * with a clear message instead of pretending to pass.
 */
console.error(
  "pnpm eval is available from Phase 4 (it needs the library, board and keyframe pipeline).",
);
process.exit(2);
