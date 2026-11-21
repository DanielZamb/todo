export const channels = {
  endpoint: "todo:endpoint",
  readCredential: "todo:credential:read",
  storeCredential: "todo:credential:store",
  clearCredential: "todo:credential:clear",
  copyText: "todo:clipboard:copy",
  setCompact: "todo:window:compact",
  httpOpen: "todo:http:open",
  httpRead: "todo:http:read",
  httpCancel: "todo:http:cancel",
} as const;

export const maxRequestBytes = 29 * 1024 * 1024;
export const maxChunkBytes = 64 * 1024;
export const compactWidth = 393;
export const wideWindowWidth = 680;

export type HeaderPair = [name: string, value: string];

export type DesktopEndpoint = {
  readonly origin: string;
  readonly pin: string;
  readonly databaseIdentity?: string;
};

export type HttpExchange = {
  readonly id: string;
  readonly pin: string;
};

export type HttpRequest = HttpExchange & {
  readonly method: string;
  readonly path: string;
  readonly headers: HeaderPair[];
  readonly body: Uint8Array<ArrayBuffer> | null;
};

export type HttpReply =
  | { readonly kind: "refused" }
  | { readonly kind: "failed" }
  | {
      readonly kind: "response";
      readonly status: number;
      readonly statusText: string;
      readonly headers: HeaderPair[];
      readonly streaming: boolean;
    };

export interface DesktopBridge {
  endpoint(): Promise<DesktopEndpoint>;
  credential: {
    read(): Promise<string | null>;
    store(value: string): Promise<void>;
    clear(): Promise<void>;
  };
  copyText(value: string): Promise<void>;
  setCompact(compact: boolean): Promise<void>;
  http: {
    open(request: HttpRequest): Promise<HttpReply>;
    read(exchange: HttpExchange): Promise<Uint8Array<ArrayBuffer> | null>;
    cancel(exchange: HttpExchange): Promise<void>;
  };
}

declare global {
  interface Window {
    todo: DesktopBridge;
  }
}
