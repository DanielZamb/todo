import type { Database } from "bun:sqlite";

/** What the recordings of one app, or of all of them, hold. */
export interface RetainedUsage {
  readonly runs: number;
  readonly batches: number;
  /** The bytes the events are charged for. */
  readonly charge: number;
}

// Every write asks how full the recordings are, several times. Adding up the
// events each time made one Span cost as much as everything retained: a server
// with a few idle event streams used a whole core. The sums are kept instead,
// in TEMP tables that TEMP triggers move with the rows. They belong to this
// connection and not to the file, so the recordings' own schema, which a reader
// recognizes to the letter, is unchanged; and they follow a rollback or a
// savepoint as the rows themselves do.
const ddl = `
  CREATE TEMP TABLE retained_run(run TEXT PRIMARY KEY, app TEXT NOT NULL) WITHOUT ROWID;
  CREATE TEMP TABLE retained_app(
    app TEXT PRIMARY KEY, runs INTEGER NOT NULL, batches INTEGER NOT NULL, charge INTEGER NOT NULL
  ) WITHOUT ROWID;
  CREATE TEMP TABLE retained_from(data_version INTEGER NOT NULL);
  CREATE TEMP TRIGGER retained_run_added AFTER INSERT ON main.runs BEGIN
    INSERT INTO retained_run VALUES(new.id,new.app);
    INSERT INTO retained_app VALUES(new.app,1,0,0)
      ON CONFLICT(app) DO UPDATE SET runs=runs+1;
  END;
  CREATE TEMP TRIGGER retained_run_removed AFTER DELETE ON main.runs BEGIN
    UPDATE retained_app SET runs=runs-1 WHERE app=old.app;
    DELETE FROM retained_run WHERE run=old.id;
  END;
  CREATE TEMP TRIGGER retained_batch_added AFTER INSERT ON main.batches BEGIN
    UPDATE retained_app SET batches=batches+1
      WHERE app=(SELECT app FROM retained_run WHERE run=new.run);
  END;
  CREATE TEMP TRIGGER retained_batch_removed AFTER DELETE ON main.batches BEGIN
    UPDATE retained_app SET batches=batches-1
      WHERE app=(SELECT app FROM retained_run WHERE run=old.run);
  END;
  CREATE TEMP TRIGGER retained_event_added AFTER INSERT ON main.events BEGIN
    UPDATE retained_app SET charge=charge+new.charge
      WHERE app=(SELECT app FROM retained_run WHERE run=new.run);
  END;
  CREATE TEMP TRIGGER retained_event_removed AFTER DELETE ON main.events BEGIN
    UPDATE retained_app SET charge=charge-old.charge
      WHERE app=(SELECT app FROM retained_run WHERE run=old.run);
  END;
`;

const recount = `
  DELETE FROM retained_run;
  DELETE FROM retained_app;
  INSERT INTO retained_run SELECT id,app FROM runs;
  INSERT INTO retained_app
    SELECT app, count(*),
      (SELECT count(*) FROM batches b JOIN runs r ON r.id=b.run WHERE r.app=runs.app),
      (SELECT coalesce(sum(e.charge),0) FROM events e JOIN runs r ON r.id=e.run WHERE r.app=runs.app)
    FROM runs GROUP BY app;
`;

/**
 * Makes the sums current: made on first use, and counted again when another
 * connection has written, since its rows did not pass these triggers.
 */
function follow(db: Database) {
  const made = db
    .query("SELECT 1 FROM sqlite_temp_schema WHERE name='retained_from'")
    .get();
  if (!made) db.exec(ddl);
  const version =
    db.query<{ data_version: number }, []>("PRAGMA data_version").get()
      ?.data_version ?? 0;
  const counted = db
    .query<{ data_version: number }, []>(
      "SELECT data_version FROM retained_from",
    )
    .get()?.data_version;
  if (counted === version) return;
  db.exec(recount);
  db.exec("DELETE FROM retained_from");
  db.query("INSERT INTO retained_from VALUES(?)").run(version);
}

export function retainedUsage(db: Database, app?: string): RetainedUsage {
  follow(db);
  const sums =
    "SELECT coalesce(sum(runs),0) runs, coalesce(sum(batches),0) batches, coalesce(sum(charge),0) charge FROM retained_app";
  const row =
    app === undefined
      ? db.query<RetainedUsage, []>(sums).get()
      : db.query<RetainedUsage, [string]>(`${sums} WHERE app=?`).get(app);
  return row ?? { runs: 0, batches: 0, charge: 0 };
}
