import type { ScratchServer } from "./scratch-server.ts";

type Row = { readonly id: string; readonly version: number };

const instant = (ms: number) => ({
  kind: "instant" as const,
  utc: new Date(ms).toISOString(),
  time_zone: "UTC",
});

/**
 * A Profile like one in use: of every eight Tasks one is open with a due time
 * that has passed (its reminder has fired), one is due in the coming weeks, one
 * is done; each Task has `edits` edits in its History.
 */
export async function seedTasks(
  server: ScratchServer,
  count: number,
  edits: number,
): Promise<Row[]> {
  const { request, path } = server;
  const rows: Row[] = [];
  const now = Date.now();
  const hour = 3_600_000;
  const post = async (route: string, body: unknown, method = "POST") =>
    (await (await request(route, { method, body })).json()) as Row & {
      row_version?: number;
    };
  for (let index = 0; index < count; index++) {
    const kind = index % 8;
    let row = await post(`${path}/tasks`, {
      title: `Bench ${String(index).padStart(4, "0")} wave ${index % 5}`,
      priority: (["P1", "P2", "P3", "P4"] as const)[index % 4],
      project_name: `Project ${(index % 12) + 1}`,
      tag_names: [`Tag ${(index % 24) + 1}`],
      ...(kind === 0 ? { due_at: instant(now - (index + 1) * hour) } : {}),
      ...(kind === 1 ? { due_at: instant(now + (index + 24) * hour) } : {}),
    });
    const version = () => row.version ?? row.row_version;
    for (let edit = 0; edit < edits; edit++)
      row = await post(
        `${path}/tasks/${row.id}`,
        {
          from_version: version(),
          changes: { description: `Edit ${edit} of ${index}` },
        },
        "PATCH",
      );
    if (kind === 2)
      row = await post(`${path}/tasks/${row.id}/transition`, {
        from_version: version(),
        action: "complete",
      });
    rows.push({ id: row.id, version: version() ?? 0 });
  }
  // A chain of Dependencies, so that a graph read has something to walk.
  for (let index = 11; index + 8 < Math.min(count, 100); index += 8)
    await post(`${path}/tasks/${rows[index]?.id}/dependencies`, {
      blocker_id: rows[index + 8]?.id,
      from_version: rows[index]?.version,
    });
  return rows;
}
