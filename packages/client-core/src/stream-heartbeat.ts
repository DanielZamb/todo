import { STREAM_HEARTBEAT_HEADER } from "@todo/contract";

/** Nobody waits longer than this for a sign of life, whatever interval the server promises. */
const longestSilenceMs = 30_000;

/**
 * The longest silence on a stream whose server promised a heartbeat. Twice its interval, so that one late heartbeat
 * does not count. An older server promises nothing, and may stay silent for as long as nothing changes. A promise that
 * cannot be read is `malformed`: no Todo server sends one, and taken for silence it would hide a dead stream for good.
 */
export function heartbeatSilence(
  response: Response,
): number | "malformed" | undefined {
  const seconds = response.headers.get(STREAM_HEARTBEAT_HEADER);
  if (seconds === null) return undefined;
  return /^[1-9][0-9]{0,3}$/u.test(seconds)
    ? Math.min(Number(seconds) * 2_000, longestSilenceMs)
    : "malformed";
}
