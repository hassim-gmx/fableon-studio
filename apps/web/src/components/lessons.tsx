"use client";

import { ChevronDown, X } from "lucide-react";
import { useState } from "react";
import { useAddLesson, useLessons, useRemoveLesson } from "../lib/queries";

const SOURCE: Record<string, string> = { review: "From AI reviews", person: "From your changes" };

/**
 * "What the AI has learned": corrections remembered across shots. Every later prompt and review
 * for the same character, shot size or shot is told about them. People can remove a wrong one or
 * write a rule of their own.
 */
export function LessonsCard({
  projectId,
  canEdit,
  subjects,
}: {
  projectId: string;
  canEdit: boolean;
  /** Who a new rule can be for (the whole film, each character, each shot). */
  subjects: { value: string; label: string }[];
}) {
  const q = useLessons(projectId);
  const add = useAddLesson(projectId);
  const remove = useRemoveLesson(projectId);
  const [subject, setSubject] = useState("film");
  const [text, setText] = useState("");
  const lessons = q.data?.lessons ?? [];

  return (
    <details className="card acc lessons" style={{ marginBottom: 16 }}>
      <summary>
        <span className="grow">
          <b>What the AI has learned</b>{" "}
          <span className="muted small">
            {lessons.length
              ? `${lessons.length} ${lessons.length === 1 ? "rule" : "rules"} used in every redraw and review`
              : "Nothing yet. Corrections are remembered here."}
          </span>
        </span>
        <ChevronDown size={14} className="acc-arrow" aria-hidden />
      </summary>
      <div className="acc-body stack" style={{ gap: 10 }}>
        <p className="tiny muted">
          When a review finds a problem or you ask for a change, the lesson is kept here. Later
          panels and keyframes of the same character, shot size or shot are told to avoid it, and
          reviews check it closely. The most frequent come first.
        </p>
        {q.isError ? <p className="err">{q.error.message}</p> : null}
        {lessons.length ? (
          <ul className="lesson-list">
            {lessons.map((l) => (
              <li key={l.id} className="row" style={{ gap: 8, alignItems: "flex-start" }}>
                <span className="chip">{l.subjectLabel}</span>
                <span className="grow small">
                  {l.text}
                  <span className="tiny muted">
                    {" "}
                    · {SOURCE[l.source] ?? l.source}
                    {l.source === "review" && l.hits > 1 ? `, seen ${l.hits} times` : ""}
                    {l.lastShotCode ? `, last in ${l.lastShotCode}` : ""}
                  </span>
                </span>
                {canEdit ? (
                  <button
                    className="btn ghost sm icon"
                    type="button"
                    aria-label={`Forget: ${l.text}`}
                    title="Forget this"
                    disabled={remove.isPending}
                    onClick={() => remove.mutate(l.id)}
                  >
                    <X size={14} aria-hidden />
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        {canEdit ? (
          <form
            className="row wrap"
            style={{ gap: 8 }}
            onSubmit={(e) => {
              e.preventDefault();
              add.mutate({ subject, text: text.trim() }, { onSuccess: () => setText("") });
            }}
          >
            <select
              className="text"
              aria-label="Who the rule is for"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              style={{ maxWidth: 180 }}
            >
              {subjects.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
            <input
              className="text grow"
              placeholder="e.g. Theo always holds his crook in his right hand"
              value={text}
              maxLength={200}
              onChange={(e) => setText(e.target.value)}
              style={{ minWidth: 200 }}
            />
            <button
              className="btn sm"
              type="submit"
              disabled={text.trim().length < 4 || add.isPending}
            >
              Add rule
            </button>
          </form>
        ) : null}
        {add.isError ? <p className="err">{add.error.message}</p> : null}
        {remove.isError ? <p className="err">{remove.error.message}</p> : null}
      </div>
    </details>
  );
}
