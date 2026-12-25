import { parseRemoteRoute, routeProvesHost } from "@todo/client-core";
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog";
import { Button } from "@ui-sdk/react/button";
import "../shell/profile-lifecycle.css";

/** Whether an address sends everything in clear text over a network that others can be on. */
export function isPlainLan(address: string) {
  try {
    const route = parseRemoteRoute(address);
    return route.kind === "lan" && !routeProvesHost(route);
  } catch {
    // Still being typed. A wrong address is refused when it is stored.
    return false;
  }
}

/** Says what a LAN address does not protect, wherever one is shown or typed. */
export function PlainLanWarning({
  addresses,
}: {
  readonly addresses: readonly string[];
}) {
  return addresses.some(isPlainLan) ? (
    <p className="remote-host-warning" data-testid="plain-lan-warning">
      The LAN address is not encrypted: others on that network can read the
      Tasks and the credential, and nothing stops an attacker there who pretends
      to be the host. Sign in with an Access Token instead of the passphrase: it
      can do less, and you can revoke it.
    </p>
  ) : null;
}

/** Asks before the sign-in and the drafts of a host go. Nothing brings them back. */
export function RemoveHostDialog({
  name,
  cancel,
  remove,
}: {
  readonly name: string;
  readonly cancel: () => void;
  readonly remove: () => void;
}) {
  return (
    <AlertDialog
      open
      onOpenChange={(next) => {
        if (!next) cancel();
      }}
    >
      <AlertDialogBackdrop className="profile-dialog-backdrop" />
      <AlertDialogContent
        className="profile-dialog"
        data-testid="remote-host-remove-dialog"
      >
        <AlertDialogTitle>Remove {name}?</AlertDialogTitle>
        <AlertDialogDescription>
          This deletes the saved sign-in for {name} and every draft that was not
          sent to it from this computer. They cannot be restored. The Tasks on{" "}
          {name} stay as they are.
        </AlertDialogDescription>
        <footer className="profile-dialog-footer">
          <AlertDialogClose>Cancel</AlertDialogClose>
          <Button
            type="button"
            data-destructive=""
            data-testid="remote-host-remove-confirm"
            onClick={remove}
          >
            Remove {name}
          </Button>
        </footer>
      </AlertDialogContent>
    </AlertDialog>
  );
}
