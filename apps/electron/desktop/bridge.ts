export const channels = {
  endpoint: "todo:endpoint",
  initialize: "todo:provisioning:init",
  resetPassphrase: "todo:provisioning:reset-passphrase",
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

export type ProvisioningInitInput = {
  readonly profile: string;
  readonly passphrase?: string;
};

export type ProvisioningInitErrorCode =
  | "invalid_profile"
  | "invalid_passphrase"
  | "invalid_request"
  | "auth_rejected"
  | "server_required"
  | "failed";

export type ProvisioningInitResult =
  | {
      readonly ok: true;
      readonly profileName: string;
      readonly ownerInitialized: boolean;
    }
  | {
      readonly ok: false;
      readonly code: ProvisioningInitErrorCode;
      readonly message: string;
    };

export type ProvisioningResetInput = {
  readonly accountPassword: string;
  readonly newPassphrase: string;
};

export type ProvisioningResetErrorCode =
  | "invalid_request"
  | "invalid_passphrase"
  | "auth_failed"
  | "owner_missing"
  | "busy"
  | "server_required"
  | "write_outcome_unknown"
  | "failed";

export type ProvisioningResetResult =
  | {
      readonly ok: true;
      readonly sessionsRevoked: number;
    }
  | {
      readonly ok: false;
      readonly code: ProvisioningResetErrorCode;
      readonly message: string;
    };

export interface DesktopBridge {
  endpoint(): Promise<DesktopEndpoint>;
  provisioning?: {
    initialize(input: ProvisioningInitInput): Promise<ProvisioningInitResult>;
    resetPassphrase?(
      input: ProvisioningResetInput,
    ): Promise<ProvisioningResetResult>;
  };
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
