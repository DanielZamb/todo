/**
 * The encoded size a Diagnostics snapshot may reach: 49,152 bytes for the
 * compact snapshot every client polls, 65,536 for the one `?detail=true` asks
 * for. Candidate 15 `diagnostic-budget.ts:8-9`.
 */
export const diagnosticsBudgetBytes = 49_152;
export const diagnosticsDetailBudgetBytes = 65_536;

const encoder = new TextEncoder();

/**
 * The size a value is held to: its JSON as pretty text with a closing newline.
 * The wire is compact JSON, which is smaller, so a value inside the budget here
 * is inside it there.
 */
export const diagnosticEncodedBytes = (value: unknown) =>
  encoder.encode(JSON.stringify(value, null, 2)).length + 1;
