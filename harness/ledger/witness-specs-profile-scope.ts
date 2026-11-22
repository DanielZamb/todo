// Generated from the P1 886e3d5a probe by the worker's gen-scenario.ts; do not edit by hand.
import type { ScenarioStep } from "../src/scenario.ts";
import type { WitnessSpec } from "./witness-specs.ts";

const missing = { kind: "missing" } as const;
const inStep = (id: string) => (step: ScenarioStep) => step.id === id;

/**
 * The rejected-authorization rows of Scenario cli-profile-scope where the rewrite differs from candidate 15, one
 * location each, with both literals. Rows A to C are TEMPORARY, retired by P1 dc37e014-89b8-4b42-9a36-c8bc9af6016c (rw-p1-refused-audit-profile).
 */
export const profileScopeSpecs: readonly (readonly [string, WitnessSpec])[] = [
  [
    "cli.audit.refused-read-label",
    {
      appliesTo: (step) =>
        [
          "ps-a-rows",
          "ps-b-rows",
          "ps-d01-rows",
          "ps-d02-rows",
          "ps-d03-rows",
          "ps-d04-rows",
          "ps-d05-rows",
          "ps-d06-rows",
          "ps-h1-rows",
          "ps-h2-rows",
          "ps-e-absent-rows",
          "ps-e-absent-owner-rows",
        ].includes(step.id) && step.surface === "http",
      locations: [
        {
          path: "/rows/0/action",
          appliesTo: inStep("ps-a-rows"),
          candidate: { kind: "value", value: "read" },
          rewrite: { kind: "value", value: "authenticate" },
        },
        {
          path: "/rows/0/action",
          appliesTo: inStep("ps-b-rows"),
          candidate: { kind: "value", value: "read" },
          rewrite: { kind: "value", value: "authenticate" },
        },
        {
          path: "/rows/0/action",
          appliesTo: inStep("ps-d01-rows"),
          candidate: { kind: "value", value: "read" },
          rewrite: { kind: "value", value: "authenticate" },
        },
        {
          path: "/rows/0/action",
          appliesTo: inStep("ps-d02-rows"),
          candidate: { kind: "value", value: "read" },
          rewrite: { kind: "value", value: "authenticate" },
        },
        {
          path: "/rows/0/action",
          appliesTo: inStep("ps-d03-rows"),
          candidate: { kind: "value", value: "read" },
          rewrite: { kind: "value", value: "authenticate" },
        },
        {
          path: "/rows/0/action",
          appliesTo: inStep("ps-d04-rows"),
          candidate: { kind: "value", value: "read" },
          rewrite: { kind: "value", value: "authenticate" },
        },
        {
          path: "/rows/0/action",
          appliesTo: inStep("ps-d05-rows"),
          candidate: { kind: "value", value: "read" },
          rewrite: { kind: "value", value: "authenticate" },
        },
        {
          path: "/rows/0/action",
          appliesTo: inStep("ps-d06-rows"),
          candidate: { kind: "value", value: "read" },
          rewrite: { kind: "value", value: "authenticate" },
        },
        {
          path: "/rows/0/action",
          appliesTo: inStep("ps-h1-rows"),
          candidate: { kind: "value", value: "read" },
          rewrite: { kind: "value", value: "authenticate" },
        },
        {
          path: "/rows/0/action",
          appliesTo: inStep("ps-h2-rows"),
          candidate: { kind: "value", value: "read" },
          rewrite: { kind: "value", value: "authenticate" },
        },
        {
          path: "/rows/0/action",
          appliesTo: inStep("ps-e-absent-rows"),
          candidate: { kind: "value", value: "read" },
          rewrite: { kind: "value", value: "authenticate" },
        },
        {
          path: "/rows/0/action",
          appliesTo: inStep("ps-e-absent-owner-rows"),
          candidate: { kind: "value", value: "read" },
          rewrite: { kind: "value", value: "authenticate" },
        },
      ],
    },
  ],
  [
    "cli.audit.preparatory-read",
    {
      appliesTo: (step) =>
        [
          "ps-c-rows",
          "ps-c-span",
          "ps-d09-rows",
          "ps-d10-rows",
          "ps-d19-rows",
          "ps-d20-rows",
          "ps-d21-rows",
          "ps-d22-rows",
          "ps-d-span",
        ].includes(step.id) && step.surface === "http",
      locations: [
        {
          path: "/rows/0/action",
          appliesTo: inStep("ps-c-rows"),
          candidate: { kind: "value", value: "mutate" },
          rewrite: { kind: "value", value: "authenticate" },
        },
        {
          path: "/rows/1",
          appliesTo: inStep("ps-c-rows"),
          candidate: missing,
          rewrite: {
            kind: "value",
            value: {
              profile: "m63-b",
              action: "mutate",
              detail: "profile_scope",
              outcome: "rejected",
              reason: "auth",
              actor: "credential-3",
            },
          },
        },
        {
          path: "/operations",
          appliesTo: inStep("ps-c-span"),
          candidate: { kind: "value", value: 1 },
          rewrite: { kind: "value", value: 2 },
        },
        {
          path: "/rows/0/action",
          appliesTo: inStep("ps-d09-rows"),
          candidate: { kind: "value", value: "mutate" },
          rewrite: { kind: "value", value: "authenticate" },
        },
        {
          path: "/rows/0/action",
          appliesTo: inStep("ps-d10-rows"),
          candidate: { kind: "value", value: "mutate" },
          rewrite: { kind: "value", value: "authenticate" },
        },
        {
          path: "/rows/1",
          appliesTo: inStep("ps-d10-rows"),
          candidate: missing,
          rewrite: {
            kind: "value",
            value: {
              profile: "ps-d10",
              action: "mutate",
              detail: "profile_scope",
              outcome: "rejected",
              reason: "auth",
              actor: "credential-2",
            },
          },
        },
        {
          path: "/rows/0/action",
          appliesTo: inStep("ps-d19-rows"),
          candidate: { kind: "value", value: "mutate" },
          rewrite: { kind: "value", value: "authenticate" },
        },
        {
          path: "/rows/0/action",
          appliesTo: inStep("ps-d20-rows"),
          candidate: { kind: "value", value: "mutate" },
          rewrite: { kind: "value", value: "authenticate" },
        },
        {
          path: "/rows/0/action",
          appliesTo: inStep("ps-d21-rows"),
          candidate: { kind: "value", value: "mutate" },
          rewrite: { kind: "value", value: "read" },
        },
        {
          path: "/rows/0/action",
          appliesTo: inStep("ps-d22-rows"),
          candidate: { kind: "value", value: "mutate" },
          rewrite: { kind: "value", value: "authenticate" },
        },
        {
          path: "/operations",
          appliesTo: inStep("ps-d-span"),
          candidate: { kind: "value", value: 22 },
          rewrite: { kind: "value", value: 23 },
        },
      ],
    },
  ],
  [
    "cli.audit.destination-label",
    {
      appliesTo: (step) =>
        [
          "ps-e-destination-rows",
          "ps-e-span",
          "ps-g-absent-rows",
          "ps-g-hidden-rows",
        ].includes(step.id) && step.surface === "http",
      locations: [
        {
          path: "/rows/0/action",
          appliesTo: inStep("ps-e-destination-rows"),
          candidate: { kind: "value", value: "authenticate" },
          rewrite: { kind: "value", value: "mutate" },
        },
        {
          path: "/rows/1",
          appliesTo: inStep("ps-e-destination-rows"),
          candidate: {
            kind: "value",
            value: {
              profile: "m63-b",
              action: "authenticate",
              detail: "profile_scope",
              outcome: "rejected",
              reason: "auth",
              actor: "credential-3",
            },
          },
          rewrite: missing,
        },
        {
          path: "/operations",
          appliesTo: inStep("ps-e-span"),
          candidate: { kind: "value", value: 4 },
          rewrite: { kind: "value", value: 3 },
        },
        {
          path: "/rows/0/action",
          appliesTo: inStep("ps-g-absent-rows"),
          candidate: { kind: "value", value: "authenticate" },
          rewrite: { kind: "value", value: "mutate" },
        },
        {
          path: "/rows/0/action",
          appliesTo: inStep("ps-g-hidden-rows"),
          candidate: { kind: "value", value: "authenticate" },
          rewrite: { kind: "value", value: "mutate" },
        },
      ],
    },
  ],
  [
    "cli.audit.unscoped-absent-destination",
    {
      appliesTo: (step) =>
        ["ps-g-unscoped-rows", "ps-g-span"].includes(step.id) &&
        step.surface === "http",
      locations: [
        {
          path: "/rows/0/action",
          appliesTo: inStep("ps-g-unscoped-rows"),
          candidate: { kind: "value", value: "authenticate" },
          rewrite: { kind: "value", value: "mutate" },
        },
        {
          path: "/operations",
          appliesTo: inStep("ps-g-span"),
          candidate: { kind: "value", value: 3 },
          rewrite: { kind: "value", value: 4 },
        },
      ],
    },
  ],
  [
    "cli.audit.row-profile-by-name",
    {
      appliesTo: (step) =>
        ["ps-f-old-id-rows", "ps-f-new-id-rows"].includes(step.id) &&
        step.surface === "http",
      locations: [
        {
          path: "/rows/0",
          appliesTo: inStep("ps-f-old-id-rows"),
          candidate: missing,
          rewrite: {
            kind: "value",
            value: {
              profile: "ps-gone",
              action: "authenticate",
              detail: "profile_scope",
              outcome: "rejected",
              reason: "auth",
              actor: "credential-2",
            },
          },
        },
        {
          path: "/rows/0/action",
          appliesTo: inStep("ps-f-new-id-rows"),
          candidate: { kind: "value", value: "read" },
          rewrite: { kind: "value", value: "authenticate" },
        },
        {
          path: "/rows/0/actor",
          appliesTo: inStep("ps-f-new-id-rows"),
          candidate: { kind: "value", value: "credential-2" },
          rewrite: { kind: "value", value: "credential-3" },
        },
        {
          path: "/rows/0/profile",
          appliesTo: inStep("ps-f-new-id-rows"),
          candidate: {
            kind: "value",
            value: "67772289-2bdb-464a-921b-4ac1cfc1c27d",
          },
          rewrite: {
            kind: "value",
            value: "f31eba9d-c23c-4773-af03-77289a95cbb4",
          },
        },
        {
          path: "/rows/1",
          appliesTo: inStep("ps-f-new-id-rows"),
          candidate: {
            kind: "value",
            value: {
              profile: "67772289-2bdb-464a-921b-4ac1cfc1c27d",
              action: "read",
              detail: "profile_scope",
              outcome: "rejected",
              reason: "auth",
              actor: "credential-3",
            },
          },
          rewrite: missing,
        },
      ],
    },
  ],
];
