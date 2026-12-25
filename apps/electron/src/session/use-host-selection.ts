import { useEffect } from "react";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";

/**
 * Starts the Session of a window again when the app uses another host. Every window with a Session needs this, because
 * any of them can be open while another one changes the host.
 */
export function useHostSelection(
  { remote }: Pick<DesktopBridge, "remote">,
  session: Pick<DesktopSession, "switchHost">,
) {
  useEffect(
    () => remote?.onSelectionChanged(() => void session.switchHost()),
    [remote, session],
  );
}
