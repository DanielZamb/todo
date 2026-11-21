// Lowrance–Wagner recurrence with all prefix-pair distances retained. Find the
// previous matching positions directly instead of sharing the matcher's state.
export function unrestrictedDistance(
  source: readonly string[],
  target: readonly string[],
): number {
  const matrix = Array.from({ length: source.length + 1 }, (_, row) =>
    Array.from({ length: target.length + 1 }, (_, column) => row + column),
  );
  const distance = (row: number, column: number) =>
    matrix[row]?.[column] ?? Number.POSITIVE_INFINITY;

  for (const [i, from] of source.entries()) {
    const row = matrix[i + 1];
    if (!row) throw new Error("Missing matrix row");
    for (const [j, to] of target.entries()) {
      const previousSource = i === 0 ? -1 : source.lastIndexOf(to, i - 1);
      const previousTarget = j === 0 ? -1 : target.lastIndexOf(from, j - 1);
      const swap =
        previousSource < 0 || previousTarget < 0
          ? Number.POSITIVE_INFINITY
          : distance(previousSource, previousTarget) +
            (i - previousSource - 1) +
            1 +
            (j - previousTarget - 1);
      row[j + 1] = Math.min(
        distance(i, j) + Number(from !== to),
        distance(i + 1, j) + 1,
        distance(i, j + 1) + 1,
        swap,
      );
    }
  }
  return distance(source.length, target.length);
}

export function prefixDistances(source: string, candidate: string): number[] {
  const query = Array.from(source);
  const target = Array.from(candidate);
  return target.map((_, index) =>
    unrestrictedDistance(query, target.slice(0, index + 1)),
  );
}

export function wordsThrough(alphabet: readonly string[], length: number) {
  let layer = [""];
  const all = [...layer];
  for (let depth = 1; depth <= length; depth++) {
    layer = layer.flatMap((word) => alphabet.map((letter) => word + letter));
    all.push(...layer);
  }
  return all;
}

// Each edge is one edit, including a swap of adjacent positions. Intermediate
// strings may be longer than either endpoint.
export function distancesByEdits(
  source: string,
  alphabet: readonly string[],
  maxEdits: number,
): ReadonlyMap<string, number> {
  const distances = new Map([[source, 0]]);
  let layer = [source];
  for (let edits = 1; edits <= maxEdits; edits++) {
    const next: string[] = [];
    const visit = (word: string) => {
      if (distances.has(word)) return;
      distances.set(word, edits);
      next.push(word);
    };
    for (const word of layer) {
      const points = Array.from(word);
      for (let index = 0; index <= points.length; index++) {
        const before = points.slice(0, index).join("");
        const after = points.slice(index).join("");
        const rest = points.slice(index + 1).join("");
        for (const letter of alphabet) {
          visit(before + letter + after);
          if (index < points.length) visit(before + letter + rest);
        }
        if (index < points.length) visit(before + rest);
        const first = points[index];
        const second = points[index + 1];
        if (first !== undefined && second !== undefined)
          visit(before + second + first + points.slice(index + 2).join(""));
      }
    }
    layer = next;
  }
  return distances;
}
