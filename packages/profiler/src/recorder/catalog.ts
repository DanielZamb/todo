import { applicationId, schemaVersion } from "./schema.ts";

type SchemaRow = {
  type: string;
  name: string;
  tbl_name: string;
  sql: string | null;
};

// Read the committed SQLite catalog without opening the named WAL or shared memory in SQLite.
type Read = (target: Buffer, position: number) => number;
class CatalogShapeError extends Error {}
const walChecksum = (
  s: [number, number],
  data: Buffer,
  bigEndian: boolean,
): [number, number] => {
  let [s0, s1] = s;
  for (let i = 0; i + 8 <= data.length; i += 8) {
    const x0 = bigEndian ? data.readUInt32BE(i) : data.readUInt32LE(i);
    const x1 = bigEndian ? data.readUInt32BE(i + 4) : data.readUInt32LE(i + 4);
    s0 = (s0 + x0 + s1) >>> 0;
    s1 = (s1 + x1 + s0) >>> 0;
  }
  return [s0, s1];
};
const varint = (page: Buffer, at: number): [number, number] => {
  let value = 0;
  for (let i = 0; i < 8; i++) {
    const byte = page[at + i];
    if (byte === undefined) throw new CatalogShapeError();
    value = value * 128 + (byte & 0x7f);
    if (byte < 0x80) return [value, at + i + 1];
  }
  const last = page[at + 8];
  if (last === undefined) throw new CatalogShapeError();
  return [value * 256 + last, at + 9];
};
export function inspectRecordingCatalog(
  main: { read: Read; size: number },
  wal: { read: Read; size: number } | undefined,
  expected: string,
): boolean {
  const header = Buffer.alloc(100);
  if (main.read(header, 0) !== 100) return false;
  const rawPageSize = header.readUInt16BE(16);
  const pageSize = rawPageSize === 1 ? 65536 : rawPageSize;
  if (pageSize < 512 || (pageSize & (pageSize - 1)) !== 0) return false;
  const committed = new Map<number, number>();
  let pageLimit = Math.floor(main.size / pageSize);
  if (wal && wal.size >= 32) {
    const walHeader = Buffer.alloc(32);
    const magic = wal.read(walHeader, 0) === 32 ? walHeader.readUInt32BE(0) : 0;
    const bigEndian = magic === 0x377f0683;
    let sum = walChecksum([0, 0], walHeader.subarray(0, 24), bigEndian);
    if (
      (magic === 0x377f0682 || bigEndian) &&
      walHeader.readUInt32BE(4) === 3007000 &&
      walHeader.readUInt32BE(8) === pageSize &&
      sum[0] === walHeader.readUInt32BE(24) &&
      sum[1] === walHeader.readUInt32BE(28)
    ) {
      const salt1 = walHeader.readUInt32BE(16),
        salt2 = walHeader.readUInt32BE(20);
      const frame = Buffer.alloc(24 + pageSize);
      const pending = new Map<number, number>();
      for (
        let offset = 32;
        offset + frame.length <= wal.size;
        offset += frame.length
      ) {
        if (wal.read(frame, offset) !== frame.length) break;
        const pgno = frame.readUInt32BE(0),
          commit = frame.readUInt32BE(4);
        if (
          pgno === 0 ||
          frame.readUInt32BE(8) !== salt1 ||
          frame.readUInt32BE(12) !== salt2
        )
          break;
        sum = walChecksum(sum, frame.subarray(0, 8), bigEndian);
        sum = walChecksum(sum, frame.subarray(24), bigEndian);
        if (
          sum[0] !== frame.readUInt32BE(16) ||
          sum[1] !== frame.readUInt32BE(20)
        )
          break;
        pending.set(pgno, offset + 24);
        if (commit !== 0) {
          for (const [page, at] of pending) committed.set(page, at);
          pending.clear();
          pageLimit = commit;
        }
      }
    }
  }
  const visited = new Set<number>();
  const page = (pgno: number) => {
    if (pgno < 1 || pgno > pageLimit || visited.size > 64)
      throw new CatalogShapeError();
    const buffer = Buffer.alloc(pageSize);
    const at = committed.get(pgno);
    const read =
      at === undefined
        ? main.read(buffer, (pgno - 1) * pageSize)
        : wal?.read(buffer, at);
    if (read !== pageSize) throw new CatalogShapeError();
    return buffer;
  };
  try {
    const first = page(1);
    if (
      !first.subarray(0, 16).equals(Buffer.from("SQLite format 3\0")) ||
      first.readUInt32BE(68) !== applicationId ||
      first.readUInt32BE(60) !== schemaVersion
    )
      return false;
    if (first.readUInt32BE(56) !== 1) return false;
    const usable = pageSize - (first[20] ?? 0);
    const rows: SchemaRow[] = [];
    const payload = (buffer: Buffer, at: number) => {
      const [size, afterSize] = varint(buffer, at);
      if (size > 64 * 1024) throw new CatalogShapeError();
      const [, start] = varint(buffer, afterSize);
      const most = usable - 35;
      const least = Math.floor(((usable - 12) * 32) / 255) - 23;
      const spill = least + ((size - least) % (usable - 4));
      const local = size <= most ? size : spill <= most ? spill : least;
      const parts = [buffer.subarray(start, start + local)];
      let collected = local;
      let next = local < size ? buffer.readUInt32BE(start + local) : 0;
      while (collected < size) {
        if (visited.has(next)) throw new CatalogShapeError();
        visited.add(next);
        const overflow = page(next);
        const take = Math.min(usable - 4, size - collected);
        parts.push(overflow.subarray(4, 4 + take));
        collected += take;
        next = overflow.readUInt32BE(0);
      }
      return Buffer.concat(parts);
    };
    const record = (data: Buffer) => {
      const [headerSize, typesStart] = varint(data, 0);
      if (headerSize > data.length) throw new CatalogShapeError();
      const types: number[] = [];
      for (let at = typesStart; at < headerSize; ) {
        const [type, next] = varint(data, at);
        types.push(type);
        at = next;
      }
      const fixed = [0, 1, 2, 3, 4, 6, 8, 8, 0, 0];
      const values: Array<string | null> = [];
      let at = headerSize;
      for (const type of types) {
        if (type === 10 || type === 11) throw new CatalogShapeError();
        const size = type >= 12 ? (type - 12) >> 1 : (fixed[type] ?? 0);
        values.push(
          type >= 13 && type % 2 === 1
            ? data.subarray(at, at + size).toString("utf8")
            : type === 0
              ? null
              : "",
        );
        at += size;
      }
      if (at > data.length) throw new CatalogShapeError();
      return values;
    };
    const walk = (pgno: number) => {
      if (visited.has(pgno)) throw new CatalogShapeError();
      visited.add(pgno);
      const buffer = pgno === 1 ? first : page(pgno);
      const base = pgno === 1 ? 100 : 0;
      const kind = buffer[base];
      const cells = buffer.readUInt16BE(base + 3);
      const pointers = base + (kind === 0x0d ? 8 : 12);
      if (kind === 0x05) {
        for (let i = 0; i < cells; i++)
          walk(buffer.readUInt32BE(buffer.readUInt16BE(pointers + 2 * i)));
        walk(buffer.readUInt32BE(base + 8));
      } else if (kind === 0x0d) {
        for (let i = 0; i < cells; i++) {
          const values = record(
            payload(buffer, buffer.readUInt16BE(pointers + 2 * i)),
          );
          const [type, name, tbl_name, , sql] = values;
          if (
            typeof type !== "string" ||
            typeof name !== "string" ||
            typeof tbl_name !== "string" ||
            sql === undefined
          )
            throw new CatalogShapeError();
          rows.push({ type, name, tbl_name, sql });
        }
      } else throw new CatalogShapeError();
    };
    walk(1);
    const order = (a: SchemaRow, b: SchemaRow) =>
      Buffer.compare(Buffer.from(a.type), Buffer.from(b.type)) ||
      Buffer.compare(Buffer.from(a.name), Buffer.from(b.name));
    if (JSON.stringify(rows.sort(order)) !== expected) return false;
  } catch (error) {
    if (error instanceof CatalogShapeError || error instanceof RangeError)
      return false;
    throw error;
  }
  return true;
}
