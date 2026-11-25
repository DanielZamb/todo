import type { TaskQueryRow } from "@todo/client-core";
import { Fragment, type ReactNode } from "react";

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
  let offset = Math.max(0, Math.min(startAt, text.length));
  const parts: ReactNode[] = [];
  for (const range of matches ?? []) {
    if (range.field !== field) continue;
    const start = Math.max(offset, Math.min(range.start, text.length));
    const end = Math.max(start, Math.min(range.end, text.length));
    if (end <= start) continue;
    parts.push(
      <Fragment key={`${start}-${end}`}>
        {text.slice(offset, start)}
        <mark className="task-search-match">{text.slice(start, end)}</mark>
      </Fragment>,
    );
    offset = end;
  }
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
