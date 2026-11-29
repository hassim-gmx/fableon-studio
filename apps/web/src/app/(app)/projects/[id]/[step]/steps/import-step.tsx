"use client";

import { APP_NAME } from "@storyforge/shared";
import type { ProjectDetailDto } from "@storyforge/shared";
import { MAX_PLANNER_BYTES } from "@storyforge/shared";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { AvatarStack } from "../../../../../../components/avatar";
import { bytes, timeAgo } from "../../../../../../lib/format";
import { usePlan, usePlanAction, useUploadPlanner } from "../../../../../../lib/queries";

/** Choose a PDF and upload it as the project's planner (first upload, retry or new version). */
function PlannerUpload({ projectId, label }: { projectId: string; label: string }) {
  const upload = useUploadPlanner(projectId);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  function pick(file: File | undefined) {
    setError(null);
    if (!file) return;
    if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf"))
      return setError("Choose a PDF file.");
    if (file.size > MAX_PLANNER_BYTES) return setError("The planner PDF can be up to 20 MB.");
    upload.mutate({ file, onProgress: setProgress }, { onError: (e) => setError(e.message) });
  }

  return (
    <span className="stack" style={{ gap: 6 }}>
      <label className="btn" style={{ alignSelf: "flex-start" }} aria-disabled={upload.isPending}>
        {upload.isPending
          ? progress < 100
            ? `Uploading ${progress}%`
            : "Checking the planner"
          : label}
        <input
          type="file"
          accept="application/pdf,.pdf"
          hidden
          disabled={upload.isPending}
          onChange={(e) => pick(e.target.files?.[0])}
        />
      </label>
      {error ? (
        <span className="err" role="alert">
          {error}
        </span>
      ) : null}
    </span>
  );
}

/** Import (mockup step 1): the uploaded planner and what FABLEON found in it. */
export function ImportStep({ p }: { p: ProjectDetailDto }) {
  const plan = usePlan(p.id, p.planner !== null);
  const retry = usePlanAction(p.id, "retry");
  const v = plan.data;
  const reading = !v || v.status === "uploaded" || v.status === "parsing";
  const uploadFailed = useSearchParams().get("upload") === "failed";

  return (
    <>
      <div className="vhead">
        <div>
          <h1>Start from your Shot Planner</h1>
          <p>
            {APP_NAME} reads every character, location and shot, then writes the Production Bible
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
          <span className={`chip ${v?.status === "failed" ? "fail" : reading ? "info" : "pass"}`}>
            {v?.status === "failed" ? "Could not read" : reading ? "Reading…" : "Read"}
          </span>
        </div>
      ) : (
        <div className="drop">
          <div className="pdf">PDF</div>
          <div>
            <h3>{uploadFailed ? "The planner upload did not finish" : "No planner yet"}</h3>
            <p className="muted small">
              {uploadFailed
                ? "The project was created. Upload the Shot Planner PDF again to start."
                : "Upload the Shot Planner PDF to start. PDF up to 20 MB."}
            </p>
          </div>
          {p.canEdit ? <PlannerUpload projectId={p.id} label="Upload the planner" /> : null}
        </div>
      )}

      {v?.status === "failed" ? (
        <div className="card pad stack" style={{ marginTop: 16 }} role="alert">
          <b>The planner could not be read.</b>
          <p className="small muted">{v.error}</p>
          {v.canEdit ? (
            <button
              className="btn"
              type="button"
              style={{ alignSelf: "flex-start" }}
              disabled={retry.isPending}
              onClick={() => retry.mutate()}
            >
              Read it again
            </button>
          ) : null}
          {v.canEdit ? <PlannerUpload projectId={p.id} label="Upload a different PDF" /> : null}
        </div>
      ) : null}

      {p.planner && reading && v?.status !== "failed" ? (
        <p className="small muted" style={{ marginTop: 16 }}>
          Reading the planner and writing the Production Bible. This takes about a minute; you can
          leave this page.
        </p>
      ) : null}

      {v?.report && !reading ? (
        <div
          className="grid"
          style={{ gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", marginTop: 16 }}
        >
          <div className="card pad">
            <h2 style={{ marginBottom: 14 }}>What we found</h2>
            <ul className="stack" style={{ listStyle: "none", padding: 0, margin: 0, gap: 10 }}>
              {v.report.counts.map((c) => (
                <li key={c.key} className="row between">
                  <span>
                    {c.ok ? "✓" : "!"} {c.label}
                    {c.expected === null
                      ? ""
                      : c.ok
                        ? ", matches the planner header"
                        : `, the header says ${c.expected}`}
                  </span>
                  <span className={`chip ${c.ok ? "pass" : "warn"}`}>
                    {c.key === "runtimeSeconds"
                      ? `${c.found} s`
                      : c.expected === null
                        ? c.found
                        : `${c.found} / ${c.expected}`}
                  </span>
                </li>
              ))}
              {v.summary ? (
                <li className="row between">
                  <span>✓ Distinct expressions the story needs</span>
                  <span className="chip pass">{v.summary.expressions}</span>
                </li>
              ) : null}
              {v.report.suggestedExtras.map((e) => (
                <li key={e.id} className="row between">
                  <span>
                    ! “{e.name}” appear in {e.shots.length} shots but are not in the cast table
                  </span>
                  <span className="chip warn">Added as extras</span>
                </li>
              ))}
              {v.report.issues.map((i) => (
                <li key={`${i.shotId}-${i.name}`} className="row between">
                  <span>
                    ! {i.shotId}: “{i.name}” is not in the{" "}
                    {i.kind === "unknown_location" ? "locations" : "cast"} table
                  </span>
                  <span className="chip warn">Check</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="card pad stack">
            <h2>Reference images</h2>
            <p className="muted small">
              Optional. Existing character or location art can replace generated references. You add
              it in the Library step.
            </p>
            <hr style={{ border: 0, borderTop: "1px solid var(--line)", margin: "4px 0" }} />
            <h3>Who can see this project</h3>
            <div className="row">
              <AvatarStack people={p.team} />
              <span className="small muted">
                Everyone in your organisation can view it; the team can edit.
              </span>
            </div>
          </div>
        </div>
      ) : null}

      {v && !reading && v.status !== "failed" ? (
        <div className="actions" style={{ marginTop: 22, justifyContent: "flex-end" }}>
          <Link className="btn primary big" href={`/projects/${p.id}/plan`}>
            Review the plan
          </Link>
        </div>
      ) : null}
    </>
  );
}
