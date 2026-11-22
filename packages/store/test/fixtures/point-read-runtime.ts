import { loadPackagedEngine } from "@todo/store";
import {
  createV4,
  eventTime,
  getHistory,
  home,
  insertEvent,
  instant,
  path,
  raw,
  useStore,
  work,
} from "./point-read-data.ts";
import { mixedHistory } from "./point-read-history.ts";
import { purgeGuardScenario, purgeScenario } from "./point-read-purge.ts";
import { purgeLegacySeriesScenario } from "./point-read-purge-series.ts";
import { pressureScenario, refusalScenario } from "./point-read-refusal.ts";
import { showScenario } from "./point-read-show.ts";

if (!path) throw new Error("Expected scratch database path");
loadPackagedEngine();
switch (process.argv[2]) {
  case "legacy-annotation":
    createV4();
    raw((db) => {
      const reminder = {
        ...eventTime,
        kind: "ReminderFired",
        task_id: "A",
        due_at: instant,
        task_version: 2,
        title: "Historical reminder",
        annotation: { imported: true },
      };
      insertEvent(db, reminder, work);
      insertEvent(db, { ...reminder, task_version: "malformed" }, home);
    });
    console.log(
      JSON.stringify(await useStore((store) => getHistory(store, ["A"]))),
    );
    break;
  case "show":
    console.log(JSON.stringify(await showScenario()));
    break;
  case "purge":
    console.log(JSON.stringify(await purgeScenario()));
    break;
  case "purge-seed":
    console.log(JSON.stringify(await purgeScenario(true)));
    break;
  case "purge-guard":
    console.log(JSON.stringify(await purgeGuardScenario()));
    break;
  case "purge-legacy-series":
    console.log(JSON.stringify(await purgeLegacySeriesScenario()));
    break;
  case "mixed":
    console.log(JSON.stringify(await mixedHistory()));
    break;
  case "refusal":
    console.log(JSON.stringify(await refusalScenario()));
    break;
  case "pressure":
    console.log(JSON.stringify(await pressureScenario()));
    break;
  default:
    throw new Error("Unknown point read scenario");
}
