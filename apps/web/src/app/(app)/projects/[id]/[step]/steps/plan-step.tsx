"use client";

import { APP_NAME } from "@storyforge/shared";
import type { ProjectDetailDto } from "@storyforge/shared";
import { useState } from "react";
import { usePlan, usePlanAction, useEditBible, type PlanView } from "../../../../../../lib/queries";

interface Character {
  id: string;
  name: string;
  kind: "character" | "extra";
  role: string;
  look: string;
  mustHave: string[];
  mustNot: string[];
  expressions: Record<string, { label: string; shots: string[] }>;
  shots: string[];
}
interface Location {
  id: string;
  name: string;
  description: string;
  landmarks: string[];
  lighting: Record<string, string>;
  shots: string[];
}
interface Shot {
  id: string;
  seconds: number;
  framing: string;
  camera: string;
  action: string;
  cast: string[];
  timeOfDay: string;
  dialogue: { speaker: string; line: string } | null;
  keyframePlan: { slots: string[] };
}
interface Film {
  storyRules: { rule: string; kind: string }[];
}

const TABS = [
  { key: "cast", label: "Characters" },
  { key: "places", label: "Locations" },
  { key: "shots", label: "Shots" },
  { key: "rules", label: "Story rules" },
] as const;

function filesOf<T>(v: PlanView, prefix: string): T[] {
  return Object.entries(v.bible)
    .filter(([p]) => p.startsWith(prefix))
    .map(([, f]) => f.json as T);
}

/** Plan and Production Bible (mockup step 2): review, edit, approve. */
export function PlanStep({ p }: { p: ProjectDetailDto }) {
  const plan = usePlan(p.id, p.planner !== null);
  const approve = usePlanAction(p.id, "approve");
  const [tab, setTab] = useState<(typeof TABS)[number]["key"]>("cast");
  const v = plan.data;

  if (!v || v.status === "uploaded" || v.status === "parsing")
    return <div className="empty">The plan appears here once the planner has been read.</div>;
  if (v.status === "failed")
    return <div className="empty">The planner could not be read. Open Import to try again.</div>;

  const characters = filesOf<Character>(v, "characters/");
  const locations = filesOf<Location>(v, "locations/");
  const shots = filesOf<Shot>(v, "shots/").sort((a, b) => a.id.localeCompare(b.id));
  const film = v.bible.film?.json as Film | undefined;
  const approved = v.status === "approved";
  const counts = {
    cast: characters.length,
    places: locations.length,
    shots: shots.length,
    rules: film?.storyRules.length ?? 0,
  };

  return (
    <>
      <div className="vhead">
        <div>
          <h1>Plan and Production Bible</h1>
          <p>
            Check what {APP_NAME} understood. Everything is editable, and nothing is drawn until you
            approve it.
          </p>
        </div>
        <div className="actions">
          {approved ? (
            <span className="chip pass">Approved</span>
          ) : (
            <button
              className="btn primary"
              type="button"
              disabled={!v.canEdit || approve.isPending}
              onClick={() => approve.mutate()}
            >
              {approve.isPending ? "Approving…" : "Approve plan and Bible"}
            </button>
          )}
        </div>
      </div>
      {approve.isError ? (
        <p className="err" role="alert">
          {approve.error.message}
        </p>
      ) : null}

      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.key}
            className="tab"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
          >
            {t.label} <span className="chip">{counts[t.key]}</span>
          </button>
        ))}
      </div>

      {tab === "cast" ? (
        <div
          className="grid"
          style={{ gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))" }}
        >
          {characters.map((c) => (
            <CharacterCard key={c.id} c={c} projectId={p.id} canEdit={v.canEdit && !approved} />
          ))}
        </div>
      ) : null}

      {tab === "places" ? (
        <div
          className="grid"
          style={{ gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))" }}
        >
          {locations.map((l) => (
            <div key={l.id} className="card pad stack" style={{ gap: 8 }}>
              <div className="row between">
                <h3>{l.name}</h3>
                <span className="chip">{l.shots.length} shots</span>
              </div>
              <p className="small muted">{l.description}</p>
              <div className="row wrap" style={{ gap: 6 }}>
                {l.landmarks.map((m) => (
                  <span key={m} className="chip">
                    {m}
                  </span>
                ))}
              </div>
              <div className="small">
                {Object.entries(l.lighting).map(([t, d]) => (
                  <div key={t}>
                    <b>{t}:</b> <span className="muted">{d}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {tab === "shots" ? (
        <div className="card" style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
            <thead>
              <tr>
                {[
                  "Shot",
                  "Sec",
                  "Framing",
                  "What we see",
                  "Cast",
                  "Dialogue",
                  "Time",
                  "Keyframes",
                ].map((h) => (
                  <th
                    key={h}
                    style={{
                      textAlign: "left",
                      padding: "10px 12px",
                      borderBottom: "1px solid var(--line)",
                      color: "var(--ink-2)",
                      fontSize: 12,
                    }}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shots.map((s) => (
                <tr key={s.id}>
                  <td
                    style={{ padding: "10px 12px", borderBottom: "1px solid var(--line)" }}
                    className="num"
                  >
                    <b>{s.id}</b>
                  </td>
                  <td
                    style={{ padding: "10px 12px", borderBottom: "1px solid var(--line)" }}
                    className="num"
                  >
                    {s.seconds}
                  </td>
                  <td style={{ padding: "10px 12px", borderBottom: "1px solid var(--line)" }}>
                    {s.framing}
                    <br />
                    <span className="tiny muted">{s.camera}</span>
                  </td>
                  <td style={{ padding: "10px 12px", borderBottom: "1px solid var(--line)" }}>
                    {s.action}
                  </td>
                  <td
                    style={{ padding: "10px 12px", borderBottom: "1px solid var(--line)" }}
                    className="small"
                  >
                    {s.cast.join(", ")}
                  </td>
                  <td
                    style={{ padding: "10px 12px", borderBottom: "1px solid var(--line)" }}
                    className="small muted"
                  >
                    {s.dialogue ? `${s.dialogue.speaker}: “${s.dialogue.line}”` : "None"}
                  </td>
                  <td
                    style={{ padding: "10px 12px", borderBottom: "1px solid var(--line)" }}
                    className="small"
                  >
                    {s.timeOfDay}
                  </td>
                  <td style={{ padding: "10px 12px", borderBottom: "1px solid var(--line)" }}>
                    <span className={`chip ${s.keyframePlan.slots.length > 1 ? "info" : ""}`}>
                      {s.keyframePlan.slots.length > 1 ? "Start + end" : "1"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {tab === "rules" ? (
        <div className="card pad stack">
          <h2>From the creator’s intent</h2>
          <ul className="stack" style={{ listStyle: "none", padding: 0, margin: 0, gap: 10 }}>
            {film?.storyRules.map((r) => (
              <li key={r.rule} className="row between" style={{ alignItems: "flex-start" }}>
                <span>✓ {r.rule}</span>
                <span className={`chip ${r.kind === "hard" ? "warn" : ""}`}>
                  {r.kind === "hard"
                    ? "Hard rule"
                    : r.kind === "expression"
                      ? "Expression"
                      : "Style"}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </>
  );
}

const lines = (s: string) =>
  s
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);

function CharacterCard({
  c,
  projectId,
  canEdit,
}: {
  c: Character;
  projectId: string;
  canEdit: boolean;
}) {
  const edit = useEditBible(projectId);
  const [editing, setEditing] = useState(false);
  const [must, setMust] = useState(c.mustHave.join("\n"));
  const [never, setNever] = useState(c.mustNot.join("\n"));
  const faces = Object.values(c.expressions);

  return (
    <div className="card pad stack" style={{ gap: 8 }}>
      <div className="row between">
        <h3>{c.name}</h3>
        {c.kind === "extra" ? (
          <span className="chip warn">Suggested extra</span>
        ) : (
          <span className="chip">{c.shots.length} shots</span>
        )}
      </div>
      <div className="small muted">{c.role}</div>
      {editing ? (
        <form
          className="stack"
          style={{ gap: 8 }}
          onSubmit={(e) => {
            e.preventDefault();
            edit.mutate(
              {
                path: `characters/${c.id}`,
                json: { ...c, mustHave: lines(must), mustNot: lines(never) },
              },
              { onSuccess: () => setEditing(false) },
            );
          }}
        >
          <label className="stack small" style={{ gap: 4 }}>
            <b>Must have (one per line)</b>
            <textarea
              className="text"
              rows={6}
              value={must}
              onChange={(e) => setMust(e.target.value)}
            />
          </label>
          <label className="stack small" style={{ gap: 4 }}>
            <b>Must not (one per line)</b>
            <textarea
              className="text"
              rows={3}
              value={never}
              onChange={(e) => setNever(e.target.value)}
            />
          </label>
          {edit.isError ? <p className="err">{edit.error.message}</p> : null}
          <div className="row" style={{ justifyContent: "flex-end" }}>
            <button className="btn sm" type="button" onClick={() => setEditing(false)}>
              Cancel
            </button>
            <button className="btn primary sm" type="submit" disabled={edit.isPending}>
              Save
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="row wrap" style={{ gap: 6 }}>
            {c.mustHave.map((a) => (
              <span key={a} className="chip">
                {a}
              </span>
            ))}
          </div>
          {faces.length > 0 ? (
            <div className="small">
              <b>{faces.length} expressions:</b>{" "}
              <span className="muted">{faces.map((f) => f.label).join(", ")}</span>
            </div>
          ) : null}
          {canEdit ? (
            <button
              className="btn ghost sm"
              type="button"
              style={{ alignSelf: "flex-start" }}
              onClick={() => setEditing(true)}
            >
              Edit
            </button>
          ) : null}
        </>
      )}
    </div>
  );
}
