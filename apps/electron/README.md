# Todo Desktop

Build the packaged renderer, main and preload with `pnpm --filter @todo/electron build`.
Main loads the renderer from local files. The renderer uses the trusted
`window.todo` bridge for native window sizing, the clipboard and the
client-core HTTP adapter.

`Shell` provides the Planning views, Settings, appearance and the Compact
navigation menu. Its optional Profile and Planning view content inputs let a
client supply authorized state and actions. Pass server-derived counts as
received. Use `TaskIdentity` for the complete Task id and copy control, and
`HiddenValue` for a descriptor whose value requires disclosure. Pass one
`createClientProfiler` instance to the shell and its Task identity controls
when a diagnostics recorder is active.

See [M4-4](../../docs/units/M4-4.md) for the protected Electron replay and
capture procedure. The production build uses `index.html` and contains
no proof fixture.
