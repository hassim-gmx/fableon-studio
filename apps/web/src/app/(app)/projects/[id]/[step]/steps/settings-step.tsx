"use client";

import type { ProjectDetailDto, ProjectRole } from "@storyforge/shared";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { LessonsCard } from "../../../../../../components/lessons";
import { usd } from "../../../../../../lib/format";
import { useDeleteProject, useMembers, useUpdateProject } from "../../../../../../lib/queries";

type TeamRole = Exclude<ProjectRole, "owner">;
const ROLES: { value: TeamRole | ""; label: string }[] = [
  { value: "", label: "View only (everyone in the organisation)" },
  { value: "editor", label: "Editor: can change and approve" },
  { value: "reviewer", label: "Reviewer: can review and comment" },
  { value: "viewer", label: "Viewer" },
];

/** Project settings: name, budget cap, team, what the AI has learned, and deleting the project. */
export function SettingsStep({ p }: { p: ProjectDetailDto }) {
  const update = useUpdateProject(p.id);
  const members = useMembers();
  const remove = useDeleteProject(p.id);
  const router = useRouter();

  const [name, setName] = useState(p.name);
  const [cap, setCap] = useState(p.budgetCapUsd === null ? "" : String(p.budgetCapUsd));
  const [team, setTeam] = useState<Record<string, TeamRole | "">>({});
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState("");

  const owners = p.team.filter((t) => t.projectRole === "owner").map((t) => t.id);
  useEffect(() => {
    setTeam(
      Object.fromEntries(
        p.team
          .filter((t) => t.projectRole !== "owner")
          .map((t) => [t.id, t.projectRole as TeamRole]),
      ),
    );
  }, [p.team]);

  const save = (label: string, input: Parameters<typeof update.mutate>[0]) => {
    setSaved(null);
    setError(null);
    update.mutate(input, {
      onSuccess: () => setSaved(label),
      onError: (e) => setError(e.message),
    });
  };

  const capNumber = cap.trim() === "" ? null : Number(cap);
  const capValid = capNumber === null || (Number.isFinite(capNumber) && capNumber > 0);
  const capBelowSpend = capNumber !== null && capNumber < p.spentUsd;
  const pct = p.budgetCapUsd ? Math.min(100, (p.spentUsd / p.budgetCapUsd) * 100) : 0;

  return (
    <>
      <div className="vhead">
        <div>
          <h1>Settings</h1>
          <p>
            Name, budget and team for this project. Every change is recorded in the activity log.
          </p>
        </div>
      </div>

      <div className="stack" style={{ gap: 16, maxWidth: 760 }}>
        {saved ? (
          <p className="small" role="status" style={{ color: "var(--pass)" }}>
            {saved} saved.
          </p>
        ) : null}
        {error ? (
          <p className="err" role="alert">
            {error}
          </p>
        ) : null}

        <section className="card pad stack" style={{ gap: 12 }} aria-labelledby="set-general">
          <h2 id="set-general">General</h2>
          <form
            className="row wrap"
            style={{ gap: 8, alignItems: "flex-end" }}
            onSubmit={(e) => {
              e.preventDefault();
              save("Name", { name: name.trim() });
            }}
          >
            <label className="stack grow" style={{ gap: 6, minWidth: 220 }}>
              <b className="small">Project name</b>
              <input
                className="text"
                value={name}
                maxLength={120}
                disabled={!p.canEdit}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            {p.canEdit ? (
              <button
                className="btn"
                type="submit"
                disabled={!name.trim() || name.trim() === p.name || update.isPending}
              >
                Save name
              </button>
            ) : null}
          </form>
          <dl className="kv">
            <dt>Format</dt>
            <dd>
              {p.aspect}, {p.fps} fps
            </dd>
            <dt>Created</dt>
            <dd>
              {new Date(p.createdAt).toLocaleDateString(undefined, {
                day: "numeric",
                month: "short",
                year: "numeric",
              })}
              {p.team.find((t) => t.id === p.createdById)
                ? ` by ${p.team.find((t) => t.id === p.createdById)?.displayName ?? ""}`
                : ""}
            </dd>
            <dt>Your role</dt>
            <dd>{p.canManage && !p.myRole ? "Organisation admin" : (p.myRole ?? "Viewer")}</dd>
          </dl>
        </section>

        <section className="card pad stack" style={{ gap: 12 }} aria-labelledby="set-budget">
          <h2 id="set-budget">Budget</h2>
          <div className="stack" style={{ gap: 6 }}>
            <div className="row between small">
              <span>Spent on model calls</span>
              <b>
                {usd(p.spentUsd)}
                {p.budgetCapUsd ? ` of ${usd(p.budgetCapUsd)}` : ""}
              </b>
            </div>
            {p.budgetCapUsd ? (
              <div className="meter" aria-hidden>
                <i style={{ width: `${pct}%` }} />
              </div>
            ) : null}
            <span className="tiny muted">
              Drawing stops at 90% of the cap and warns at 70%. Leave the cap empty for no limit.
            </span>
          </div>
          <form
            className="row wrap"
            style={{ gap: 8, alignItems: "flex-end" }}
            onSubmit={(e) => {
              e.preventDefault();
              save("Budget cap", { budgetCapUsd: capNumber });
            }}
          >
            <label className="stack" style={{ gap: 6, width: 200 }}>
              <b className="small">Cost cap (USD)</b>
              <input
                className="text"
                inputMode="decimal"
                placeholder="No cap"
                value={cap}
                disabled={!p.canManage}
                onChange={(e) => setCap(e.target.value)}
              />
            </label>
            {p.canManage ? (
              <button
                className="btn"
                type="submit"
                disabled={
                  !capValid || capBelowSpend || capNumber === p.budgetCapUsd || update.isPending
                }
              >
                Save cap
              </button>
            ) : null}
          </form>
          {!capValid ? (
            <p className="err small">Enter an amount in dollars, or leave it empty.</p>
          ) : null}
          {capBelowSpend ? (
            <p className="err small">The cap cannot be below what is already spent.</p>
          ) : null}
          {!p.canManage ? (
            <p className="tiny muted">
              Only the project owner or an organisation admin can change it.
            </p>
          ) : null}
        </section>

        <section className="card pad stack" style={{ gap: 12 }} aria-labelledby="set-team">
          <h2 id="set-team">Team</h2>
          <p className="small muted">
            Everyone in the organisation can view the project. Give people a role to let them work
            on it.
          </p>
          {members.isError ? <p className="err">{members.error.message}</p> : null}
          <ul className="stack" style={{ gap: 8, listStyle: "none", margin: 0, padding: 0 }}>
            {(members.data?.items ?? []).map((m) => (
              <li key={m.id} className="row wrap" style={{ gap: 8 }}>
                <span className="grow small" style={{ minWidth: 160 }}>
                  <b>{m.displayName}</b> <span className="muted">{m.email}</span>
                </span>
                {owners.includes(m.id) ? (
                  <span className="chip">Owner</span>
                ) : (
                  <select
                    className="text"
                    aria-label={`Role for ${m.displayName}`}
                    style={{ maxWidth: 280 }}
                    disabled={!p.canManage}
                    value={team[m.id] ?? ""}
                    onChange={(e) =>
                      setTeam((t) => ({ ...t, [m.id]: e.target.value as TeamRole | "" }))
                    }
                  >
                    {ROLES.map((r) => (
                      <option key={r.value} value={r.value}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                )}
              </li>
            ))}
          </ul>
          {p.canManage ? (
            <button
              className="btn"
              type="button"
              style={{ alignSelf: "flex-start" }}
              disabled={update.isPending}
              onClick={() =>
                save("Team", {
                  team: Object.entries(team)
                    .filter((e): e is [string, TeamRole] => e[1] !== "")
                    .map(([memberId, role]) => ({ memberId, role })),
                })
              }
            >
              Save team
            </button>
          ) : null}
        </section>

        <LessonsCard
          projectId={p.id}
          canEdit={p.canEdit}
          subjects={[{ value: "film", label: "Whole film" }]}
        />

        {p.canManage ? (
          <section
            className="card pad stack"
            style={{ gap: 12, borderColor: "var(--fail)" }}
            aria-labelledby="set-delete"
          >
            <h2 id="set-delete">Delete project</h2>
            <p className="small">
              This removes the project for everyone: its plan, Bible, library, storyboards,
              keyframes, comments and exports. It cannot be undone. The usage log and activity
              history are kept for billing.
            </p>
            <form
              className="stack"
              style={{ gap: 8 }}
              onSubmit={(e) => {
                e.preventDefault();
                remove.mutate(confirm, { onSuccess: () => router.replace("/home") });
              }}
            >
              <label className="stack" style={{ gap: 6 }}>
                <span className="small">
                  Type <b>{p.name}</b> to confirm.
                </span>
                <input
                  className="text"
                  value={confirm}
                  autoComplete="off"
                  onChange={(e) => setConfirm(e.target.value)}
                  style={{ maxWidth: 420 }}
                />
              </label>
              <button
                className="btn danger"
                type="submit"
                style={{ alignSelf: "flex-start" }}
                disabled={confirm.trim() !== p.name.trim() || remove.isPending}
              >
                {remove.isPending ? "Deleting…" : "Delete this project"}
              </button>
              {remove.isError ? <p className="err">{remove.error.message}</p> : null}
            </form>
          </section>
        ) : null}
      </div>
    </>
  );
}
