import { Button } from "@ui-sdk/react/button";
import type {
  DesktopEditorDraft,
  DesktopProfileDraftSummary,
} from "../../desktop/bridge.ts";
import type { Profile, ProfileId } from "../session/session-types.ts";
import "./other-profile-draft-banner.css";

export type OtherProfileDraftItem = {
  readonly profileId: ProfileId;
  readonly profileName: string;
  readonly hasQuickAddDraft: boolean;
  readonly quickAddPreview?: string;
  readonly editorDraftCount: number;
  readonly editorDrafts: readonly DesktopEditorDraft[];
  readonly totalDraftCount: number;
};

function disambiguatedProfileName(
  profiles: readonly Pick<Profile, "id" | "name">[],
  profile: Pick<Profile, "id" | "name">,
): string {
  return profiles.filter((candidate) => candidate.name === profile.name)
    .length > 1
    ? `${profile.name} (${profile.id})`
    : profile.name;
}

/** Filters persisted draft summaries to other currently reachable Profiles. */
export function selectOtherProfileDrafts(
  summaries: readonly DesktopProfileDraftSummary[],
  profiles: readonly Pick<Profile, "id" | "name">[],
  activeProfileId: ProfileId,
): readonly OtherProfileDraftItem[] {
  const byId = new Map(
    summaries.map((summary) => [summary.profileId, summary]),
  );
  const items: OtherProfileDraftItem[] = [];
  for (const profile of profiles) {
    if (profile.id === activeProfileId) continue;
    const summary = byId.get(profile.id);
    if (!summary) continue;
    const totalDraftCount =
      (summary.hasQuickAddDraft ? 1 : 0) + summary.editorDraftCount;
    if (totalDraftCount <= 0) continue;
    items.push({
      profileId: profile.id,
      profileName: disambiguatedProfileName(profiles, profile),
      hasQuickAddDraft: summary.hasQuickAddDraft,
      ...(summary.quickAddPreview === undefined
        ? {}
        : { quickAddPreview: summary.quickAddPreview }),
      editorDraftCount: summary.editorDraftCount,
      editorDrafts: summary.editorDrafts,
      totalDraftCount,
    });
  }
  return items;
}

function draftDetailText(entry: OtherProfileDraftItem): string | undefined {
  if (entry.hasQuickAddDraft && entry.editorDraftCount > 0) {
    return "Quick add and task edits";
  }
  if (entry.hasQuickAddDraft) {
    return entry.quickAddPreview
      ? `Quick add: ${entry.quickAddPreview}`
      : "Quick add";
  }
  const latestTitle = entry.editorDrafts[0]?.title.trim();
  return latestTitle || undefined;
}

export function OtherProfileDraftBanner({
  drafts,
  onSwitch,
}: {
  readonly drafts: readonly OtherProfileDraftItem[];
  readonly onSwitch: (
    profileId: ProfileId,
    profileName: string,
    event: Event,
  ) => void;
}) {
  if (drafts.length === 0) return null;
  return (
    <aside
      className="other-profile-draft-banner"
      aria-label="Unsaved drafts in other Profiles"
      data-testid="other-profile-draft-banner"
    >
      {drafts.map((entry) => {
        const detail = draftDetailText(entry);
        return (
          <div
            key={entry.profileId}
            className="other-profile-draft-row"
            data-testid={`other-profile-draft-${entry.profileId}`}
          >
            <span className="other-profile-draft-dot" aria-hidden="true" />
            <div className="other-profile-draft-copy">
              <span className="other-profile-draft-title">
                {entry.totalDraftCount === 1
                  ? `Unsaved draft in ${entry.profileName}`
                  : `Unsaved draft in ${entry.profileName} (${entry.totalDraftCount})`}
              </span>
              {detail && (
                <span className="other-profile-draft-detail">{detail}</span>
              )}
            </div>
            <Button
              type="button"
              className="other-profile-draft-switch"
              aria-label={`Switch to ${entry.profileName}`}
              data-testid={`switch-draft-profile-${entry.profileId}`}
              onClick={(event) =>
                onSwitch(entry.profileId, entry.profileName, event.nativeEvent)
              }
            >
              Switch
            </Button>
          </div>
        );
      })}
    </aside>
  );
}
