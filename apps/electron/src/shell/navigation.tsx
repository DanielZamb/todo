import type { ProfileSnapshot } from "@todo/client-core";
import { Button } from "@ui-sdk/react/button";
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemIndicator,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@ui-sdk/react/menu";
import { type ReactNode, type Ref, useRef } from "react";
import { Icon } from "./icons.tsx";
import { useVisibleCount, type VisibleCountStore } from "./visible-count.ts";
import "./navigation.css";

export const planningViews = {
  all: "All tasks",
  today: "Today",
  overdue: "Overdue",
  scheduled: "Scheduled",
  inbox: "Inbox",
} as const;

export type PlanningView = keyof typeof planningViews;
export type ShellPage = PlanningView | "settings";
export type ViewCounts = Readonly<Record<PlanningView, number>>;
type Projects = ProfileSnapshot["catalog"]["projects"];
type ProjectId = Projects[number]["id"];

export const planningOrders = [
  ["planning", "Priority"],
  ["topo", "Dependency order"],
  ["lightest", "Lightest first"],
] as const;
export type PlanningOrder = (typeof planningOrders)[number][0];
export type OrderControl = {
  readonly value: PlanningOrder;
  readonly select: (value: PlanningOrder, event: Event | undefined) => void;
};

export type ShellAction = {
  id: string;
  name: string;
  select?: (event: Event) => void;
  destructive?: boolean;
  disabled?: boolean;
  description?: string;
};

export type ProfileNavigation = {
  id: string;
  name: string;
  otherProfileDraftCount?: number;
  profiles: readonly (Pick<ShellAction, "id" | "name"> & {
    hasDraft?: boolean;
    select: (event: Event | undefined) => void;
  })[];
  actions: readonly ShellAction[];
  signOut?: ShellAction;
  deleteProfile?: ShellAction;
};

function isPlanningView(view: string): view is PlanningView {
  return Object.hasOwn(planningViews, view);
}

export function deleteProfileActionLabel(name: string): string {
  return `Delete "${name}"…`;
}

export function ShellActions({ actions }: { actions: readonly ShellAction[] }) {
  return actions.map(
    ({ id, name, select, destructive, disabled, description }) => (
      <MenuItem
        key={id}
        value={id}
        onSelect={select}
        destructive={destructive}
        disabled={disabled}
        aria-description={description}
      >
        {name}
      </MenuItem>
    ),
  );
}

function ProfileItems({ profile }: { profile: ProfileNavigation }) {
  return (
    <>
      <MenuRadioGroup
        name="profiles"
        value={profile.id}
        onValueChange={(next, details) =>
          profile.profiles.find(({ id }) => id === next)?.select(details.event)
        }
      >
        <MenuGroupLabel>Profiles</MenuGroupLabel>
        {profile.profiles.map(({ id, name, hasDraft }) => (
          <MenuRadioItem
            key={id}
            value={id}
            label={name}
            aria-label={name}
            aria-description={hasDraft ? "Unsaved draft" : undefined}
            closeOnSelect
          >
            <span>{name}</span>
            {hasDraft && (
              <span
                className="shell-profile-draft-badge"
                data-testid={`profile-draft-badge-${id}`}
              >
                Draft
              </span>
            )}
            <MenuItemIndicator />
          </MenuRadioItem>
        ))}
      </MenuRadioGroup>
      {profile.actions.length > 0 && (
        <>
          <MenuSeparator />
          <MenuGroup>
            <ShellActions actions={profile.actions} />
          </MenuGroup>
        </>
      )}
    </>
  );
}

export function Sidebar({
  page,
  profile,
  counts,
  select,
  settingsRef,
  projects,
  project,
  selectProject,
  host,
}: {
  page: ShellPage;
  profile?: ProfileNavigation;
  counts?: ViewCounts;
  select: (page: ShellPage, event: Event | undefined) => void;
  settingsRef: Ref<HTMLButtonElement>;
  projects?: Projects;
  project?: ProjectId;
  selectProject: (id: ProjectId, event: Event) => void;
  /** The remote host in use, above Settings. */
  host?: ReactNode;
}) {
  return (
    <aside className="shell-sidebar" aria-label="Sidebar" data-shell-navigation>
      {profile && (
        <Menu>
          <MenuTrigger
            className="shell-profile"
            aria-label={`Profile: ${profile.name}`}
            aria-description={
              (profile.otherProfileDraftCount ?? 0) > 0
                ? "Unsaved drafts in other Profiles"
                : undefined
            }
          >
            <span className="shell-profile-mark" aria-hidden="true">
              {Array.from(profile.name)[0]}
            </span>
            <span className="truncate grow text-start">{profile.name}</span>
            {(profile.otherProfileDraftCount ?? 0) > 0 && (
              <span
                className="shell-profile-draft-dot"
                aria-hidden="true"
                data-testid="sidebar-other-draft-dot"
              />
            )}
            <Icon name="chevrons" />
          </MenuTrigger>
          <MenuContent
            className="shell-menu shell-profile-menu"
            align="start"
            sideOffset={8}
          >
            <ProfileItems profile={profile} />
            {profile.signOut && (
              <>
                <MenuSeparator />
                <ShellActions actions={[profile.signOut]} />
              </>
            )}
            {profile.deleteProfile && (
              <>
                <MenuSeparator />
                <ShellActions actions={[profile.deleteProfile]} />
              </>
            )}
          </MenuContent>
        </Menu>
      )}
      <nav className="flex flex-col gap-px" aria-label="Planning views">
        {Object.entries(planningViews).map(([key, label]) => {
          if (!isPlanningView(key)) return null;
          const count = counts?.[key];
          return (
            <Button
              key={key}
              className="shell-nav-row"
              aria-current={!project && page === key ? "page" : undefined}
              onClick={(event) => select(key, event.nativeEvent)}
            >
              <Icon name={key} />
              <span>{label}</span>
              {count !== undefined && (
                <small
                  className={
                    key === "overdue" && count > 0
                      ? "shell-overdue-count"
                      : undefined
                  }
                >
                  {count}
                </small>
              )}
            </Button>
          );
        })}
      </nav>
      {projects && projects.length > 0 && (
        <nav aria-label="Projects" className="shell-projects">
          <h2>Projects</h2>
          {projects.map(({ id, name, open_task_count }) => (
            <Button
              key={id}
              className="shell-nav-row"
              aria-current={
                page !== "settings" && id === project ? "page" : undefined
              }
              onClick={(event) => selectProject(id, event.nativeEvent)}
            >
              <Icon name="folder" />
              <span className="truncate" title={name}>
                {name}
              </span>
              <small>{open_task_count}</small>
            </Button>
          ))}
        </nav>
      )}
      {host}
      <Button
        ref={settingsRef}
        className="shell-nav-row mt-auto"
        aria-current={page === "settings" ? "page" : undefined}
        onClick={(event) => select("settings", event.nativeEvent)}
      >
        <Icon name="settings" />
        <span>Settings</span>
      </Button>
    </aside>
  );
}

function CompactTaskCount({
  name,
  store,
  fallback,
  defaultCount,
}: {
  name: string;
  store: VisibleCountStore | undefined;
  fallback: number | undefined;
  defaultCount: number | undefined;
}) {
  const visibleCount = useVisibleCount(store, fallback);
  const count = visibleCount ?? defaultCount;
  return (
    <small>
      {name}
      {count !== undefined && ` · ${count} ${count === 1 ? "task" : "tasks"}`}
    </small>
  );
}

export function CompactNavigation({
  view,
  title,
  profile,
  counts,
  visibleCount,
  visibleCountStore,
  actions,
  order,
  projects,
  project,
  selectProject,
  select,
  expand,
  triggerRef,
  heading,
}: {
  view: PlanningView;
  title?: string;
  profile?: ProfileNavigation;
  counts?: ViewCounts;
  visibleCount?: number;
  visibleCountStore?: VisibleCountStore;
  actions?: readonly ShellAction[];
  order?: OrderControl;
  projects?: Projects;
  project?: ProjectId;
  selectProject: (id: ProjectId, event: Event | undefined) => void;
  select: (page: ShellPage, event: Event | undefined) => void;
  expand: (event: Event) => void;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  heading: React.RefObject<HTMLHeadingElement | null>;
}) {
  const movingToView = useRef(false);
  return (
    <Menu
      onOpenChange={(open) => {
        if (open) movingToView.current = false;
      }}
    >
      <MenuTrigger
        ref={triggerRef}
        className="shell-compact-title"
        aria-label="Navigate tasks"
      >
        <span className="shell-compact-label">
          <strong>{title ?? planningViews[view]}</strong>
          {profile && (
            <CompactTaskCount
              name={profile.name}
              store={visibleCountStore}
              fallback={visibleCount}
              defaultCount={title ? undefined : counts?.[view]}
            />
          )}
        </span>
        {(profile?.otherProfileDraftCount ?? 0) > 0 && (
          <span
            className="shell-profile-draft-dot"
            aria-hidden="true"
            data-testid="compact-other-draft-dot"
          />
        )}
        <Icon name="chevrons" />
      </MenuTrigger>
      <MenuContent
        aria-label="Navigate tasks"
        className="shell-menu shell-compact-menu"
        align="start"
        sideOffset={4}
        collisionPadding={8}
        finalFocus={() =>
          movingToView.current ? heading.current : triggerRef.current
        }
      >
        <MenuRadioGroup
          name="planning-views"
          value={title ? "" : view}
          onValueChange={(next, details) => {
            if (!isPlanningView(next)) return;
            movingToView.current = true;
            select(next, details.event);
          }}
        >
          <MenuGroupLabel>Planning views</MenuGroupLabel>
          {Object.entries(planningViews).map(
            ([key, label]) =>
              isPlanningView(key) && (
                <MenuRadioItem
                  key={key}
                  value={key}
                  label={label}
                  aria-label={label}
                  closeOnSelect
                >
                  <Icon name={key} />
                  <span>{label}</span>
                  {counts && (
                    <small className="shell-compact-option-count">
                      {counts[key]}
                    </small>
                  )}
                  <MenuItemIndicator
                    keepMounted
                    className="shell-compact-indicator"
                  />
                </MenuRadioItem>
              ),
          )}
        </MenuRadioGroup>
        {Boolean(projects?.length) && (
          <MenuRadioGroup
            name="projects"
            value={project ?? null}
            onValueChange={(next, details) => {
              const entry = projects?.find(({ id }) => id === next);
              if (entry) {
                movingToView.current = true;
                selectProject(entry.id, details.event);
              }
            }}
          >
            <MenuGroupLabel>Projects</MenuGroupLabel>
            {projects?.map(({ id, name, open_task_count }) => (
              <MenuRadioItem
                key={id}
                value={id}
                label={name}
                aria-label={name}
                closeOnSelect
              >
                <Icon name="folder" />
                <span>{name}</span>
                <small className="shell-compact-option-count">
                  {open_task_count}
                </small>
                <MenuItemIndicator
                  keepMounted
                  className="shell-compact-indicator"
                />
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        )}
        {profile && (
          <>
            <MenuSeparator />
            <ProfileItems profile={profile} />
          </>
        )}
        {order && (
          <>
            <MenuSeparator />
            <MenuRadioGroup
              name="task-order"
              value={order.value}
              onValueChange={(next, details) => {
                const choice = planningOrders.find(([id]) => id === next);
                if (choice) order.select(choice[0], details.event);
              }}
            >
              <MenuGroupLabel>Order</MenuGroupLabel>
              {planningOrders.map(([id, label]) => (
                <MenuRadioItem
                  key={id}
                  value={id}
                  label={label}
                  aria-label={label}
                  closeOnSelect
                >
                  <span>{label}</span>
                  <MenuItemIndicator />
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </>
        )}
        {actions && actions.length > 0 && (
          <>
            <MenuSeparator />
            <ShellActions actions={actions} />
          </>
        )}
        <MenuSeparator />
        <MenuItem
          value="settings"
          onSelect={(event) => {
            movingToView.current = true;
            select("settings", event);
          }}
        >
          <Icon name="settings" />
          Settings
        </MenuItem>
        <MenuItem value="expand" aria-label="Expand window" onSelect={expand}>
          <Icon name="expand" />
          Expand window
        </MenuItem>
        {profile?.signOut && <ShellActions actions={[profile.signOut]} />}
        {profile?.deleteProfile && (
          <ShellActions actions={[profile.deleteProfile]} />
        )}
      </MenuContent>
    </Menu>
  );
}
