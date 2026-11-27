import { APP_NAME } from "@storyforge/shared";
import type { ReactNode } from "react";

/** Mockup sign-in layout: illustration and promise on the left, the form on the right. */
export function AuthFrame({ children }: { children: ReactNode }) {
  return (
    <section className="auth" aria-label="Sign in">
      <div className="auth-art">
        <div className="cover" />
        <div className="row">
          <div className="brandmark" aria-hidden>
            <svg width="16" height="16" viewBox="0 0 16 16">
              <rect
                x="1"
                y="3"
                width="14"
                height="10"
                rx="2"
                fill="none"
                stroke="#1E2330"
                strokeWidth="1.6"
              />
              <path d="M5 3v10M11 3v10" stroke="#1E2330" strokeWidth="1.6" />
            </svg>
          </div>
          <span className="display" style={{ fontWeight: 750, fontSize: 18 }}>
            {APP_NAME}
          </span>
        </div>
        <div className="stack" style={{ gap: 14 }}>
          <h1>Plan by day. Frames by morning.</h1>
          <p style={{ maxWidth: "44ch", opacity: 0.9 }}>
            Turn an approved shot planner into on-model storyboards and keyframes, reviewed by AI
            and by your team.
          </p>
        </div>
      </div>
      <div className="auth-form">{children}</div>
    </section>
  );
}
