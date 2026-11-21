export {};

const [documentPath, mode] = process.argv.slice(2);
if (!documentPath || !mode)
  throw new Error("Expected a document and fixture mode");
const document = await Bun.file(documentPath).bytes();
const rewrite = mode.startsWith("rewrite");
const health = {
  service: "todo-server",
  contract: rewrite
    ? "ee39e4271b35f719d6da5b17c431fdc4704a4c65b9a156d80fec9578f92bcd0e"
    : "fixture-contract",
  build: "fixture-build",
};
const headers = rewrite ? { "x-todo-contract-major": "1" } : {};

Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request) {
    const pathname = new URL(request.url).pathname;
    if (pathname === "/openapi.json") {
      return new Response(document, {
        headers: { ...headers, "content-type": "application/json" },
      });
    }
    if (pathname === "/health") {
      if (mode === "c15-oversize") {
        return new Response(new Uint8Array(16 * 1024 * 1024 + 1), {
          headers: { "content-type": "application/json" },
        });
      }
      const body =
        mode === "rewrite-old-health"
          ? health
          : {
              ...health,
              contract_major: mode === "rewrite-bytes-mutant" ? "1" : 1,
            };
      return Response.json(body, { headers });
    }
    if (pathname === "/profiles/fixture/tasks/example") {
      return Response.json(
        {
          _tag: "Unauthorized",
          message: "invalid_credential",
          exit_code: 400,
          exit_meaning: "not found or auth missing",
        },
        { status: 401 },
      );
    }
    if (pathname === "/profiles/fixture/events") {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            new TextEncoder().encode("event: ready\ndata: null\n\n"),
          );
        },
      });
      return new Response(stream, {
        headers: { "content-type": "text/event-stream" },
      });
    }
    return new Response(null, { status: 404, headers });
  },
});
