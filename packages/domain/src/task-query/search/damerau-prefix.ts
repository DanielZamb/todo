import type { TaskSearchWork } from "./work.ts";

export function prefixMatcher(
  query: string,
  budget: number,
  work: TaskSearchWork,
) {
  const source = Array.from(query);
  const width = 2 * budget + 1;
  const rows = budget + 2;
  const infinity = budget + 1;
  const matrix = new Uint8Array(rows * width);
  const get = (row: number, column: number) =>
    row < 0 || column < 0 || Math.abs(row - column) > budget
      ? infinity
      : (matrix[(row % rows) * width + column - row + budget] ?? infinity);
  const set = (row: number, column: number, distance: number) => {
    matrix[(row % rows) * width + column - row + budget] = Math.min(
      infinity,
      distance,
    );
  };
  return (value: string): boolean => {
    if (value.startsWith(query)) return true;
    if (budget === 0 || value.length < source.length - budget) return false;
    const target: string[] = [];
    for (const character of value) {
      target.push(character);
      if (target.length === source.length + budget) break;
    }
    if (target.length < source.length - budget) return false;
    matrix.fill(infinity);
    for (let column = 0; column <= Math.min(target.length, budget); column++)
      set(0, column, column);
    const seen = new Map<string, number>();
    for (let row = 1; row <= source.length; row++) {
      const character = source[row - 1];
      const first = Math.max(1, row - budget);
      const last = Math.min(target.length, row + budget);
      const offset = (row % rows) * width;
      matrix.fill(infinity, offset, offset + width);
      if (row <= budget) set(row, 0, row);
      let lastMatch = 0;
      for (
        let column = Math.max(1, first - budget - 1);
        column < first;
        column++
      )
        if (target[column - 1] === character) lastMatch = column;
      let minimum = infinity;
      for (let column = first; column <= last; column++) {
        work.damerauCells++;
        const other = target[column - 1] ?? "";
        const previousRow = seen.get(other) ?? 0;
        const previousColumn = lastMatch;
        const cost = character === other ? 0 : 1;
        if (cost === 0) lastMatch = column;
        const transposition =
          previousRow > 0 && previousColumn > 0 && row - previousRow <= budget
            ? get(previousRow - 1, previousColumn - 1) +
              (row - previousRow) +
              (column - previousColumn) -
              1
            : infinity;
        const distance = Math.min(
          get(row - 1, column - 1) + cost,
          get(row, column - 1) + 1,
          get(row - 1, column) + 1,
          transposition,
        );
        set(row, column, distance);
        minimum = Math.min(minimum, distance);
      }
      if (character !== undefined) seen.set(character, row);
      if (minimum > budget) return false;
    }
    for (
      let length = Math.max(1, source.length - budget);
      length <= target.length;
      length++
    )
      if (get(source.length, length) <= budget) return true;
    return false;
  };
}
