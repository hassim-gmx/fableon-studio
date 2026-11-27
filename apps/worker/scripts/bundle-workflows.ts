import { writeFile } from "node:fs/promises";
import { WORKFLOWS_ENTRY } from "@storyforge/workflows";
import { bundleWorkflowCode } from "@temporalio/worker";

// Prebuild the workflow sandbox bundle so production workers do not compile on start.
const { code } = await bundleWorkflowCode({ workflowsPath: WORKFLOWS_ENTRY });
await writeFile(new URL("../dist/workflow-bundle.js", import.meta.url), code);
process.stdout.write("Workflow bundle written to dist/workflow-bundle.js\n");
