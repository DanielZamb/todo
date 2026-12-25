import { type HttpHost, isWriteRequest } from "@todo/client-core";

/**
 * Tells a person that a remote host is slow to answer, and lets them stop with a text instead of a bare end. A quick
 * command says nothing.
 */
export function remoteWaiting(
  name: string,
  {
    afterMs = 2_000,
    say = (text: string) => void process.stderr.write(text),
    stop = () => process.exit(130),
  }: {
    readonly afterMs?: number;
    readonly say?: (text: string) => void;
    readonly stop?: () => void;
  } = {},
) {
  let waits = 0;
  let writes = 0;
  let said = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const interrupted = () => {
    say(
      writes > 0
        ? `\nStopped. ${name} may have saved the change. Look for it with --remote ${name} before you repeat the command.\n`
        : `\nStopped waiting for ${name}.\n`,
    );
    stop();
  };

  function begin(write: boolean) {
    waits += 1;
    if (write) writes += 1;
    if (waits === 1) {
      process.on("SIGINT", interrupted);
      if (!said)
        timer = setTimeout(() => {
          said = true;
          say(`Waiting for ${name}…\n`);
        }, afterMs);
    }
    let over = false;
    return () => {
      if (over) return;
      over = true;
      waits -= 1;
      if (write) writes -= 1;
      if (waits > 0) return;
      process.off("SIGINT", interrupted);
      clearTimeout(timer);
    };
  }

  /** A Patch stream answers at once. Its reader waits for the first event. */
  function untilFirstEvent(response: Response) {
    const reader = response.body?.getReader();
    if (!reader) return response;
    let over: (() => void) | undefined;
    const body = new ReadableStream<Uint8Array>(
      {
        async pull(controller) {
          over ??= begin(false);
          try {
            const { done, value } = await reader.read();
            if (done) controller.close();
            else controller.enqueue(value);
          } finally {
            over();
          }
        },
        cancel(reason) {
          over?.();
          return reader.cancel(reason);
        },
      },
      { highWaterMark: 0 },
    );
    const { status, statusText, headers } = response;
    return new Response(body, { status, statusText, headers });
  }

  return {
    async during<A>(work: Promise<A>, write = false) {
      const over = begin(write);
      try {
        return await work;
      } finally {
        over();
      }
    },
    http(send: HttpHost): HttpHost {
      return async (request) => {
        const { pathname } = new URL(request.url);
        const response = await this.during(
          send(request),
          isWriteRequest(request.method, pathname),
        );
        return response.headers
          .get("content-type")
          ?.startsWith("text/event-stream")
          ? untilFirstEvent(response)
          : response;
      };
    },
  };
}
