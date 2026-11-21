const taskSearchWorkLimits = {
  budget: 5_000_000,
  evaluationWeight: { numerator: 1, denominator: 10 },
} as const;
const searchTooBroadMessage =
  "Search is too broad. Narrow the search with a Project, Tag or Status filter, use fewer or shorter words, or quote a phrase.";
export class SearchTooBroad extends Error {
  readonly _tag = "SearchTooBroad";
  readonly code = "search_too_broad";
  constructor(readonly work: number) {
    super(searchTooBroadMessage);
  }
}
export class TaskSearchWork {
  preparedUnits = 0;
  damerauCells = 0;
  clauseVisits = 0;
  constructor(readonly limit: number = taskSearchWorkLimits.budget) {}
  get units() {
    const { numerator, denominator } = taskSearchWorkLimits.evaluationWeight;
    return (
      (this.preparedUnits * denominator +
        (this.damerauCells + this.clauseVisits) * numerator) /
      denominator
    );
  }
  check() {
    const { numerator, denominator } = taskSearchWorkLimits.evaluationWeight;
    if (
      this.preparedUnits * denominator +
        (this.damerauCells + this.clauseVisits) * numerator >
      this.limit * denominator
    )
      throw new SearchTooBroad(this.units);
  }
}
