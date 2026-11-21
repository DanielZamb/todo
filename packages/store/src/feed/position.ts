import { Schema } from "effect";
import {
  generationOf,
  type PublicPosition,
  readPublicPosition,
} from "../sqlite/generation.ts";
import type { ReadLease } from "../sqlite/transactions.ts";

export type FeedPosition = {
  readonly generation: number;
  readonly through: PublicPosition;
  readonly legacy: {
    readonly seq: number;
    readonly restore_seq: number;
  };
};

const decode = Schema.decodeUnknownSync(
  Schema.Struct({
    committed: Schema.Int,
    current: Schema.Int,
    restore: Schema.NullOr(Schema.Int),
  }),
);

export function readFeedPosition(lease: ReadLease): FeedPosition {
  const [row] = lease.all(`SELECT
    coalesce((SELECT seq FROM op_log WHERE outcome = 'committed' ORDER BY seq DESC LIMIT 1), 0) AS committed,
    coalesce((SELECT max(seq) FROM op_log), 0) AS current,
    (SELECT seq FROM op_log WHERE profile IS NULL AND actor = 'snapshot-restore'
     AND outcome = 'committed' AND json_extract(event, '$.kind') = 'DatabaseRestored'
     ORDER BY seq DESC LIMIT 1) AS restore`);
  const { committed, current, restore } = decode(row);
  return {
    generation: generationOf(lease),
    through: readPublicPosition(lease, committed),
    legacy: { seq: current, restore_seq: restore ?? current },
  };
}
