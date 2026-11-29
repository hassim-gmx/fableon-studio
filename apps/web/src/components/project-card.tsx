import type { ProjectSummaryDto } from "@storyforge/shared";
import Link from "next/link";
import type { CSSProperties } from "react";
import { avatarColor, initials, timeAgo } from "../lib/format";
import { AvatarStack } from "./avatar";

/**
 * Card cover, made from the planner itself: a strip of film with the story's scenes as frames, its
 * cast as poster credits and its logline. Once the project has an image (keyframe, panel or style
 * frame) that image fills the frame instead.
 */
function Cover({ p }: { p: ProjectSummaryDto }) {
  const c = avatarColor(p.id);
  const { imageUrl, logline, scenes, cast } = p.cover;
  const hasText = scenes.length > 0 || logline !== null;
  return (
    <div
      className={`art cover${imageUrl ? " has-image" : ""}`}
      style={{ "--hue": c } as CSSProperties}
      aria-hidden
    >
      {imageUrl ? <img src={imageUrl} alt="" loading="lazy" decoding="async" /> : null}
      <span className="perf top" />
      <span className="perf bottom" />
      {cast.length ? <div className="credits">{cast.join("  ·  ")}</div> : null}
      {!imageUrl && scenes.length ? (
        <div className="frames">
          {scenes.slice(0, 3).map((s) => (
            <div className="frame" key={s.code}>
              <span className="code">{s.code}</span>
              <b>{s.name}</b>
              {s.time ? <span className="time">{s.time}</span> : null}
            </div>
          ))}
        </div>
      ) : null}
      {!hasText && !imageUrl ? <div className="mono">{initials(p.name)}</div> : null}
      {logline ? <p className="logline">{logline}</p> : null}
    </div>
  );
}

export function ProjectCard({ p }: { p: ProjectSummaryDto }) {
  return (
    <Link className="pcard" href={`/projects/${p.id}/${p.currentStep}`}>
      <Cover p={p} />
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
