"use client";

import { OrganizationSwitcher, UserButton } from "@clerk/nextjs";
import Link from "next/link";
import { FableonLogo } from "./brand/fableon-logo";
import { NotificationBell } from "./bell";
import { ThemeButton } from "./theme-button";

export function OrgBar() {
  return (
    <header className="orgbar">
      <Link className="orgbar-brand" href="/home" aria-label="Fableon home">
        <span className="brand-wide">
          <FableonLogo variant="horizontal" theme="auto" height={26} loading="eager" />
        </span>
        <span className="brand-narrow">
          <FableonLogo variant="mark" theme="auto" height={28} loading="eager" />
        </span>
      </Link>
      <OrganizationSwitcher
        hidePersonal
        afterSelectOrganizationUrl="/home"
        afterCreateOrganizationUrl="/home"
        appearance={{
          elements: { organizationSwitcherTrigger: { padding: "6px 10px", borderRadius: 10 } },
        }}
      />
      <div className="grow" />
      <NotificationBell />
      <ThemeButton />
      <UserButton />
    </header>
  );
}
