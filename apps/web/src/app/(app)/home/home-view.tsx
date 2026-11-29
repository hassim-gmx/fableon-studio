"use client";

import { APP_NAME } from "@storyforge/shared";
import { Plus } from "lucide-react";
import Link from "next/link";
import { useDeferredValue, useState } from "react";
import { Avatar } from "../../../components/avatar";
import { NewProjectDialog } from "../../../components/new-project-dialog";
import { OrgBar } from "../../../components/org-bar";
import { ProjectCard } from "../../../components/project-card";
import { greeting, timeAgo } from "../../../lib/format";
import { useActivity, useMe, useProjects } from "../../../lib/queries";

const TABS = [
  { key: "all", label: "All projects" },
  { key: "review", label: "Needs my review" },
  { key: "mine", label: "Created by me" },
  { key: "done", label: "Finished" },
] as const;

export function HomeView() {
  const [tab, setTab] = useState<(typeof TABS)[number]["key"]>("all");
  const [search, setSearch] = useState("");
  const q = useDeferredValue(search.trim());
  const [creating, setCreating] = useState(false);
  const me = useMe();
  const projects = useProjects(tab, q);
  const review = useProjects("review", "");
  const activity = useActivity();

  const firstName = me.data?.member.displayName.split(" ")[0] ?? "";
  const waiting = review.data?.items ?? [];

  return (
    <>
      <OrgBar />
      <main className="home">
        <div className="vhead">
          <div>
            <h1>
              {greeting()}
              {firstName ? `, ${firstName}` : ""}
            </h1>
            <p>
              {waiting.length === 0
                ? "Nothing is waiting on you right now."
                : `${waiting.length} ${waiting.length === 1 ? "project is" : "projects are"} waiting on you${me.data ? ` across ${me.data.organization.name}` : ""}.`}
            </p>
          </div>
          <div className="actions">
            <input
              className="text"
              style={{ width: 240 }}
              placeholder="Search projects"
              aria-label="Search projects"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <button className="btn primary" type="button" onClick={() => setCreating(true)}>
              New project
            </button>
          </div>
        </div>

        <div className="home-grid">
          <div>
            <div className="tabs" role="tablist">
              {TABS.map((t) => {
                const n = projects.data?.counts[t.key];
                return (
                  <button
                    key={t.key}
                    className="tab"
                    role="tab"
                    aria-selected={tab === t.key}
                    onClick={() => setTab(t.key)}
                  >
                    {t.label}
                    {n ? (
                      <span className={`chip ${t.key === "review" ? "warn" : ""}`}>{n}</span>
                    ) : null}
                  </button>
                );
              })}
            </div>

            {projects.isError ? (
              <div className="empty" role="alert">
                {projects.error.message}
              </div>
            ) : projects.isLoading ? (
              <div className="empty">Loading projects…</div>
            ) : (
              <div className="pgrid">
                {projects.data?.items.map((p) => (
                  <ProjectCard key={p.id} p={p} />
                ))}
                {tab === "all" ? (
                  <button className="newcard" type="button" onClick={() => setCreating(true)}>
                    <span>
                      <Plus size={28} aria-hidden />
                      <br />
                      <b>New project</b>
                      <br />
                      <span className="small">Start from a Shot Planner PDF</span>
                    </span>
                  </button>
                ) : projects.data?.items.length === 0 ? (
                  <div className="empty" style={{ gridColumn: "1 / -1" }}>
                    {tab === "review"
                      ? "Nothing needs your review."
                      : tab === "mine"
                        ? "You have not created a project yet."
                        : "No finished projects yet."}
                  </div>
                ) : null}
              </div>
            )}
          </div>

          <aside className="stack">
            <div className="card pad">
              <h2 style={{ marginBottom: 6 }}>Waiting on you</h2>
              {waiting.length === 0 ? (
                <p className="small muted">You are all caught up.</p>
              ) : (
                <ul className="wlist">
                  {waiting.slice(0, 6).map((p) => (
                    <li key={p.id}>
                      <span
                        className="chip warn"
                        style={{ width: 20, height: 20, padding: 0, justifyContent: "center" }}
                      >
                        !
                      </span>
                      <Link href={`/projects/${p.id}/${p.currentStep}`}>
                        <b>{p.stage}</b>
                        <br />
                        <span className="tiny muted">{p.name}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="card pad">
              <h2 style={{ marginBottom: 6 }}>Recent activity</h2>
              {activity.data?.items.length ? (
                <ul className="wlist">
                  {activity.data.items.map((a) => (
                    <li key={a.id}>
                      {a.actor ? <Avatar id={a.actor.id} name={a.actor.displayName} /> : <span />}
                      <span>
                        <b>{a.actor?.displayName.split(" ")[0] ?? APP_NAME}</b> {a.text}
                        <br />
                        <span className="tiny muted">
                          {a.projectName ? `${a.projectName}, ` : ""}
                          {timeAgo(a.at)}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="small muted">Activity from your team shows up here.</p>
              )}
            </div>
          </aside>
        </div>
      </main>
      <NewProjectDialog open={creating} onOpenChange={setCreating} />
    </>
  );
}
