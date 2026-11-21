import type { TaskQueryRow } from "@todo/client-core";
import { Fragment } from "react";

type Match = NonNullable<TaskQueryRow["search_matches"]>[number];

export function MatchText({
  text,
  field,
  matches,
  startAt = 0,
}: {
  text: string;
  field: Match["field"];
  matches: TaskQueryRow["search_matches"];
  startAt?: number;
}) {
  let offset = startAt;
  const parts = matches
    ?.filter((range) => range.field === field)
    .map(({ start, end }) => {
      const prefix = text.slice(offset, start);
      offset = end;
      return (
        <Fragment key={start}>
          {prefix}
          <mark className="task-search-match">{text.slice(start, end)}</mark>
        </Fragment>
      );
    });
  return (
    <>
      {parts}
      {text.slice(offset)}
    </>
  );
}

const words = new Intl.Segmenter("und", { granularity: "word" });

export function DescriptionMatch({
  task: { description, search_matches: matches },
}: {
  task: TaskQueryRow;
}) {
  if (!description || matches?.some(({ field }) => field === "title"))
    return null;
  const first = matches?.find(({ field }) => field === "description");
  if (!first) return null;
  let start = first.start;
  for (const part of words.segment(description)) {
    if (part.index > first.start) break;
    if (part.isWordLike && part.index >= first.start - 28) {
      start = part.index;
      break;
    }
  }
  return (
    <span className="task-search-excerpt">
      {start > 0 && "…"}
      <MatchText
        text={description}
        field="description"
        matches={matches}
        startAt={start}
      />
    </span>
  );
}
