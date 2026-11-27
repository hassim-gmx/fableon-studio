"use client";

import type { ProjectDetailDto, ProjectStep } from "@storyforge/shared";
import { ChevronLeft, MessageCircle } from "lucide-react";
import Link from "next/link";
import { AvatarStack } from "../../../../../components/avatar";
import { NotificationBell } from "../../../../../components/bell";
import { ThemeButton } from "../../../../../components/theme-button";
import { useProjectEvents } from "../../../../../lib/events";
import { bytes, timeAgo, usd } from "../../../../../lib/format";
import { useProject } from "../../../../../lib/queries";

/** Project shell: rail with the 9 pipeline steps, top bar, and the current step's view. */
export function ProjectShell({ id, step }: { id: string; step: ProjectStep }) {
  const project = useProject(id);
  const { online } = useProjectEvents(id);

  if (project.isError) {
    return (
      <main className="home">
        <div className="empty" role="alert">
          <p>{project.error.message}</p>
          <Link className="btn" href="/home" style={{ marginTop: 12 }}>
            Back to all projects
          </Link>
        </div>
      </main>
    );
  }
  const p = project.data;
  if (!p)
    return (
      <main className="home">
        <div className="empty">Loading the project…</div>
      </main>
    );

  const index = p.steps.findIndex((s) => s.step === step);
  const current = p.steps[index] ?? p.steps[0];
  const onlinePeople = p.team.filter(
    (t) => online.includes(t.id) || p.onlineMemberIds.includes(t.id),
  );
  const cap = p.budgetCapUsd;
  const pct = cap ? Math.min(100, (p.spentUsd / cap) * 100) : 0;

  return (
    <div className="app">
      <nav className="rail" aria-label="Pipeline steps">
        <Link className="back" href="/home">
          <ChevronLeft size={14} aria-hidden />
          <span>All projects</span>
        </Link>
        <div className="project">
          <div className="t">{p.name}</div>
          <div className="s">{p.summary ?? "Planner not read yet"}</div>
        </div>
        <ol className="steps">
          {p.steps.map((s, i) => {
            const locked = s.state === "locked";
            return (
              <li key={s.step}>
                <Link
                  href={`/projects/${p.id}/${s.step}`}
                  aria-current={s.step === step ? "page" : undefined}
                  aria-disabled={locked || undefined}
                >
                  <span
                    className={`dot ${s.state === "done" ? "done" : s.state === "current" ? "now" : ""}`}
                  >
                    {s.state === "done" ? "✓" : i + 1}
                  </span>
                  <span>
                    <span className="lbl">{s.label}</span>
                    <span className="meta">{s.meta}</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>
        <div className="rail-foot">
          <div className="row between">
            <span>Model spend</span>
            <span className="num">
              {usd(p.spentUsd)}
              {cap ? ` of ${usd(cap)}` : ""}
            </span>
          </div>
          {cap ? (
            <div className="meter">
              <i style={{ width: `${pct}%` }} />
            </div>
          ) : null}
          <div style={{ color: "var(--rail-dim)", fontSize: 12 }}>
            {cap
              ? `Hard stop at ${usd(cap * 0.9)}. Every call is logged.`
              : "No budget cap. Every call is logged."}
          </div>
        </div>
      </nav>

      <div className="main">
        <header className="topbar">
          <div>
            <div className="crumb">
              {p.name}, step {index + 1} of {p.steps.length}
            </div>
            <div className="display" style={{ fontWeight: 650, fontSize: 17 }}>
              {current?.label}
            </div>
          </div>
          <div className="grow" />
          {onlinePeople.length > 0 ? (
            <span title="Online now">
              <AvatarStack people={onlinePeople} />
            </span>
          ) : null}
          <button className="btn sm" type="button" aria-label={`${p.openComments} open comments`}>
            <MessageCircle size={16} aria-hidden />
            {p.openComments} open
          </button>
          <NotificationBell />
          <ThemeButton />
        </header>
        <section className="view">
          {step === "import" ? (
            <ImportStep p={p} />
          ) : (
            <LockedStep label={current?.label ?? ""} meta={current?.meta ?? ""} />
          )}
        </section>
      </div>
    </div>
  );
}

function ImportStep({ p }: { p: ProjectDetailDto }) {
  return (
    <>
      <div className="vhead">
        <div>
          <h1>Start from your Shot Planner</h1>
          <p>
            StoryForge reads every character, location and shot, then writes the Production Bible
            that every image is built from and checked against.
          </p>
        </div>
      </div>
      {p.planner ? (
        <div className="drop">
          <div className="pdf">PDF</div>
          <div>
            <h3>{p.planner.fileName}</h3>
            <p className="muted small">
              {bytes(p.planner.bytes)}, version {p.planner.version}, uploaded{" "}
              {timeAgo(p.planner.uploadedAt)}.
            </p>
          </div>
          <span className={`chip ${p.planner.status === "failed" ? "fail" : "info"}`}>
            {p.planner.status === "uploaded"
              ? "Waiting to be read"
              : p.planner.status === "parsing"
                ? "Reading"
                : p.planner.status === "failed"
                  ? "Could not read"
                  : "Read"}
          </span>
        </div>
      ) : (
        <div className="empty">No planner yet. Upload the Shot Planner PDF to start.</div>
      )}
      <p className="small muted" style={{ marginTop: 16 }}>
        Reading the planner and checking it against its header counts arrives in the next build
        step.
      </p>
    </>
  );
}

function LockedStep({ label, meta }: { label: string; meta: string }) {
  return (
    <>
      <div className="vhead">
        <div>
          <h1>{label}</h1>
          <p>{meta ? `${meta}.` : ""} This step opens when the one before it is approved.</p>
        </div>
      </div>
      <div className="empty">Nothing here yet.</div>
    </>
  );
}
