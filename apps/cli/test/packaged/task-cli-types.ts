export type Invocation = {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly value?: ReturnType<typeof JSON.parse>;
  readonly events: readonly ReturnType<typeof JSON.parse>[];
};

export type Invoke = (
  database: string,
  args: readonly string[],
  format?: string,
  input?: string,
) => Promise<Invocation>;
