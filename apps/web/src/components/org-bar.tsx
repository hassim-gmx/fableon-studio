"use client";

import { OrganizationSwitcher, UserButton } from "@clerk/nextjs";
import { NotificationBell } from "./bell";
import { ThemeButton } from "./theme-button";

export function OrgBar() {
  return (
    <header className="orgbar">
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
