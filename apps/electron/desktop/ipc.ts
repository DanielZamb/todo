import type { WebContents } from "electron";
import { channels } from "./bridge.ts";
import { type assetPolicy, installBrowserPolicy } from "./browser-policy.ts";
import type { Credentials } from "./credentials.ts";
import type { desktopTransport } from "./endpoint.ts";

export function isTrustedAppFrame(
  expected: { mainFrame: { url: string } },
  {
    sender,
    senderFrame,
  }: { sender: unknown; senderFrame: { url: string } | null },
  entryPage: (url: string) => boolean,
) {
  return (
    sender === expected &&
    senderFrame !== null &&
    senderFrame === expected.mainFrame &&
    entryPage(senderFrame.url)
  );
}

function textInput(value: unknown, limit: number, allowEmpty: boolean) {
  if (
    typeof value !== "string" ||
    (!allowEmpty && value.length === 0) ||
    Buffer.byteLength(value) > limit
  )
    throw new Error("Todo bridge received invalid text.");
  return value;
}

export function installBridge({
  contents,
  policy,
  transport,
  credentials,
  copyText,
  setCompact,
  observe,
}: {
  contents: WebContents;
  policy: ReturnType<typeof assetPolicy>;
  transport: ReturnType<typeof desktopTransport>;
  credentials: Credentials;
  copyText(value: string): void;
  setCompact(compact: boolean): void;
  observe: Parameters<typeof installBrowserPolicy>[2];
}) {
  const pipe = transport.http;
  let frame = new AbortController();
  function closeFrame() {
    frame.abort();
    pipe.close();
  }

  contents.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
    if (!isMainFrame || isSameDocument) return;
    closeFrame();
    frame = new AbortController();
  });
  contents.once("destroyed", closeFrame);
  contents.on("render-process-gone", closeFrame);

  function handle(channel: string, operation: (value: unknown) => unknown) {
    contents.ipc.handle(channel, async (event, value: unknown) => {
      if (
        !isTrustedAppFrame(contents, event, policy.entryPage) ||
        frame.signal.aborted
      )
        throw new Error("Todo bridge refused an untrusted frame.");
      try {
        return await operation(value);
      } catch {
        throw new Error("Todo bridge operation failed.");
      }
    });
  }

  handle(channels.endpoint, () => transport.discover(frame.signal));
  handle(channels.readCredential, () => credentials.read());
  handle(channels.storeCredential, (value) =>
    credentials.store(textInput(value, 16 * 1024, false)),
  );
  handle(channels.clearCredential, () => credentials.clear());
  handle(channels.copyText, (value) =>
    copyText(textInput(value, 1024 * 1024, true)),
  );
  handle(channels.setCompact, (value) => {
    if (typeof value !== "boolean")
      throw new Error("Todo bridge received an invalid window mode.");
    setCompact(value);
  });
  handle(channels.httpOpen, pipe.open);
  handle(channels.httpRead, pipe.read);
  handle(channels.httpCancel, pipe.cancel);
  installBrowserPolicy(contents, policy, observe);
}
