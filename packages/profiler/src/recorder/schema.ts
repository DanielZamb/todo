import type { Database } from "bun:sqlite";

export const applicationId = 0x544f4452;
export const schemaVersion = 1;

export const ddl = `
  CREATE TABLE runs(
    id TEXT PRIMARY KEY, app TEXT NOT NULL, definition TEXT NOT NULL,
    admission TEXT NOT NULL, updated INTEGER NOT NULL,
    CHECK(json_extract(definition,'$.run_id')=id AND json_extract(definition,'$.app')=app),
    CHECK(length(CAST(definition AS BLOB))+length(CAST(admission AS BLOB))<=4096)
  );
  CREATE TABLE batches(
    run TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE, id TEXT NOT NULL,
    fingerprint TEXT NOT NULL, received INTEGER NOT NULL, PRIMARY KEY(run,id)
  );
  CREATE TABLE events(
    ordinal INTEGER PRIMARY KEY AUTOINCREMENT, run TEXT NOT NULL, batch TEXT NOT NULL,
    role TEXT NOT NULL, sequence INTEGER NOT NULL, content TEXT NOT NULL,
    fingerprint TEXT NOT NULL, received INTEGER NOT NULL,
    charge INTEGER NOT NULL CHECK(charge>=2*length(CAST(content AS BLOB))+4096),
    UNIQUE(run,role,sequence),
    FOREIGN KEY(run,batch) REFERENCES batches(run,id) ON DELETE CASCADE,
    CHECK(json_extract(content,'$.run_id')=run AND json_extract(content,'$.process_role')=role
      AND json_extract(content,'$.sequence')=sequence)
  );
  CREATE UNIQUE INDEX event_phase ON events(run,role,json_extract(content,'$.action_id'),json_extract(content,'$.name'))
    WHERE json_extract(content,'$.name') IN ('ui.input.observed','ui.action.started','ui.action.ended','ui.result.committed');
  CREATE INDEX event_age ON events(received,ordinal);
  CREATE INDEX event_run ON events(run,ordinal);
  CREATE INDEX event_origin ON events(run,batch);
  CREATE TABLE counters(name TEXT PRIMARY KEY, value INTEGER NOT NULL);
  CREATE TRIGGER run_conflict BEFORE INSERT ON runs
    WHEN EXISTS(SELECT 1 FROM runs WHERE id=new.id AND definition<>new.definition)
    BEGIN SELECT RAISE(ABORT,'run_conflict'); END;
  CREATE TRIGGER batch_conflict BEFORE INSERT ON batches
    WHEN EXISTS(SELECT 1 FROM batches WHERE run=new.run AND id=new.id AND fingerprint<>new.fingerprint)
    BEGIN SELECT RAISE(ABORT,'batch_conflict'); END;
  CREATE TRIGGER sequence_conflict BEFORE INSERT ON events
    WHEN EXISTS(SELECT 1 FROM events WHERE run=new.run AND role=new.role AND sequence=new.sequence AND fingerprint<>new.fingerprint)
    BEGIN SELECT RAISE(ABORT,'sequence_conflict'); END;
`;

export const catalog = (db: Database) =>
  JSON.stringify(
    db
      .query(
        "SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name",
      )
      .all(),
  );

export function recognizes(db: Database, expected: string) {
  return (
    db.query<{ application_id: number }, []>("PRAGMA application_id").get()
      ?.application_id === applicationId &&
    db.query<{ user_version: number }, []>("PRAGMA user_version").get()
      ?.user_version === schemaVersion &&
    catalog(db) === expected
  );
}
