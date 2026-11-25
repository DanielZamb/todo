import {
  Effect,
  Inspectable,
  Option,
  Pipeable,
  type Schema,
  Stream,
} from "effect";
import {
  Cookies,
  type HttpClientRequest,
  HttpClientResponse,
  Headers as HttpHeaders,
  HttpIncomingMessage,
} from "effect/http";
import {
  DecodeError,
  EmptyBodyError,
  HttpClientError,
  StatusCodeError,
} from "effect/http/HttpClientError";
import { toUrl } from "effect/http/HttpClientRequest";

const utf8Decoder = new TextDecoder();
const emptyArrayBuffer = new ArrayBuffer(0);

/**
 * Synchronous in-memory `HttpClientResponse` backed by an already-read byte buffer
 * so JSON/text decoding completes without yielding to `Response.arrayBuffer()`.
 */
export class BufferedHttpClientResponse
  extends Inspectable.Class
  implements HttpClientResponse.HttpClientResponse
{
  readonly [HttpIncomingMessage.TypeId] = HttpIncomingMessage.TypeId;
  readonly [HttpClientResponse.TypeId] = HttpClientResponse.TypeId;
  readonly request: HttpClientRequest.HttpClientRequest;
  readonly status: number;
  private readonly statusText: string;
  private readonly rawHeaders: Headers;
  private readonly bytes: Uint8Array<ArrayBuffer> | null;
  private cachedHeaders: HttpHeaders.Headers | undefined;
  private cachedCookies: Cookies.Cookies | undefined;
  private cachedText: Effect.Effect<string, HttpClientError> | undefined;
  private cachedArrayBuffer:
    | Effect.Effect<ArrayBuffer, HttpClientError>
    | undefined;
  private cachedJson: Effect.Effect<Schema.Json, HttpClientError> | undefined;

  constructor(
    request: HttpClientRequest.HttpClientRequest,
    response: Response,
    bytes: Uint8Array<ArrayBuffer> | null,
  ) {
    super();
    this.request = request;
    this.status = response.status;
    this.statusText = response.statusText;
    this.rawHeaders = response.headers;
    this.bytes = bytes;
  }

  toJSON() {
    return HttpIncomingMessage.inspect(this, {
      _id: "HttpClientResponse",
      request: this.request.toJSON(),
      status: this.status,
    });
  }

  get url(): string {
    const url = toUrl(this.request);
    if (Option.isNone(url)) return "";
    url.value.hash = "";
    return url.value.href;
  }

  get headers(): HttpHeaders.Headers {
    if (this.cachedHeaders === undefined) {
      this.cachedHeaders = HttpHeaders.fromInput(this.rawHeaders);
    }
    return this.cachedHeaders;
  }

  get cookies(): Cookies.Cookies {
    if (this.cachedCookies === undefined) {
      this.cachedCookies = Cookies.fromSetCookie(
        this.rawHeaders.getSetCookie?.() ?? [],
      );
    }
    return this.cachedCookies;
  }

  get remoteAddress(): Option.Option<string> {
    return Option.none();
  }

  private toWebResponse(): Response {
    return new Response(this.bytes, {
      status: this.status,
      statusText: this.statusText,
      headers: this.rawHeaders,
    });
  }

  get stream(): Stream.Stream<Uint8Array, HttpClientError> {
    if (this.bytes === null) {
      return Stream.fail(
        new HttpClientError({
          reason: new EmptyBodyError({
            request: this.request,
            response: this,
            description: "can not create stream from empty body",
          }),
        }),
      );
    }
    return Stream.succeed(this.bytes as Uint8Array);
  }

  get arrayBuffer(): Effect.Effect<ArrayBuffer, HttpClientError> {
    if (this.cachedArrayBuffer) return this.cachedArrayBuffer;
    const bytes = this.bytes;
    const buffer =
      bytes === null
        ? emptyArrayBuffer
        : bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
          ? bytes.buffer
          : bytes.slice().buffer;
    this.cachedArrayBuffer = Effect.succeed(buffer);
    return this.cachedArrayBuffer;
  }

  get text(): Effect.Effect<string, HttpClientError> {
    if (this.cachedText === undefined) {
      this.cachedText = Effect.sync(() =>
        this.bytes === null || this.bytes.byteLength === 0
          ? ""
          : utf8Decoder.decode(this.bytes),
      );
    }
    return this.cachedText;
  }

  get json(): Effect.Effect<Schema.Json, HttpClientError> {
    if (this.cachedJson === undefined) {
      this.cachedJson = Effect.flatMap(this.text, (text) =>
        Effect.try({
          try: () => (text === "" ? null : (JSON.parse(text) as Schema.Json)),
          catch: (cause) =>
            new HttpClientError({
              reason: new DecodeError({
                request: this.request,
                response: this,
                cause,
              }),
            }),
        }),
      );
    }
    return this.cachedJson;
  }

  get urlParamsBody(): HttpClientResponse.HttpClientResponse["urlParamsBody"] {
    return HttpClientResponse.fromWeb(this.request, this.toWebResponse())
      .urlParamsBody;
  }

  get formData(): Effect.Effect<FormData, HttpClientError> {
    return HttpClientResponse.fromWeb(this.request, this.toWebResponse())
      .formData;
  }

  get upgrade(): HttpClientResponse.HttpClientResponse["upgrade"] {
    return Effect.fail(
      new HttpClientError({
        reason: new StatusCodeError({
          request: this.request,
          response: this,
          description:
            "fetch cannot hand over the connection of an HTTP upgrade",
        }),
      }),
    );
  }

  pipe: Pipeable.Pipeable["pipe"] = function (this: unknown) {
    // biome-ignore lint/complexity/noArguments: Pipeable forwards variadic arguments
    return Pipeable.pipeArguments(this, arguments);
  } as Pipeable.Pipeable["pipe"];
}
