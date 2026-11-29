"use client";

import { APP_NAME } from "@storyforge/shared";
import * as Dialog from "@radix-ui/react-dialog";
import { MAX_PLANNER_BYTES } from "@storyforge/shared";
import { X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type DragEvent } from "react";
import { bytes } from "../lib/format";
import { useCreateProject, useMe, useMembers } from "../lib/queries";
import { Avatar } from "./avatar";

/** New project: name, Shot Planner PDF, format, budget cap, team (mockup "New project" modal). */
export function NewProjectDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const router = useRouter();
  const me = useMe();
  const members = useMembers();
  const create = useCreateProject();
  const [name, setName] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [budget, setBudget] = useState("50");
  const [team, setTeam] = useState<Set<string>>(new Set());
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);

  const meId = me.data?.member.id;

  function pick(f: File | undefined) {
    setError(null);
    if (!f) return;
    if (f.type !== "application/pdf" && !f.name.toLowerCase().endsWith(".pdf"))
      return setError("Choose a PDF file.");
    if (f.size > MAX_PLANNER_BYTES) return setError("The planner PDF can be up to 20 MB.");
    setFile(f);
    if (!name)
      setName(
        f.name
          .replace(/\.pdf$/i, "")
          .replace(/^Shot[-_ ]Planner[-_ ]?/i, "")
          .replace(/[-_]+/g, " "),
      );
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setOver(false);
    pick(e.dataTransfer.files[0]);
  }

  async function submit(e: { preventDefault(): void }) {
    e.preventDefault();
    setError(null);
    if (!file) return setError("Add the Shot Planner PDF. A project always starts from one.");
    const cap = budget.trim() === "" ? null : Number(budget);
    if (cap !== null && (!Number.isFinite(cap) || cap <= 0))
      return setError("Enter a budget cap in dollars, or leave it empty.");
    try {
      const { projectId: id, uploadError } = await create.mutateAsync({
        input: { name: name.trim(), budgetCapUsd: cap, teamMemberIds: [...team] },
        file,
        onProgress: setProgress,
      });
      onOpenChange(false);
      // On a failed upload the project still exists; its Import step offers the upload again.
      router.push(`/projects/${id}/import${uploadError ? "?upload=failed" : ""}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the project.");
    }
  }

  const busy = create.isPending;

  return (
    <Dialog.Root open={open} onOpenChange={(v) => !busy && onOpenChange(v)}>
      <Dialog.Portal>
        <Dialog.Overlay className="scrim" />
        <Dialog.Content className="modal" aria-describedby="np-desc">
          <form className="stack" style={{ gap: 14 }} onSubmit={(e) => void submit(e)}>
            <div className="row between">
              <Dialog.Title asChild>
                <h2>New project</h2>
              </Dialog.Title>
              <Dialog.Close className="iconbtn" aria-label="Close" disabled={busy}>
                <X size={16} />
              </Dialog.Close>
            </div>
            <p id="np-desc" className="small muted">
              A project starts with an approved Shot Planner. {APP_NAME} reads it and builds the
              plan for your review.
            </p>

            <label className="stack" style={{ gap: 6 }}>
              <b className="small">Project name</b>
              <input
                className="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={120}
                required
                placeholder="The Boy Who Cried Wolf"
              />
            </label>

            <label
              className={`drop${over ? " over" : ""}`}
              style={{ gridTemplateColumns: "auto 1fr", padding: 18, cursor: "pointer" }}
              onDragOver={(e) => {
                e.preventDefault();
                setOver(true);
              }}
              onDragLeave={() => setOver(false)}
              onDrop={onDrop}
            >
              <div className="pdf">PDF</div>
              <div>
                <b>{file ? file.name : "Drop the Shot Planner here"}</b>
                <div className="small muted">
                  {file ? bytes(file.size) : "PDF up to 20 MB. You can add reference images after."}
                </div>
                <span className="btn sm" style={{ marginTop: 8 }}>
                  {file ? "Choose another file" : "Choose file"}
                </span>
              </div>
              <input
                type="file"
                accept="application/pdf,.pdf"
                hidden
                onChange={(e) => pick(e.target.files?.[0])}
              />
            </label>

            <div className="row wrap" style={{ gap: 16, alignItems: "flex-start" }}>
              <label className="stack grow" style={{ gap: 6, minWidth: 200 }}>
                <b className="small">Format</b>
                <select className="text" defaultValue="16:9" aria-describedby="fmt-note">
                  <option value="16:9">16:9, 24 fps</option>
                  <option disabled>9:16, 24 fps (coming later)</option>
                  <option disabled>1:1, 24 fps (coming later)</option>
                </select>
              </label>
              <label className="stack grow" style={{ gap: 6, minWidth: 200 }}>
                <b className="small">Budget cap (USD)</b>
                <input
                  className="text num"
                  inputMode="decimal"
                  value={budget}
                  onChange={(e) => setBudget(e.target.value)}
                  placeholder="No cap"
                />
              </label>
            </div>

            <div className="stack" style={{ gap: 6 }}>
              <b className="small">Team</b>
              <div className="row wrap" style={{ gap: 6 }}>
                {members.data?.items.map((m) => {
                  const mine = m.id === meId;
                  const on = mine || team.has(m.id);
                  return (
                    <button
                      key={m.id}
                      type="button"
                      className={`chip toggle-chip ${on ? "info" : ""}`}
                      aria-pressed={on}
                      disabled={mine}
                      title={mine ? "You own this project" : undefined}
                      onClick={() =>
                        setTeam((t) => {
                          const n = new Set(t);
                          if (n.has(m.id)) n.delete(m.id);
                          else n.add(m.id);
                          return n;
                        })
                      }
                    >
                      <Avatar id={m.id} name={m.displayName} />{" "}
                      {mine ? `${m.displayName} (you)` : m.displayName}
                    </button>
                  );
                })}
              </div>
              <span className="tiny muted">
                Everyone in the organisation can see the project. Team members can edit it.
              </span>
            </div>

            {busy && progress > 0 ? (
              <div
                className="progress"
                role="progressbar"
                aria-valuenow={progress}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Uploading the planner"
              >
                <i style={{ width: `${progress}%` }} />
              </div>
            ) : null}
            {error ? (
              <p className="err" role="alert">
                {error}
              </p>
            ) : null}

            <div className="row" style={{ justifyContent: "flex-end" }}>
              <Dialog.Close className="btn" type="button" disabled={busy}>
                Cancel
              </Dialog.Close>
              <button className="btn primary" type="submit" disabled={busy}>
                {busy
                  ? progress < 100
                    ? `Uploading ${progress}%`
                    : "Checking the planner"
                  : "Create project and read planner"}
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
