import {
  AuthRejectionsCard,
  type ReadAuthRejections,
} from "./auth-rejections-card.tsx";
import {
  DiagnosticsLiveChartsGrid,
  LatencyChartCard,
  ThroughputChartCard,
} from "./diagnostics-charts.tsx";
import {
  formatBytes,
  formatDurationMs,
  formatRate,
  formatTimestamp,
  formatUptime,
  nonZeroOmitted,
  profileRowSecondary,
  sampleStats,
} from "./diagnostics-format.ts";
import {
  DiagnosticsCard,
  type PaneProps,
  SectionHeading,
  SelectableRow,
  StatGrid,
} from "./diagnostics-pane-primitives.tsx";

export function OverviewPane({
  snapshot,
  selectedRow,
  onSelectRow,
  copyText,
}: PaneProps) {
  const omittedEntries = nonZeroOmitted(snapshot);
  return (
    <div className="diagnostics-pane">
      <DiagnosticsLiveChartsGrid snapshot={snapshot} />
      <DiagnosticsCard>
        <SectionHeading title="Runtime" />
        <StatGrid
          copyText={copyText}
          items={[
            {
              label: "Version",
              value: snapshot.runtime.version,
              truncate: true,
              copyable: true,
            },
            ["Uptime", formatUptime(snapshot.runtime.uptime_seconds)],
            ["Memory", formatBytes(snapshot.runtime.memory_bytes)],
            ["Poll interval", `${snapshot.poll_interval_ms} ms`],
            ["Started at", snapshot.runtime.started_at],
            ["Snapshot at", snapshot.generated_at],
          ]}
        />
      </DiagnosticsCard>

      <DiagnosticsCard>
        <SectionHeading title="Scheduler" />
        <StatGrid
          items={[
            ["Next wake", formatTimestamp(snapshot.scheduler.next_wake_at)],
            ["Pending reminders", `${snapshot.scheduler.pending_reminders}`],
            [
              "Last reminder",
              snapshot.scheduler.last_reminder_fired
                ? `#${snapshot.scheduler.last_reminder_fired.seq} (${snapshot.scheduler.last_reminder_fired.outcome})`
                : "None",
            ],
          ]}
        />
      </DiagnosticsCard>

      <DiagnosticsCard>
        <SectionHeading
          title="Profiles"
          count={snapshot.profiles.length}
          omitted={snapshot.omitted}
          listKey="profiles"
        />
        {snapshot.profiles.length === 0 ? (
          <p className="diagnostics-empty">No active profiles.</p>
        ) : (
          <ul className="diagnostics-rows">
            {snapshot.profiles.map((profile) => (
              <SelectableRow
                key={profile.id}
                id={`profile:${profile.id}`}
                selectedRow={selectedRow}
                onSelectRow={onSelectRow}
                primary={profile.name}
                secondary={profileRowSecondary(profile.id, profile.name)}
                badge="Active"
                tone="primary"
                details={[
                  ["Profile ID", profile.id],
                  ["Name", profile.name],
                  ["Status", "Active"],
                ]}
              />
            ))}
          </ul>
        )}
      </DiagnosticsCard>

      <DiagnosticsCard>
        <SectionHeading
          title="Deleted profiles"
          count={snapshot.deleted_profiles.length}
          omitted={snapshot.omitted}
          listKey="deleted_profiles"
        />
        {snapshot.deleted_profiles.length === 0 ? (
          <p className="diagnostics-empty">No deleted profiles.</p>
        ) : (
          <ul className="diagnostics-rows">
            {snapshot.deleted_profiles.map((profile) => (
              <SelectableRow
                key={profile.id}
                id={`deleted-profile:${profile.id}`}
                selectedRow={selectedRow}
                onSelectRow={onSelectRow}
                primary={profile.name}
                secondary={profileRowSecondary(profile.id, profile.name)}
                badge="Deleted"
                tone="danger"
                details={[
                  ["Profile ID", profile.id],
                  ["Name", profile.name],
                  ["Status", "Deleted"],
                ]}
              />
            ))}
          </ul>
        )}
      </DiagnosticsCard>

      {omittedEntries.length > 0 && (
        <DiagnosticsCard>
          <SectionHeading
            title="Omitted by budget"
            count={omittedEntries.length}
          />
          <StatGrid
            items={omittedEntries.map(({ scope, key, count }) => [
              scope === "profiler" ? `profiler.${key}` : key,
              `${count}`,
              key.endsWith(".important") ? "danger" : undefined,
            ])}
          />
        </DiagnosticsCard>
      )}
    </div>
  );
}

export function StoragePane({ snapshot, selectedRow, onSelectRow }: PaneProps) {
  const { storage } = snapshot;
  return (
    <div className="diagnostics-pane">
      <DiagnosticsCard>
        <SectionHeading title="Database & Files" />
        <StatGrid
          items={[
            ["Database", formatBytes(storage.database_bytes)],
            ["WAL", formatBytes(storage.wal_bytes)],
            ["Snapshots", formatBytes(storage.snapshot_bytes)],
            ["Attachments", `${storage.attachments}`],
            ["Attachment store", formatBytes(storage.attachment_store_bytes)],
            ["External ID tasks", `${storage.external_id_tasks}`],
            ["Restore generation", storage.restore_generation],
            [
              "Purge journal pending",
              storage.journal_pending ? "Yes" : "No",
              storage.journal_pending ? "danger" : undefined,
            ],
          ]}
        />
      </DiagnosticsCard>

      <DiagnosticsCard>
        <SectionHeading title="Last snapshot" />
        {storage.last_snapshot ? (
          <StatGrid
            items={[
              ["Snapshot ID", storage.last_snapshot.id],
              ["Created at", storage.last_snapshot.created_at],
              ["Sequence", `${storage.last_snapshot.seq}`],
              ["Size", formatBytes(storage.last_snapshot.size)],
              ["Schema version", `${storage.last_snapshot.schema_version}`],
            ]}
          />
        ) : (
          <p className="diagnostics-empty">No snapshot manifest reported.</p>
        )}
      </DiagnosticsCard>

      <DiagnosticsCard>
        <SectionHeading
          title="Tables"
          count={storage.tables.length}
          omitted={snapshot.omitted}
          listKey="tables"
        />
        {storage.tables.length === 0 ? (
          <p className="diagnostics-empty">No table rows reported.</p>
        ) : (
          <ul className="diagnostics-rows">
            {storage.tables.map((table) => (
              <SelectableRow
                key={table.name}
                id={`table:${table.name}`}
                selectedRow={selectedRow}
                onSelectRow={onSelectRow}
                primary={table.name}
                badge={`${table.count} rows`}
                details={[
                  ["Table", table.name],
                  ["Row count", `${table.count}`],
                ]}
              />
            ))}
          </ul>
        )}
      </DiagnosticsCard>

      <DiagnosticsCard>
        <SectionHeading
          title="Entities per profile"
          count={storage.entities.length}
          omitted={snapshot.omitted}
          listKey="entities"
        />
        {storage.entities.length === 0 ? (
          <p className="diagnostics-empty">No profile entity counts.</p>
        ) : (
          <ul className="diagnostics-rows">
            {storage.entities.map((entry) => (
              <SelectableRow
                key={entry.profile}
                id={`entity:${entry.profile}`}
                selectedRow={selectedRow}
                onSelectRow={onSelectRow}
                primary={entry.profile}
                secondary={`${entry.tasks} tasks · ${entry.projects} projects · ${entry.tags} tags`}
                badge={`${entry.series} series`}
                details={[
                  ["Profile", entry.profile],
                  ["Tasks", `${entry.tasks}`],
                  ["Projects", `${entry.projects}`],
                  ["Tags", `${entry.tags}`],
                  ["Series", `${entry.series}`],
                  ["Occurrences", `${entry.occurrences}`],
                ]}
              />
            ))}
          </ul>
        )}
      </DiagnosticsCard>
    </div>
  );
}

export function OperationsPane({
  snapshot,
  selectedRow,
  onSelectRow,
  following,
}: PaneProps & { readonly following: boolean }) {
  const { operations, clients } = snapshot;
  const stats = sampleStats(operations.samples);
  const recent = following ? operations.recent : operations.recent.toReversed();
  return (
    <div className="diagnostics-pane">
      <DiagnosticsCard>
        <SectionHeading
          title="Operations"
          omitted={snapshot.omitted}
          listKey="throughput"
        />
        <StatGrid
          items={[
            ["Total", `${operations.total}`],
            ["Committed", `${operations.committed}`, "primary"],
            [
              "Rejected",
              `${operations.rejected}`,
              operations.rejected > 0 ? "danger" : undefined,
            ],
            [
              "Rate",
              `${formatRate(operations.per_second)} (${operations.window_seconds}s)`,
            ],
            [
              "Throughput samples",
              stats.count > 0 && stats.max !== null
                ? `${stats.count} samples · peak ${formatRate(stats.max)}`
                : "No samples",
            ],
          ]}
        />
      </DiagnosticsCard>

      <ThroughputChartCard
        samples={operations.samples}
        currentRate={operations.per_second}
        windowSeconds={operations.window_seconds}
      />

      <DiagnosticsCard>
        <SectionHeading
          title="Recent operations"
          count={operations.recent.length}
          omitted={snapshot.omitted}
          listKey="operations"
        />
        {recent.length === 0 ? (
          <p className="diagnostics-empty">No recent operations recorded.</p>
        ) : (
          <ul className="diagnostics-rows">
            {recent.map((op) => (
              <SelectableRow
                key={`op:${op.seq}:${op.type}`}
                id={`op:${op.seq}`}
                selectedRow={selectedRow}
                onSelectRow={onSelectRow}
                primary={`#${op.seq} ${op.type}`}
                secondary={op.profile ?? "Global"}
                badge={op.outcome}
                tone={op.outcome === "rejected" ? "danger" : "primary"}
                details={[
                  ["Sequence", `${op.seq}`],
                  ["Type", op.type],
                  ["Profile", op.profile ?? "Global"],
                  ["Outcome", op.outcome],
                  ["Time", formatTimestamp(op.time)],
                ]}
              />
            ))}
          </ul>
        )}
      </DiagnosticsCard>

      <DiagnosticsCard>
        <SectionHeading
          title="Streams & clients"
          count={clients.length}
          omitted={snapshot.omitted}
          listKey="clients"
        />
        {clients.length === 0 ? (
          <p className="diagnostics-empty">No open SSE streams.</p>
        ) : (
          <ul className="diagnostics-rows">
            {clients.map((client) => (
              <SelectableRow
                key={client.id}
                id={`client:${client.id}`}
                selectedRow={selectedRow}
                onSelectRow={onSelectRow}
                primary={`${client.kind} #${client.id}`}
                secondary={client.profile}
                badge={client.last_event_id ?? "Patch stream"}
                tone="primary"
                details={[
                  ["Client ID", `${client.id}`],
                  ["Kind", client.kind],
                  ["Profile", client.profile],
                  ["Connected since", client.connected_since],
                  [
                    "Last event id",
                    client.last_event_id ?? "Opaque cursor (Patch stream)",
                  ],
                ]}
              />
            ))}
          </ul>
        )}
      </DiagnosticsCard>
    </div>
  );
}

export function SecurityPane({
  snapshot,
  selectedRow,
  onSelectRow,
  following,
  readAuthRejections,
  active = false,
}: PaneProps & {
  readonly following: boolean;
  readonly readAuthRejections?: ReadAuthRejections | undefined;
  readonly active?: boolean;
}) {
  const errors = following ? snapshot.errors : snapshot.errors.toReversed();
  return (
    <div className="diagnostics-pane">
      <DiagnosticsCard>
        <SectionHeading
          title="Credentials"
          count={snapshot.credentials.length}
          omitted={snapshot.omitted}
          listKey="credentials"
        />
        {snapshot.credentials.length === 0 ? (
          <p className="diagnostics-empty">No active credentials listed.</p>
        ) : (
          <ul className="diagnostics-rows">
            {snapshot.credentials.map((cred) => (
              <SelectableRow
                key={cred.id}
                id={`credential:${cred.id}`}
                selectedRow={selectedRow}
                onSelectRow={onSelectRow}
                primary={cred.name ?? cred.id}
                secondary={`${cred.kind} · ${cred.profile ?? "Owner scope"}`}
                badge={cred.revoked_at ? "Revoked" : cred.scope}
                tone={cred.revoked_at ? "danger" : "primary"}
                details={[
                  ["Credential ID", cred.id],
                  ["Kind", cred.kind],
                  ["Scope", cred.scope],
                  ["Profile", cred.profile ?? "All profiles"],
                  ["Created at", cred.created_at],
                  ["Expires at", cred.expires_at],
                  ["Last used at", formatTimestamp(cred.last_used_at)],
                  ["Revoked at", cred.revoked_at ?? "Active"],
                ]}
              />
            ))}
          </ul>
        )}
      </DiagnosticsCard>

      {readAuthRejections && (
        <AuthRejectionsCard
          read={readAuthRejections}
          active={active}
          rejected={snapshot.operations.rejected}
          selectedRow={selectedRow}
          onSelectRow={onSelectRow}
        />
      )}

      <DiagnosticsCard>
        <SectionHeading
          title="Errors"
          count={snapshot.errors.length}
          omitted={snapshot.omitted}
          listKey="errors"
        />
        {errors.length === 0 ? (
          <p className="diagnostics-empty">No recent HTTP errors recorded.</p>
        ) : (
          <ul className="diagnostics-rows">
            {errors.map((err) => (
              <SelectableRow
                key={err.id}
                id={`error:${err.id}`}
                selectedRow={selectedRow}
                onSelectRow={onSelectRow}
                primary={`${err.code} · ${err.route}`}
                secondary={err.time}
                badge={`#${err.id}`}
                tone="danger"
                details={[
                  ["Error ID", `${err.id}`],
                  ["Code", err.code],
                  ["Route", err.route],
                  ["Time", err.time],
                ]}
              />
            ))}
          </ul>
        )}
      </DiagnosticsCard>
    </div>
  );
}

export function LatencyPane({ snapshot, selectedRow, onSelectRow }: PaneProps) {
  const { latency } = snapshot;
  const stats = sampleStats(latency.samples);
  return (
    <div className="diagnostics-pane">
      <DiagnosticsCard>
        <SectionHeading
          title="Request latency"
          omitted={snapshot.omitted}
          listKey="latency"
        />
        <StatGrid
          items={[
            ["Window", `${latency.window_seconds}s`],
            ["Ring capacity", `${latency.capacity}`],
            ["Samples", `${stats.count}`],
            ["Latest", formatDurationMs(stats.latest)],
            [
              "Min / Avg",
              `${formatDurationMs(stats.min)} / ${formatDurationMs(stats.avg)}`,
            ],
            ["Max", formatDurationMs(stats.max)],
          ]}
        />
      </DiagnosticsCard>

      <LatencyChartCard
        samples={latency.samples}
        windowSeconds={latency.window_seconds}
      />

      <DiagnosticsCard>
        <SectionHeading
          title="Routes"
          count={latency.routes.length}
          omitted={snapshot.omitted}
          listKey="routes"
        />
        {latency.routes.length === 0 ? (
          <p className="diagnostics-empty">No route latency rows recorded.</p>
        ) : (
          <ul className="diagnostics-rows">
            {latency.routes.map((route) => (
              <SelectableRow
                key={route.route}
                id={`route:${route.route}`}
                selectedRow={selectedRow}
                onSelectRow={onSelectRow}
                primary={route.route}
                secondary={`${route.count} requests`}
                badge={`p99 ${formatDurationMs(route.p99_ms)}`}
                tone={route.p99_ms >= 20 ? "danger" : "primary"}
                details={[
                  ["Route", route.route],
                  ["Requests", `${route.count}`],
                  ["p50", formatDurationMs(route.p50_ms)],
                  ["p95", formatDurationMs(route.p95_ms)],
                  ["p99", formatDurationMs(route.p99_ms)],
                ]}
              />
            ))}
          </ul>
        )}
      </DiagnosticsCard>
    </div>
  );
}
