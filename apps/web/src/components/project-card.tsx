import type { ProjectSummaryDto } from "@storyforge/shared";
import Link from "next/link";
import { avatarColor, initials, timeAgo } from "../lib/format";
import { AvatarStack } from "./avatar";

/** Cover art stands in until the project has approved keyframes to show. */
function Cover({ id, name }: { id: string; name: string }) {
  const c = avatarColor(id);
  return (
    <div
      className="art"
      style={{
        background: `linear-gradient(135deg, ${c} 0%, color-mix(in srgb, ${c} 45%, var(--mustard)) 100%)`,
      }}
      aria-hidden
    >
      {initials(name)}
    </div>
  );
}

export function ProjectCard({ p }: { p: ProjectSummaryDto }) {
  return (
    <Link className="pcard" href={`/projects/${p.id}/${p.currentStep}`}>
      <Cover id={p.id} name={p.name} />
      <div className="body">
        <div className="row between" style={{ alignItems: "flex-start" }}>
          <h3>{p.name}</h3>
          <span className={`chip ${p.stageTone}`}>{p.stage}</span>
        </div>
        {p.summary ? <span className="small muted">{p.summary}</span> : null}
        <div className="pdots" aria-label={`Step ${p.stepIndex + 1} of 9`}>
          {Array.from({ length: 9 }, (_, i) => (
            <i key={i} className={i < p.stepIndex ? "on" : i === p.stepIndex ? "cur" : ""} />
          ))}
        </div>
        <div className="row between">
          <AvatarStack people={p.team} />
          <span className="small muted">
            {p.openComments ? `${p.openComments} open comments, ` : ""}
            {timeAgo(p.updatedAt)}
          </span>
        </div>
      </div>
    </Link>
  );
}
