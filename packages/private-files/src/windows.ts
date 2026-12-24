import { dlopen, FFIType, type Pointer, toArrayBuffer } from "bun:ffi";
import { toNamespacedPath } from "node:path";
import { isPrivateDescriptor, privateDescriptor } from "./sddl.ts";

// Windows has no uid and no mode bits: Bun and Node report uid 0 and mode 0666 for every file. The access list is the
// only truth, and only advapi32 has it. Nothing here runs on another platform, and nothing is loaded before first use.

const load = () => {
  const { ptr, u32, i32, u64, i64 } = FFIType;
  const kernel = dlopen("kernel32.dll", {
    CloseHandle: { args: [i64], returns: i32 },
    CreateDirectoryW: { args: [ptr, ptr], returns: i32 },
    CreateFileW: { args: [ptr, u32, u32, ptr, u32, u32, i64], returns: i64 },
    GetCurrentProcess: { args: [], returns: i64 },
    GetLastError: { args: [], returns: u32 },
    LocalFree: { args: [u64], returns: u64 },
    LockFileEx: { args: [i64, u32, u32, u32, u32, ptr], returns: i32 },
    lstrlenW: { args: [u64], returns: i32 },
  }).symbols;
  const advapi = dlopen("advapi32.dll", {
    ConvertSecurityDescriptorToStringSecurityDescriptorW: {
      args: [u64, u32, u32, ptr, ptr],
      returns: i32,
    },
    ConvertSidToStringSidW: { args: [u64, ptr], returns: i32 },
    ConvertStringSecurityDescriptorToSecurityDescriptorW: {
      args: [ptr, u32, ptr, ptr],
      returns: i32,
    },
    GetNamedSecurityInfoW: {
      args: [ptr, u32, u32, ptr, ptr, ptr, ptr, ptr],
      returns: u32,
    },
    GetTokenInformation: { args: [i64, u32, ptr, u32, ptr], returns: i32 },
    OpenProcessToken: { args: [i64, u32, ptr], returns: i32 },
    GetSecurityDescriptorDacl: { args: [u64, ptr, ptr, ptr], returns: i32 },
    SetNamedSecurityInfoW: {
      args: [ptr, u32, u32, ptr, ptr, u64, ptr],
      returns: u32,
    },
  }).symbols;
  return { kernel, advapi };
};

let loaded: ReturnType<typeof load> | undefined;
const native = () => {
  loaded ??= load();
  return loaded;
};

const wide = (text: string) => Buffer.from(`${text}\0`, "utf16le");
const widePath = (path: string) => wide(toNamespacedPath(path));

const codes: Readonly<Record<number, string>> = {
  2: "ENOENT",
  3: "ENOENT",
  5: "EACCES",
  32: "EBUSY",
  80: "EEXIST",
  183: "EEXIST",
};

function windowsError(call: string, code: number, path?: string) {
  const name = codes[code] ?? "EIO";
  return Object.assign(
    new Error(
      `${name}: ${call} failed (Windows error ${code})${path ? `, '${path}'` : ""}`,
    ),
    { code: name, syscall: call, ...(path && { path }) },
  );
}

/** Copies the NUL-terminated string at `address` and frees it as Windows asks. */
function takeWide(address: bigint) {
  const { kernel } = native();
  try {
    const bytes = kernel.lstrlenW(address) * 2;
    return Buffer.from(
      toArrayBuffer(Number(address) as Pointer, 0, bytes),
    ).toString("utf16le");
  } finally {
    kernel.LocalFree(address);
  }
}

let user: string | undefined;

/** The SID of the account this process runs as. */
export function userSid(): string {
  if (user) return user;
  const { kernel, advapi } = native();
  const token = new BigInt64Array(1);
  if (!advapi.OpenProcessToken(kernel.GetCurrentProcess(), 0x8, token))
    throw windowsError("OpenProcessToken", kernel.GetLastError());
  try {
    // TOKEN_USER is a pointer to the SID, then the SID itself; a SID is at most 68 bytes.
    const buffer = Buffer.alloc(256);
    const length = new Uint32Array(1);
    if (
      !advapi.GetTokenInformation(
        token[0] ?? 0n,
        1,
        buffer,
        buffer.length,
        length,
      )
    )
      throw windowsError("GetTokenInformation", kernel.GetLastError());
    const text = new BigUint64Array(1);
    if (!advapi.ConvertSidToStringSidW(buffer.readBigUInt64LE(0), text))
      throw windowsError("ConvertSidToStringSidW", kernel.GetLastError());
    user = takeWide(text[0] ?? 0n);
    return user;
  } finally {
    kernel.CloseHandle(token[0] ?? 0n);
  }
}

const ownerAndDacl = 0x1 | 0x4;

/** The owner and access list of `path`, as SDDL. A missing file is `ENOENT`, as from `lstat`. */
export function descriptorOf(path: string): string {
  const { kernel, advapi } = native();
  const descriptor = new BigUint64Array(1);
  const failed = advapi.GetNamedSecurityInfoW(
    widePath(path),
    1,
    ownerAndDacl,
    null,
    null,
    null,
    null,
    descriptor,
  );
  if (failed) throw windowsError("GetNamedSecurityInfoW", failed, path);
  try {
    const text = new BigUint64Array(1);
    if (
      !advapi.ConvertSecurityDescriptorToStringSecurityDescriptorW(
        descriptor[0] ?? 0n,
        1,
        ownerAndDacl,
        text,
        null,
      )
    )
      throw windowsError(
        "ConvertSecurityDescriptorToStringSecurityDescriptorW",
        kernel.GetLastError(),
        path,
      );
    return takeWide(text[0] ?? 0n);
  } finally {
    kernel.LocalFree(descriptor[0] ?? 0n);
  }
}

export const isPrivatePath = (path: string) =>
  isPrivateDescriptor(descriptorOf(path), userSid());

function withPrivateDescriptor<A>(
  directory: boolean,
  use: (descriptor: bigint) => A,
): A {
  const { kernel, advapi } = native();
  const descriptor = new BigUint64Array(1);
  if (
    !advapi.ConvertStringSecurityDescriptorToSecurityDescriptorW(
      wide(privateDescriptor(userSid(), directory)),
      1,
      descriptor,
      null,
    )
  )
    throw windowsError(
      "ConvertStringSecurityDescriptorToSecurityDescriptorW",
      kernel.GetLastError(),
    );
  try {
    return use(descriptor[0] ?? 0n);
  } finally {
    kernel.LocalFree(descriptor[0] ?? 0n);
  }
}

/** Creates one folder that is private from its first instant, whatever its parent grants. */
export function createPrivateDirectory(path: string) {
  withPrivateDescriptor(true, (descriptor) => {
    const { kernel } = native();
    // SECURITY_ATTRIBUTES: length, padding, the descriptor, bInheritHandle and padding.
    const attributes = Buffer.alloc(24);
    attributes.writeUInt32LE(attributes.length, 0);
    attributes.writeBigUInt64LE(descriptor, 8);
    if (!kernel.CreateDirectoryW(widePath(path), attributes))
      throw windowsError("mkdir", kernel.GetLastError(), path);
  });
}

/**
 * Replaces the access list of an existing file or folder: `chmod 0600` and `chmod 0700`. What a folder's files had
 * inherited changes with it, so a folder that was open to others leaves nothing inside open.
 */
export function setPrivate(path: string, directory: boolean) {
  withPrivateDescriptor(directory, (descriptor) => {
    const { kernel, advapi } = native();
    const dacl = new BigUint64Array(1);
    if (
      !advapi.GetSecurityDescriptorDacl(
        descriptor,
        new Int32Array(1),
        dacl,
        new Int32Array(1),
      )
    )
      throw windowsError("GetSecurityDescriptorDacl", kernel.GetLastError());
    const failed = advapi.SetNamedSecurityInfoW(
      widePath(path),
      1,
      (0x80000000 | 0x4) >>> 0, // PROTECTED_DACL_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION
      null,
      null,
      dacl[0] ?? 0n,
      null,
    );
    if (failed) throw windowsError("chmod", failed, path);
  });
}

/**
 * Tries to take the exclusive advisory lock on the file at `path`, created empty when missing; `undefined` when another
 * holder has it. Windows byte locks are mandatory, so the locked byte is far past any the file or SQLite's own lock
 * range (1 GiB) uses. Windows drops the lock with the handle, a killed process's included, so the file itself says
 * nothing and stays.
 */
export function tryLock(path: string): (() => void) | undefined {
  const { kernel } = native();
  const readWrite = 0xc0000000;
  const shareAll = 0x7;
  const openAlways = 4;
  const handle = kernel.CreateFileW(
    widePath(path),
    readWrite,
    shareAll,
    null,
    openAlways,
    0,
    0n,
  );
  if (handle === -1n)
    throw windowsError("CreateFileW", kernel.GetLastError(), path);
  const overlapped = Buffer.alloc(32);
  overlapped.writeUInt32LE(0x7fffff00, 20); // OffsetHigh
  const exclusiveNow = 0x3;
  if (!kernel.LockFileEx(handle, exclusiveNow, 0, 1, 0, overlapped)) {
    const code = kernel.GetLastError();
    kernel.CloseHandle(handle);
    if (code === 33 || code === 997) return undefined;
    throw windowsError("LockFileEx", code, path);
  }
  let held = true;
  return () => {
    if (held) kernel.CloseHandle(handle);
    held = false;
  };
}
