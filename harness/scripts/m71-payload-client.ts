import { readFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { deflateSync } from "node:zlib";
import { ownedClientUrl, requireClientPort } from "./candidate15-http.ts";

type PayloadTask =
  | {
      readonly mode: "body-limit";
      readonly path: string;
      readonly bearer?: string;
      readonly totalBytes: number;
      readonly framing: "fixed" | "chunked";
    }
  | {
      readonly mode: "upload-png";
      readonly path: string;
      readonly bearer: string;
      readonly fromVersion: number;
      readonly fileName: string;
      readonly mimeType: string;
      readonly pngBytes?: number;
      readonly rawDataBase64?: string;
      readonly label?: string;
    };

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of buf) {
    c ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const body = Buffer.concat([typeBuf, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function buildSizedPng(targetBytes: number): Buffer {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const compressed = deflateSync(Buffer.from([0, 255, 0, 0]));
  const ihdrChunk = pngChunk("IHDR", ihdr);
  const idatChunk = pngChunk("IDAT", compressed);
  const iendChunk = pngChunk("IEND", Buffer.alloc(0));
  const minimal = Buffer.concat([sig, ihdrChunk, idatChunk, iendChunk]);
  if (targetBytes <= minimal.length) {
    throw new Error(
      `PNG targetBytes ${targetBytes} < minimum ${minimal.length}`,
    );
  }
  const overhead = 12; // length(4) + "tEXt"(4) + crc(4)
  const padPayloadLen = targetBytes - minimal.length - overhead;
  if (padPayloadLen < 0) {
    throw new Error(`Cannot exact-pad PNG to ${targetBytes} bytes`);
  }
  const textPayload = Buffer.alloc(padPayloadLen, 0x61); // 'a'
  if (padPayloadLen >= 2) {
    textPayload[0] = 0x70; // 'p'
    textPayload[1] = 0; // null separator
  }
  const padChunk = pngChunk("tEXt", textPayload);
  const result = Buffer.concat([
    sig,
    ihdrChunk,
    padChunk,
    idatChunk,
    iendChunk,
  ]);
  if (result.length !== targetBytes) {
    throw new Error(
      `PNG size mismatch: expected ${targetBytes}, got ${result.length}`,
    );
  }
  return result;
}

async function sendBodyLimit(
  port: number,
  task: Extract<PayloadTask, { mode: "body-limit" }>,
) {
  const url = ownedClientUrl(port, task.path);
  return new Promise<{
    readonly status: number;
    readonly responseBytes: number;
    readonly headers: Record<string, string>;
    readonly bodyPrefix: string;
  }>((resolve, reject) => {
    let settled = false;
    let replied = false;
    const finish = (value: {
      readonly status: number;
      readonly responseBytes: number;
      readonly headers: Record<string, string>;
      readonly bodyPrefix: string;
    }) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    const headers: Record<string, string> = {
      "content-type": "application/json",
    };
    if (task.bearer !== undefined) {
      headers.authorization = `Bearer ${task.bearer}`;
    }
    if (task.framing === "fixed") {
      headers["content-length"] = String(task.totalBytes);
    } else {
      headers["transfer-encoding"] = "chunked";
    }

    const req = httpRequest(
      {
        host: url.hostname,
        port,
        method: "POST",
        path: `${url.pathname}${url.search}`,
        headers,
        agent: false,
        timeout: 30_000,
      },
      (res) => {
        replied = true;
        const chunks: Buffer[] = [];
        let responseBytes = 0;
        res.on("data", (chunk: Buffer) => {
          responseBytes += chunk.length;
          if (chunks.reduce((sum, b) => sum + b.length, 0) < 4096) {
            chunks.push(chunk);
          }
        });
        res.once("error", (err) => {
          if (!settled) {
            settled = true;
            reject(err);
          }
        });
        res.once("end", () => {
          const hdrs: Record<string, string> = {};
          for (const [k, v] of Object.entries(res.headers)) {
            if (typeof v === "string") hdrs[k.toLowerCase()] = v;
            else if (Array.isArray(v)) hdrs[k.toLowerCase()] = v.join(", ");
          }
          finish({
            status: res.statusCode ?? 0,
            responseBytes,
            headers: hdrs,
            bodyPrefix: Buffer.concat(chunks).toString("utf8").slice(0, 1024),
          });
          req.destroy();
        });
      },
    );

    req.on("error", (err: NodeJS.ErrnoException) => {
      if (settled || replied) return;
      if (err.code === "EPIPE" || err.code === "ECONNRESET") return;
      settled = true;
      reject(err);
    });
    req.once("close", () => {
      setImmediate(() => {
        if (!settled && !replied) {
          settled = true;
          reject(
            new Error(
              `Socket closed without HTTP response (${task.framing} ${task.totalBytes})`,
            ),
          );
        }
      });
    });
    req.once("timeout", () => {
      req.destroy(
        new Error(
          `Body limit request timed out (${task.framing} ${task.totalBytes})`,
        ),
      );
    });

    const prefix = Buffer.from('{"title":"boundary"}');
    if (task.framing === "fixed" && task.totalBytes > 29_360_128) {
      req.write(prefix);
      return;
    }

    const chunkSize = 65_536;
    const filler = Buffer.alloc(chunkSize, 0x20); // JSON whitespace
    let remaining = task.totalBytes;
    let sentPrefix = false;
    function writeExact() {
      if (settled || replied) return;
      while (!replied && !settled && remaining > 0) {
        let slice: Buffer;
        if (!sentPrefix && remaining >= prefix.length) {
          sentPrefix = true;
          slice = prefix;
        } else {
          const take = Math.min(chunkSize, remaining);
          slice = filler.subarray(0, take);
        }
        remaining -= slice.length;
        const canContinue = req.write(slice);
        if (!canContinue) {
          req.once("drain", writeExact);
          return;
        }
      }
      if (!replied && !settled) req.end();
    }
    writeExact();
  });
}

async function sendUploadPng(
  port: number,
  task: Extract<PayloadTask, { mode: "upload-png" }>,
) {
  const url = ownedClientUrl(port, task.path);
  const data =
    task.rawDataBase64 !== undefined
      ? task.rawDataBase64
      : buildSizedPng(task.pngBytes ?? 256).toString("base64");
  const payload = JSON.stringify({
    from_version: task.fromVersion,
    name: task.fileName,
    mime_type: task.mimeType,
    data,
    ...(task.label !== undefined ? { label: task.label } : {}),
  });

  const response = await fetch(url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${task.bearer}`,
      "content-type": "application/json",
    },
    body: payload,
    redirect: "manual",
    proxy: false,
  });
  const text = await response.text();
  let body: unknown = text;
  if (text.length > 0) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  return {
    status: response.status,
    contentType: response.headers.get("content-type"),
    body,
  };
}

if (import.meta.main) {
  const port = requireClientPort(Number(process.argv[2]));
  const task = JSON.parse(readFileSync(0, "utf8")) as PayloadTask;
  const output =
    task.mode === "body-limit"
      ? await sendBodyLimit(port, task)
      : await sendUploadPng(port, task);
  process.stdout.write(JSON.stringify(output));
}
