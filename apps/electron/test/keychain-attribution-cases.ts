import assert from "node:assert/strict";
import { classifyKeychainMatch, watchMatches } from "./keychain-attribution.ts";

const notification =
  "2026-11-21 14:50:15.375 I  Keychain Circle Notification[8492:5a5f] [com.apple.launchservices:cas] information in shared memory was still valid";
const assertion =
  "2026-11-21 14:51:44.390 I  runningboardd[182:465569] [com.apple.runningboard:assertion] osservice<com.apple.security.keychain-circle-notification(501)> has 1 targeting assertions.";
const processes = new Map([
  [1, { pid: 1, ppid: 0, pgid: 1, command: "/sbin/launchd" }],
  [
    182,
    { pid: 182, ppid: 1, pgid: 182, command: "/usr/libexec/runningboardd" },
  ],
  [
    8492,
    {
      pid: 8492,
      ppid: 1,
      pgid: 8492,
      command: "/System/Keychain Circle Notification",
    },
  ],
  [7000, { pid: 7000, ppid: 1, pgid: 7000, command: "node" }],
  [
    7001,
    {
      pid: 7001,
      ppid: 7000,
      pgid: 7000,
      command: "/usr/libexec/runningboardd",
    },
  ],
  [
    7002,
    {
      pid: 7002,
      ppid: 7001,
      pgid: 7002,
      command: "/System/Keychain Circle Notification",
    },
  ],
  [
    950,
    { pid: 950, ppid: 951, pgid: 950, command: "/usr/libexec/runningboardd" },
  ],
]);
const owned = new Set([7000]);

export function attributionWitness() {
  assert.deepEqual(classifyKeychainMatch(notification, owned, processes), {
    line: notification,
    pid: 8492,
    ppid: 1,
    pgid: 8492,
    command: "/System/Keychain Circle Notification",
  });
  assert.deepEqual(classifyKeychainMatch(assertion, owned, processes), {
    line: assertion,
    pid: 182,
    ppid: 1,
    pgid: 182,
    command: "/usr/libexec/runningboardd",
  });
  for (const line of [
    "2026-11-21 14:51:44.390 I  node[7000:5a5f] [com.apple.securityd:keychain] keychain notification",
    assertion.replace("[182:", "[7001:"),
    notification.replace("[8492:", "[7002:"),
    notification.replace("com.apple.launchservices:", "com.apple.security:"),
    notification.replace(":cas]", ":other]"),
    notification.replace("Keychain Circle Notification[", "SecurityAgent["),
    assertion.replace("runningboardd[", "securityd["),
    assertion.replace(
      "keychain-circle-notification",
      "other-keychain-notification",
    ),
    assertion.replace("[182:", "[950:"),
    assertion.replace("[182:", "[999:"),
    "2026-11-21 ambiguous keychain notification",
  ]) {
    assert.equal(
      classifyKeychainMatch(line, owned, processes),
      undefined,
      line,
    );
  }
  for (const original of [notification, assertion]) {
    assert.deepEqual(
      watchMatches({
        stdout: original,
        owned,
        tables: new Map([[original, processes]]),
      }),
      {
        matches: [original],
        excluded: [classifyKeychainMatch(original, owned, processes)],
        notification: false,
      },
    );
  }
  const mixed = assertion.replace("[182:", "[7001:");
  assert.deepEqual(
    watchMatches({
      stdout: [notification, mixed].join("\n"),
      owned,
      tables: new Map([
        [notification, processes],
        [mixed, processes],
      ]),
    }),
    {
      matches: [notification, mixed],
      excluded: [
        {
          line: notification,
          pid: 8492,
          ppid: 1,
          pgid: 8492,
          command: "/System/Keychain Circle Notification",
        },
      ],
      notification: true,
    },
  );
}
