import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
  rmdirSync,
  type Stats,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import {
  type Attachment,
  type AttachmentId,
  attachmentImageLimit,
  type ImageMime,
  type ProfileId,
  type TaskId,
} from "@todo/domain";
import { imageExtension, imageMime } from "./image-format.ts";

const hex = (value: string) => Buffer.from(value, "utf8").toString("hex");
const uid = process.geteuid?.();

function privateEntry(stats: Stats) {
  if (process.platform === "win32") return true;
  return (uid === undefined || stats.uid === uid) && !(stats.mode & 0o077);
}

function privateDirectory(path: string) {
  const entry = lstatSync(path);
  if (!entry.isDirectory() || !privateEntry(entry))
    throw new Error("Attachment directory is not private");
}

function createDirectory(path: string, recursive = false) {
  if (!lstatSync(path, { throwIfNoEntry: false }))
    mkdirSync(path, { mode: 0o700, recursive });
  privateDirectory(path);
}

function sameFile(a: Stats, b: Stats) {
  return a.dev === b.dev && a.ino === b.ino && a.birthtimeMs === b.birthtimeMs;
}

type WriteImage = {
  readonly profile: ProfileId;
  readonly task: TaskId;
  readonly id: AttachmentId;
  readonly bytes: Buffer;
  readonly mime: ImageMime;
};

export function managedAttachments(database: string, override?: string) {
  const root = resolve(
    override ?? join(dirname(resolve(database)), "attachments"),
  );

  function managedLocation(attachment: Attachment, task: TaskId) {
    if (attachment.kind !== "image") return null;
    const pieces = relative(root, attachment.path).split(sep);
    const [profile, taskSegment, filename] = pieces;
    if (
      pieces.length !== 3 ||
      !profile ||
      !/^(?:[a-f0-9]{2})+$/u.test(profile) ||
      taskSegment !== hex(task) ||
      !filename ||
      !Object.values(imageExtension).some(
        (ext) => filename === `${hex(attachment.id)}.${ext}`,
      ) ||
      attachment.path !== join(root, profile, taskSegment, filename)
    )
      return null;
    return { profile, taskSegment, filename };
  }

  function directory(profile: string, task: string, create: boolean) {
    if (create) createDirectory(root, true);
    else privateDirectory(root);
    const base = realpathSync(root);
    const profilePath = join(base, profile);
    const taskPath = join(profilePath, task);
    if (create) {
      createDirectory(profilePath);
      createDirectory(taskPath);
    } else {
      privateDirectory(profilePath);
      privateDirectory(taskPath);
    }
    return taskPath;
  }

  return {
    /** The folder every managed Attachment file lives under. */
    root,
    managedLocation,

    eraseTaskDirectory(profile: string, task: string) {
      const encoded = /^(?:[a-f0-9]{2})+$/u;
      if (!encoded.test(profile) || !encoded.test(task))
        throw new Error("Invalid managed Attachment directory key");
      if (!lstatSync(root, { throwIfNoEntry: false })) return;
      privateDirectory(root);
      const profilePath = join(root, profile);
      if (!lstatSync(profilePath, { throwIfNoEntry: false })) return;
      privateDirectory(profilePath);
      const target = join(profilePath, task);
      if (!lstatSync(target, { throwIfNoEntry: false })) return;
      privateDirectory(target);
      for (const name of readdirSync(target)) unlinkSync(join(target, name));
      rmdirSync(target);
      if (process.platform !== "win32") {
        const fd = openSync(
          profilePath,
          constants.O_RDONLY |
            (constants.O_DIRECTORY ?? 0) |
            (constants.O_NOFOLLOW ?? 0),
        );
        try {
          fsyncSync(fd);
        } finally {
          closeSync(fd);
        }
      }
    },

    write({ profile, task, id, bytes, mime }: WriteImage) {
      const filename = `${hex(id)}.${imageExtension[mime]}`;
      const profileSegment = hex(profile);
      const taskSegment = hex(task);
      const parent = directory(profileSegment, taskSegment, true);
      const file = join(parent, filename);
      const fd = openSync(
        file,
        constants.O_WRONLY |
          constants.O_CREAT |
          constants.O_EXCL |
          (constants.O_NOFOLLOW ?? 0),
        0o600,
      );
      const entry = fstatSync(fd);
      const remove = () => {
        const currentParent = directory(profileSegment, taskSegment, false);
        const current = join(currentParent, filename);
        const stats = lstatSync(current, { throwIfNoEntry: false });
        if (!stats) return;
        if (!stats.isFile() || !sameFile(entry, stats))
          throw new Error("Attachment file changed before cleanup");
        unlinkSync(current);
      };
      try {
        try {
          writeFileSync(fd, bytes);
        } finally {
          closeSync(fd);
        }
      } catch (cause) {
        remove();
        throw cause;
      }
      return {
        path: join(root, profileSegment, taskSegment, filename),
        remove,
      };
    },

    read(attachment: Attachment, task: TaskId) {
      const location = managedLocation(attachment, task);
      if (!location) return null;
      const { profile, taskSegment, filename } = location;
      try {
        const parent = directory(profile, taskSegment, false);
        const file = join(parent, filename);
        const before = lstatSync(file);
        if (!before.isFile() || !privateEntry(before) || before.nlink !== 1)
          return null;
        const fd = openSync(
          file,
          constants.O_RDONLY |
            (constants.O_NOFOLLOW ?? 0) |
            (constants.O_NONBLOCK ?? 0),
        );
        try {
          const stats = fstatSync(fd);
          if (
            !stats.isFile() ||
            !sameFile(before, stats) ||
            !privateEntry(stats) ||
            stats.nlink !== 1 ||
            stats.size > attachmentImageLimit
          )
            return null;
          const bytes = Buffer.allocUnsafe(stats.size + 1);
          let count = 0;
          while (count < bytes.length) {
            const read = readSync(
              fd,
              bytes,
              count,
              bytes.length - count,
              count,
            );
            if (read === 0) break;
            count += read;
          }
          if (count !== stats.size) return null;
          const image = bytes.subarray(0, count);
          const mime_type = imageMime(image);
          return mime_type === null ||
            filename !== `${hex(attachment.id)}.${imageExtension[mime_type]}`
            ? null
            : { mime_type, data: image.toString("base64") };
        } finally {
          closeSync(fd);
        }
      } catch {
        return null;
      }
    },
  };
}

export type ManagedAttachments = ReturnType<typeof managedAttachments>;
