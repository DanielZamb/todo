import { createAgent } from "@ui-sdk/react/agent";
import { Button } from "@ui-sdk/react/button";
import { createRoot } from "react-dom/client";
import {
  editDraft,
  target,
} from "../../../../../packages/client-core/test/intent-fixture.ts";
import { DesktopApp } from "../../../src/App.tsx";
import "../../../src/index.css";
import { createDesktopSession } from "../../../src/session/session.ts";

const root = document.getElementById("root");
if (!root) throw new Error("Missing fixture root.");
const session = createDesktopSession(window.todo);
const agent = createAgent();
Object.assign(window, { authFixtureAgent: agent });
createRoot(root).render(
  <>
    <DesktopApp bridge={window.todo} session={session} />
    <Button
      onClick={() => {
        const intent = session.submitIntent(editDraft, { task: target });
        void intent?.result.then((result) => {
          Object.assign(window, {
            controlledIntent: {
              kind: result.kind,
              ...(result.kind === "unknown" && {
                code: result.code,
                recovery: result.recovery,
              }),
            },
          });
        });
      }}
    >
      Dispatch fixture write
    </Button>
    <Button
      onClick={() => {
        void session.signOut({ input: "pointer", compact: false });
      }}
    >
      Sign out from fixture
    </Button>
  </>,
);
