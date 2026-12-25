import type {
  DesktopRemoteBridge,
  RemoteHostsStatus,
} from "../../desktop/bridge.ts";
import type { createDesktopSession } from "./session.ts";

type Followed = Pick<
  ReturnType<typeof createDesktopSession>,
  "getView" | "subscribe" | "retry"
>;

/** Whether the host in use can be reached. The server on this computer has no routes that could be down. */
const answers = ({ selected, remotes }: RemoteHostsStatus) =>
  selected === null ||
  remotes.some(
    ({ name, routes }) =>
      name === selected && routes.some((route) => route.active),
  );

/**
 * Asks the routes again while a window has no connection, and connects it once when one of them answers: a laptop that
 * was opened before its network came up needs no click. A server that answers and fails is not asked again and again.
 */
export function followRoutes(
  remote: Pick<DesktopRemoteBridge, "status" | "check" | "onStatusChanged">,
  session: Followed,
  everyMs = 10_000,
): () => void {
  let waitingAs: "signedOut" | "unavailable" | undefined;
  let stop: (() => void) | undefined;

  function wait(kind: "signedOut" | "unavailable") {
    let live = true;
    let known: boolean | undefined;
    const see = (status: RemoteHostsStatus) => {
      if (!live) return;
      const before = known;
      known = answers(status);
      if (kind === "unavailable" && before === false && known)
        void session.retry({ input: "unknown", compact: false });
    };
    const learn = (status: Promise<RemoteHostsStatus>) =>
      void status.then(see, () => {});
    const unlisten = remote.onStatusChanged(see);
    learn(remote.status());
    // Nothing else has asked the routes before somebody signs in, and the page shows them.
    if (kind === "signedOut") learn(remote.check());
    const timer = setInterval(() => {
      if (!known) learn(remote.check());
    }, everyMs);
    return () => {
      live = false;
      clearInterval(timer);
      unlisten();
    };
  }

  function follow() {
    const view = session.getView();
    const next =
      (view.kind === "signedOut" && !view.busy) ||
      (view.kind === "unavailable" && !view.signingOut)
        ? view.kind
        : undefined;
    if (next === waitingAs) return;
    stop?.();
    waitingAs = next;
    stop = next && wait(next);
  }

  const unsubscribe = session.subscribe(follow);
  follow();
  return () => {
    unsubscribe();
    stop?.();
  };
}
