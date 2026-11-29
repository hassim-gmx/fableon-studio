import { APP_TAGLINE } from "@storyforge/shared";
import type { ReactNode } from "react";
import { FableonLogo } from "../../components/brand/fableon-logo";

/** Mockup sign-in layout: illustration and promise on the left, the form on the right. */
export function AuthFrame({ children }: { children: ReactNode }) {
  return (
    <section className="auth" aria-label="Sign in">
      <div className="auth-art">
        <div className="cover" />
        <div className="row">
          <FableonLogo variant="horizontal" theme="dark" height={32} loading="eager" />
        </div>
        <div className="stack" style={{ gap: 14 }}>
          <h1>{APP_TAGLINE}</h1>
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
