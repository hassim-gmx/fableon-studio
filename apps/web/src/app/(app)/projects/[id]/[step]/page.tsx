import { projectStep } from "@storyforge/shared";
import { notFound } from "next/navigation";
import { ProjectShell } from "./project-shell";

export default async function ProjectStepPage({
  params,
}: {
  params: Promise<{ id: string; step: string }>;
}) {
  const { id, step } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  if (step === "settings") return <ProjectShell id={id} step="settings" />;
  const parsed = projectStep.safeParse(step);
  if (!parsed.success) notFound();
  return <ProjectShell id={id} step={parsed.data} />;
}
