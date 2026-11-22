import type { TaskCall } from "./commands.ts";

// Runs a Task write against a recording API, so a test can read the request it would send
// (the endpoint name and its params and payload) without a session or a network.
export function route(call: TaskCall) {
  const sent: [string, unknown][] = [];
  const api = new Proxy(
    {},
    {
      get: (_, group) =>
        group === "tasks"
          ? new Proxy(
              {},
              {
                get: (_, name) => (input: unknown) => {
                  sent.push([String(name), input]);
                  return "sent";
                },
              },
            )
          : undefined,
    },
  );
  call(api as never, "profile-1" as never);
  return sent;
}
