"use client";

import type { ProjectStep } from "@storyforge/shared";
import { ChevronLeft, MessageCircle, Settings } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { AvatarStack } from "../../../../../components/avatar";
import { FableonLogo } from "../../../../../components/brand/fableon-logo";
import { NotificationBell } from "../../../../../components/bell";
import { CommentsDrawer } from "../../../../../components/comments";
import { ThemeButton } from "../../../../../components/theme-button";
import { useProjectEvents } from "../../../../../lib/events";
import { usd } from "../../../../../lib/format";
import { useProject } from "../../../../../lib/queries";
import { AnimaticStep } from "./steps/animatic-step";
import { BoardsStep } from "./steps/boards-step";
import { ExportStep } from "./steps/export-step";
import { ImportStep } from "./steps/import-step";
import { KeyframesStep } from "./steps/keyframes-step";
import { LibraryStep } from "./steps/library-step";
import { PlanStep } from "./steps/plan-step";
import { PreflightStep } from "./steps/preflight-step";
import { RunStep } from "./steps/run-step";
import { SettingsStep } from "./steps/settings-step";

/** Project shell: rail with the 9 pipeline steps and Settings, top bar, and the current view. */
export function ProjectShell({ id, step }: { id: string; step: ProjectStep | "settings" }) {
  const project = useProject(id);
  const { online } = useProjectEvents(id);
  const router = useRouter();
  const [drawer, setDrawer] = useState(false);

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
        <div className="rail-brand">
          <FableonLogo variant="mark" theme="dark" height={28} loading="eager" />
        </div>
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
        <Link
          className="rail-settings"
          href={`/projects/${p.id}/settings`}
          aria-current={step === "settings" ? "page" : undefined}
        >
          <Settings size={15} aria-hidden />
          <span>Settings</span>
        </Link>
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
              {step === "settings" ? p.name : `${p.name}, step ${index + 1} of ${p.steps.length}`}
            </div>
            <div className="display" style={{ fontWeight: 650, fontSize: 17 }}>
              {step === "settings" ? "Settings" : current?.label}
            </div>
          </div>
          <div className="grow" />
          {onlinePeople.length > 0 ? (
            <span title="Online now">
              <AvatarStack people={onlinePeople} />
            </span>
          ) : null}
          <button
            className="btn sm"
            type="button"
            aria-label={`${p.openComments} open comments`}
            aria-expanded={drawer}
            onClick={() => setDrawer(true)}
          >
            <MessageCircle size={16} aria-hidden />
            {p.openComments} open
          </button>
          <NotificationBell />
          <ThemeButton />
        </header>
        {drawer ? (
          <CommentsDrawer
            projectId={p.id}
            onClose={() => setDrawer(false)}
            onOpen={(link) => {
              setDrawer(false);
              router.push(link);
            }}
          />
        ) : null}
        <section className="view">
          {step === "settings" ? (
            <SettingsStep p={p} />
          ) : step === "import" ? (
            <ImportStep p={p} />
          ) : step === "plan" ? (
            <PlanStep p={p} />
          ) : step === "library" ? (
            <LibraryStep p={p} />
          ) : step === "boards" && current?.state !== "locked" ? (
            <BoardsStep p={p} />
          ) : step === "preflight" && current?.state !== "locked" ? (
            <PreflightStep p={p} />
          ) : step === "run" && current?.state !== "locked" ? (
            <RunStep p={p} />
          ) : step === "keyframes" && current?.state !== "locked" ? (
            <KeyframesStep p={p} />
          ) : step === "animatic" && current?.state !== "locked" ? (
            <AnimaticStep p={p} />
          ) : step === "export" && current?.state !== "locked" ? (
            <ExportStep p={p} />
          ) : (
            <LockedStep label={current?.label ?? ""} meta={current?.meta ?? ""} />
          )}
        </section>
      </div>
    </div>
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
