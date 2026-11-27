import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { Providers } from "../../components/providers";

/** Signed-in area. Every page here needs an active organisation (the tenant). */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const { userId, orgId } = await auth();
  if (!userId) redirect("/sign-in");
  if (!orgId) redirect("/select-org");
  return <Providers>{children}</Providers>;
}
