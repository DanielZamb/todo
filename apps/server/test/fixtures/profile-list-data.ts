const bearer = (kind: "ses" | "tok", digit: string) =>
  `${kind}_${digit.repeat(64)}`;

export const profileListCredentials = [
  {
    label: "profile-list-owner",
    secret: bearer("ses", "a"),
    profile: null,
    scope: "read-write",
  },
  {
    label: "profile-list-unscoped",
    secret: bearer("tok", "b"),
    profile: null,
    scope: "read-only",
  },
  {
    label: "profile-list-scoped",
    secret: bearer("tok", "c"),
    profile: "team-2a",
    scope: "read-only",
  },
  {
    label: "profile-list-scoped-write",
    secret: bearer("tok", "d"),
    profile: "team-2b",
    scope: "read-write",
  },
  {
    label: "profile-list-revoked",
    secret: bearer("tok", "e"),
    profile: "deleted",
    scope: "read-only",
  },
  {
    label: "profile-list-expired",
    secret: bearer("tok", "f"),
    profile: "team-2a",
    scope: "read-only",
  },
  {
    label: "profile-list-unscoped-write",
    secret: bearer("tok", "9"),
    profile: null,
    scope: "read-write",
  },
] as const;
