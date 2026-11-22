// Generated from the P1 886e3d5a probe by the worker's gen-scenario.ts; do not edit by hand.
import type { ScenarioStep } from "../src/scenario.ts";
import type { WitnessSpec } from "./witness-specs.ts";

const missing = { kind: "missing" } as const;
const inStep = (id: string) => (step: ScenarioStep) => step.id === id;

/**
 * The rejected-authorization rows of Scenario cli-profile-scope where the rewrite differs from candidate 15, one
 * location each, with both literals.
 */
export const profileScopeSpecs: readonly (readonly [string, WitnessSpec])[] = [
  [
    "cli.audit.refused-read-label",
    {
      appliesTo: (step) =>
        [
          "ps-a-rows",
          "ps-a-span",
          "ps-b-rows",
          "ps-b-span",
          "ps-d01-rows",
          "ps-d02-rows",
          "ps-d03-rows",
          "ps-d04-rows",
          "ps-d05-rows",
        ].includes(step.id) && step.surface === "http",
      locations: [
        {
          path: "/rows/2",
          appliesTo: inStep("ps-a-rows"),
          candidate: missing,
          rewrite: {
            kind: "value",
            value: {
              action: "authenticate",
              detail: "profile_scope",
              outcome: "rejected",
              reason: "auth",
              actor: "credential-1",
            },
          },
        },
        {
          path: "/operations",
          appliesTo: inStep("ps-a-span"),
          candidate: { kind: "value", value: 2 },
          rewrite: { kind: "value", value: 3 },
        },
        {
          path: "/rows/0/action",
          appliesTo: inStep("ps-b-rows"),
          candidate: { kind: "value", value: "read" },
          rewrite: { kind: "value", value: "authenticate" },
        },
        {
          path: "/rows/1",
          appliesTo: inStep("ps-b-rows"),
          candidate: missing,
          rewrite: {
            kind: "value",
            value: {
              action: "read",
              detail: "profile_scope",
              outcome: "rejected",
              reason: "auth",
              actor: "credential-2",
            },
          },
        },
        {
          path: "/operations",
          appliesTo: inStep("ps-b-span"),
          candidate: { kind: "value", value: 1 },
          rewrite: { kind: "value", value: 2 },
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
          rewrite: { kind: "value", value: "read" },
        },
        {
          path: "/rows/1",
          appliesTo: inStep("ps-c-rows"),
          candidate: missing,
          rewrite: {
            kind: "value",
            value: {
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
          rewrite: { kind: "value", value: "read" },
        },
        {
          path: "/rows/1",
          appliesTo: inStep("ps-d10-rows"),
          candidate: missing,
          rewrite: {
            kind: "value",
            value: {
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
          rewrite: { kind: "value", value: "read" },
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
          rewrite: { kind: "value", value: "read" },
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
        ["ps-e-destination-rows", "ps-e-revert-rows"].includes(step.id) &&
        step.surface === "http",
      locations: [
        {
          path: "/rows/1",
          appliesTo: inStep("ps-e-destination-rows"),
          candidate: {
            kind: "value",
            value: {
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
          path: "/rows/0/action",
          appliesTo: inStep("ps-e-revert-rows"),
          candidate: { kind: "value", value: "mutate" },
          rewrite: { kind: "value", value: "authenticate" },
        },
        {
          path: "/rows/1",
          appliesTo: inStep("ps-e-revert-rows"),
          candidate: missing,
          rewrite: {
            kind: "value",
            value: {
              action: "mutate",
              detail: "write_scope",
              outcome: "rejected",
              reason: "auth",
              actor: "credential-3",
            },
          },
        },
      ],
    },
  ],
  [
    "cli.audit.unscoped-absent-destination",
    {
      appliesTo: (step) =>
        ["ps-g-span"].includes(step.id) && step.surface === "http",
      locations: [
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
              action: "read",
              detail: "profile_scope",
              outcome: "rejected",
              reason: "auth",
              actor: "credential-2",
            },
          },
        },
        {
          path: "/rows/0/actor",
          appliesTo: inStep("ps-f-new-id-rows"),
          candidate: { kind: "value", value: "credential-2" },
          rewrite: { kind: "value", value: "credential-3" },
        },
        {
          path: "/rows/1",
          appliesTo: inStep("ps-f-new-id-rows"),
          candidate: {
            kind: "value",
            value: {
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
