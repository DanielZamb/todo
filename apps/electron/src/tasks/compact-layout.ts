import { wideWindowWidth } from "../../desktop/bridge.ts";

const compactQuery = `(width < ${wideWindowWidth}px)`;

export const compactNow = () => matchMedia(compactQuery).matches;

export function subscribeToLayout(listener: () => void) {
  const media = matchMedia(compactQuery);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}
