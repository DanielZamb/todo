import { expect, it } from "@effect/vitest";
import type { ProfileSnapshot } from "@todo/client-core";
import { createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  CompactNavigation,
  deleteProfileActionLabel,
  type ProfileNavigation,
  Sidebar,
} from "./navigation.tsx";

const profileNav: ProfileNavigation = {
  id: "work",
  name: "Personal",
  profiles: [
    { id: "personal", name: "Personal", select: () => {} },
    { id: "work", name: "Work", select: () => {} },
  ],
  actions: [{ id: "profiles-and-projects", name: "Profiles and Projects" }],
  signOut: { id: "sign-out", name: "Sign out" },
  deleteProfile: {
    id: "delete-profile",
    name: deleteProfileActionLabel("Personal"),
    destructive: true,
  },
};

const projects = [
  { id: "p1", name: "Launch", open_task_count: 4 },
] as unknown as ProfileSnapshot["catalog"]["projects"];

const counts = { all: 12, today: 3, overdue: 1, scheduled: 2, inbox: 4 };

it("formats Delete action with active Profile name and renders aligned Compact & Sidebar nav", () => {
  expect(deleteProfileActionLabel("Personal")).toBe('Delete "Personal"…');

  const sidebarHtml = renderToStaticMarkup(
    <Sidebar
      page="all"
      profile={profileNav}
      counts={counts}
      projects={projects}
      select={() => {}}
      selectProject={() => {}}
      settingsRef={createRef()}
    />,
  );
  expect(sidebarHtml).toContain("Personal");
  expect(sidebarHtml).toContain("Launch");
  expect(sidebarHtml).toContain("4");

  const compactHtml = renderToStaticMarkup(
    <CompactNavigation
      view="all"
      profile={profileNav}
      counts={counts}
      visibleCount={1}
      projects={projects}
      select={() => {}}
      selectProject={() => {}}
      expand={() => {}}
      triggerRef={createRef()}
      heading={createRef()}
    />,
  );
  expect(compactHtml).toContain("1 task");
  expect(compactHtml).toContain("Personal · 1 task");
  expect(compactHtml).toContain("All tasks");
});
