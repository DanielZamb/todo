export const MAX_PROFILE_NAME = 200;
export const MIN_PASSPHRASE_LENGTH = 12;
export const MAX_PASSPHRASE_LENGTH = 1024;
export const MAX_PASS_HINT = `${MIN_PASSPHRASE_LENGTH}–1,024 characters`;

export function validateProfileName(
  raw: string,
):
  | { readonly ok: true; readonly name: string }
  | { readonly ok: false; readonly error: string } {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: false, error: "Enter a Profile name." };
  }
  if (trimmed.length > MAX_PROFILE_NAME) {
    return {
      ok: false,
      error: `Profile names must be at most ${MAX_PROFILE_NAME} characters.`,
    };
  }
  return { ok: true, name: trimmed };
}

export function validateSetupPassphrase(
  raw: string,
):
  | { readonly ok: true; readonly passphrase: string }
  | { readonly ok: false; readonly error: string } {
  if (
    raw.length < MIN_PASSPHRASE_LENGTH ||
    raw.length > MAX_PASSPHRASE_LENGTH
  ) {
    return {
      ok: false,
      error: `Owner passphrase must be between ${MIN_PASSPHRASE_LENGTH} and ${MAX_PASSPHRASE_LENGTH} characters.`,
    };
  }
  return { ok: true, passphrase: raw };
}
