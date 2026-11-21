import { expect, it } from "@effect/vitest";
import {
  cliDriver,
  httpDriver,
  type OracleBuild,
  runOracle,
} from "../src/index.ts";

const title = "Fixed Task title";
const taskRoute = "/profiles/fixture/tasks";
const body = { title, version: 2 };
const taskResponse = {
  description: "Task",
  content: {
    "application/json": {
      schema: {
        type: "object",
        required: ["id", "title", "version"],
        properties: {
          id: { type: "string" },
          title: { type: "string" },
          version: { type: "integer" },
        },
      },
    },
  },
};
const openapi = {
  openapi: "3.1.0",
  info: { title: "Task fixture", version: "1" },
  paths: {
    [taskRoute]: { post: { responses: { 200: taskResponse } } },
    [`${taskRoute}/{task}`]: { get: { responses: { 200: taskResponse } } },
  },
};
const identity = {
  kind: "fixture",
  source: "controlled public Driver responses",
} as const;
function session(id: string, visited: string[]) {
  return {
    async request(path: string, options?: { method?: string }) {
      if (path === "/openapi.json") return Response.json(openapi);
      visited.push(`${options?.method} ${path}`);
      if (
        (path === taskRoute && options?.method === "POST") ||
        (path === `${taskRoute}/${id}` && options?.method === "GET")
      )
        return Response.json({ id, ...body });
      throw new Error("Fixture received a foreign Task id");
    },
    async cliBytes(argv: readonly string[]) {
      visited.push(argv.join(" "));
      if (
        argv[0] !== "show" ||
        argv[1] !== id ||
        argv[2] !== "--format" ||
        argv[3] !== "table"
      )
        throw new Error("Fixture received a foreign CLI Task id");
      return {
        exitCode: 0,
        signal: null,
        stdoutBytes: Buffer.from(`ID  Title\n${id}  ${title}\n`),
        stderrBytes: Buffer.alloc(0),
      };
    },
  };
}
function build(id: string, visited: string[]) {
  return {
    identity,
    withSession: async (use) => use(session(id, visited)),
    drivers: { http: httpDriver, cli: cliDriver() },
  } satisfies OracleBuild<ReturnType<typeof session>>;
}

it("captures only the created Task id into the later GET and CLI bytes", async () => {
  const candidate: string[] = [];
  const rewrite: string[] = [];
  const literal = [
    { path: "/body/title", value: title },
    { path: "/body/version", value: 2 },
  ];
  const result = await runOracle(
    {
      id: "task-id-fixture",
      normalize: [],
      steps: [
        {
          id: "create",
          surface: "http",
          capture: ["/body/id"],
          input: {
            kind: "request",
            method: "POST",
            path: taskRoute,
            json: { title },
          },
          expect: literal,
        },
        {
          id: "get",
          surface: "http",
          input: {
            kind: "request",
            method: "GET",
            segments: ["profiles", "fixture", "tasks", null],
          },
          bindings: [
            { inputPath: "/segments/3", step: "create", path: "/body/id" },
          ],
          expect: [
            ...literal,
            {
              path: "/body/id",
              value: null,
              bindings: [{ valuePath: "", step: "create", path: "/body/id" }],
            },
          ],
        },
        {
          id: "table",
          surface: "cli",
          input: { argv: ["show", null, "--format", "table"], output: "bytes" },
          bindings: [
            { inputPath: "/argv/1", step: "create", path: "/body/id" },
          ],
          expect: [
            { path: "/output/stdout/encoding", value: "utf8" },
            {
              path: "/output/stdout/data",
              bytes: [
                "ID  Title\n",
                { step: "create", path: "/body/id" },
                "  Fixed Task title\n",
              ],
            },
          ],
        },
      ],
    },
    {
      candidate: build("c15-task", candidate),
      rewrite: build("rewrite-task", rewrite),
    },
  );
  expect(result.kind).toBe("matched");
  expect(candidate).toEqual([
    "POST /profiles/fixture/tasks",
    "GET /profiles/fixture/tasks/c15-task",
    "show c15-task --format table",
  ]);
  expect(rewrite).toEqual([
    "POST /profiles/fixture/tasks",
    "GET /profiles/fixture/tasks/rewrite-task",
    "show rewrite-task --format table",
  ]);
  expect(
    result.differences.map(({ step, path, kind }) => [step, path, kind]),
  ).toEqual([
    ["create", "/body/id", "capture"],
    ["get", "/body/id", "binding"],
    ["table", "/output/stdout/data", "bytes"],
  ]);
});
