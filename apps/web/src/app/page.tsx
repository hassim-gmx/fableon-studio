import { APP_NAME } from "@storyforge/shared";
import { SystemStatus } from "./system-status";

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col gap-6 px-4 py-16">
      <div>
        <h1 className="font-display text-3xl font-bold tracking-tight">{APP_NAME}</h1>
        <p className="mt-2 text-ink-2">
          Plan by day. Frames by morning. The studio opens in the next build step; for now this page
          checks that every service is running.
        </p>
      </div>
      <SystemStatus />
    </main>
  );
}
