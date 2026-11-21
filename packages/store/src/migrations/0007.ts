export const committedProfileDeletion =
  "outcome = 'committed' AND json_extract(event, '$.kind') = 'ProfileDeleted'";

export const profileDeletionIndex = `
  CREATE INDEX IF NOT EXISTS op_log_profile_deletions ON op_log(profile, seq)
  WHERE ${committedProfileDeletion};
`;
