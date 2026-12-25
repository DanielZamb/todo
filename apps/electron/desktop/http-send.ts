import { Buffer } from "node:buffer";
import { Agent, type IncomingMessage, request } from "node:http";
import { Agent as SecureAgent, request as secureRequest } from "node:https";
import { isWriteMethod } from "@todo/client-core";

const redirects = new Set([301, 302, 303, 307, 308]);
const noBody = new Set([204, 205, 304]);
const readAgent = new Agent({ keepAlive: true });
const secureReadAgent = new SecureAgent({ keepAlive: true });

const waiting = new Set<Request>();

/**
 * Keeps a Request until its answer begins. In Node its signal follows the one it was made with only while the Request
 * itself lives, so a collected Request would leave its socket open after a time-out.
 */
export async function holdRequest<T>(
  request: Request,
  work: () => Promise<T>,
): Promise<T> {
  waiting.add(request);
  try {
    return await work();
  } finally {
    waiting.delete(request);
  }
}

type Options = RequestInit & {
  readonly method: string;
  readonly headers: Headers;
  readonly body: ArrayBuffer | null;
  readonly signal: AbortSignal;
};

export function sendDesktopHttp(url: URL, options: Options): Promise<Response> {
  const { method, headers, body, signal } = options;
  const secure = url.protocol === "https:";
  const keepAlive = secure ? secureReadAgent : readAgent;
  // Fetch can resubmit on HTTP 421. Node HTTP sends each exchange once.
  return new Promise((resolve, reject) => {
    const bytes = body === null ? null : Buffer.from(body);
    const outgoing = (secure ? secureRequest : request)(
      url,
      {
        method,
        headers: {
          ...Object.fromEntries(headers),
          ...(bytes && { "Content-Length": bytes.length }),
        },
        signal,
        agent: isWriteMethod(method) ? false : keepAlive,
      },
      (incoming) => {
        try {
          resolve(toResponse(incoming, method));
        } catch (error) {
          incoming.destroy();
          reject(error);
        }
      },
    );
    outgoing.on("error", reject);
    outgoing.on("upgrade", (_incoming, socket) => {
      socket.destroy();
      reject(new Error("Todo HTTP cannot upgrade the connection."));
    });
    outgoing.end(bytes ?? undefined);
  });
}

function toResponse(incoming: IncomingMessage, method: string) {
  const status = incoming.statusCode ?? 0;
  if (redirects.has(status))
    throw Object.assign(new Error("Todo HTTP cannot redirect."), {
      code: "UnexpectedRedirect",
    });
  const headers = new Headers();
  const { rawHeaders } = incoming;
  for (let index = 0; index < rawHeaders.length; index += 2) {
    const name = rawHeaders[index];
    const value = rawHeaders[index + 1];
    if (name !== undefined && value !== undefined) headers.append(name, value);
  }
  const body =
    method === "HEAD" || noBody.has(status) ? null : streamBody(incoming);
  if (body === null) incoming.resume();
  return new Response(body, {
    status,
    statusText: incoming.statusMessage ?? "",
    headers,
  });
}

function streamBody(incoming: IncomingMessage) {
  const chunks = incoming[Symbol.asyncIterator]();
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        const { done, value } = await chunks.next();
        if (done) controller.close();
        else controller.enqueue(value);
      },
      async cancel() {
        incoming.destroy();
        await chunks.return?.();
      },
    },
    { highWaterMark: 0 },
  );
}
