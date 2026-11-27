import type { Gateway } from "@storyforge/gateway";
import { publishProjectEvent, type Redis } from "@storyforge/server-kit";
import { usageTag } from "@storyforge/shared";
import type {
  HelloInput,
  ImageActivities,
  SmokeImageInput,
  SmokeImageResult,
  TextActivities,
} from "@storyforge/workflows";

export interface ActivityDeps {
  gateway: Gateway;
  redis: Redis;
}

/** Activity implementations. Each one is idempotent: a Temporal retry repeats no paid work. */
export function createActivities(deps: ActivityDeps): TextActivities & ImageActivities {
  return {
    async hello(input: HelloInput): Promise<string> {
      const message = `Hello, ${input.name}`;
      await publishProjectEvent(deps.redis, {
        type: "system.hello",
        projectId: input.projectId,
        at: new Date().toISOString(),
        message,
        workflowId: input.workflowId,
      });
      return message;
    },

    async smokeImage(input: SmokeImageInput): Promise<SmokeImageResult> {
      // Cheapest possible proof that the image path works: low quality, no references, one image.
      const res = await deps.gateway.image({
        tenantId: input.tenantId,
        projectId: input.projectId,
        shotId: usageTag.smoke,
        step: "smoke",
        lane: "live",
        promptSpec: {
          prompt:
            "A small hand-painted green hillside under a soft morning sky. No text, letters or watermarks.",
        },
        refs: [],
        quality: "low",
        size: "1024x1024",
        note: "pnpm smoke",
      });
      return {
        imageKey: res.imageKey,
        width: res.width,
        height: res.height,
        costUsd: res.usage.costUsd,
        cacheHit: res.usage.cacheHit,
        requestHash: res.usage.requestHash,
      };
    },
  };
}
