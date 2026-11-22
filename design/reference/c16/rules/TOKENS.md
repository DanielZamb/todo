# Semantic tokens

Names are shared roles for Electron CSS and SwiftUI named colors. Each foreground belongs to the surface in the same row.

## Electron, round 3 (shadcn preset `b4P8o4x1N`)

Electron adopted the preset on 2026-11-17: style `base-rhea`, base color mauve, green primary, Geist and Geist Mono, inverted menus, `--radius: 0.45rem`. `apps/electron/src/index.css` is the source. Roles the preset does not define keep their names and use the same palette.

| Role | Light | Dark | Use |
|---|---|---|---|
| `background` / `foreground` | `oklch(1 0 0)` / `oklch(0.145 0.008 326)` | `oklch(0.145 0.008 326)` / `oklch(0.985 0 0)` | Task pane and dialogs |
| `card` | `oklch(1 0 0)` | `oklch(0.212 0.019 322.12)` | Detail panel |
| `sidebar` | `oklch(0.985 0 0)` | `oklch(0.175 0.012 324)` | Navigation surface |
| `primary` / `primary-foreground` | `oklch(0.527 0.154 150.069)` / `oklch(0.982 0.018 155.826)` | `oklch(0.448 0.119 151.328)` / same | Commit action, selected icon |
| `primary-active` | `oklch(0.448 0.119 151.328)` | `oklch(0.393 0.095 152.535)` | Pressed primary |
| `muted` / `muted-foreground` | `oklch(0.96 0.003 325.6)` / `oklch(0.542 0.034 322.5)` | `oklch(0.263 0.024 320.12)` / `oklch(0.711 0.019 323.02)` | Hover fill, metadata |
| `selection` | `oklch(0.955 0.012 150)` | `oklch(0.24 0.03 152)` | Selected task row |
| `search-highlight` | `oklch(0.925 0.075 152)` | `oklch(0.393 0.095 152.535)` | Matched words |
| `destructive` | `oklch(0.577 0.245 27.325)` | `oklch(0.704 0.191 22.216)` | P1, overdue, delete |
| `warning` | `oklch(0.555 0.163 48.998)` | `oklch(0.828 0.189 84.429)` | P2, blocked, offline |
| `link` | `oklch(0.527 0.154 150.069)` | `oklch(0.792 0.209 151.711)` | Link buttons, readable on dark |
| `border` / `input` | `oklch(0.922 0.005 325.62)` | `oklch(1 0 0 / 10%)` / `oklch(1 0 0 / 15%)` | Hairlines and filled fields |
| `ring` | `oklch(0.711 0.019 323.02)` | `oklch(0.542 0.034 322.5)` | 2px focus outline, 2px offset |

Radius scale is `calc(var(--radius) * n)` with n = 0.6, 0.8, 1, 1.4, 1.8, 2.2, 2.6. Controls are 32px and the toolbar is 36px. Spacing steps are `--bound` 4, `--near` 8, `--group` 16, `--apart` 32 and `--region` 48 px; [DESIGN.md](DESIGN.md) gives their intent. Type: view title 32/38 700 at -0.035em, dialog title 20 to 22 700, panel title 15/22 650, body 14.5, metadata 12, eyebrow labels 11 650 uppercase at 0.08em.

`apps/electron/src/shell.css` derives these roles from the preset:

| Role | Light | Dark | Use |
|---|---|---|---|
| `--tint-primary` | primary 14% | primary 34% | Energy fill, selected cards, success notes |
| `--important` / `--important-text` | `--chart-3` / `--chart-4` | `--chart-2` / `--chart-1` | Importance: P1, due today, the importance ring, the longest chain |
| `--tint-important` | `--chart-3` 12% | `--chart-2` 22% | P1 pill, quick-add date and priority tokens, Most overdue callout |
| `--tint-danger` | destructive 12% | destructive 18% | Overdue pulse, rejected rows |
| `--tint-warning` | warning 14% | warning 16% | Unknown import fields, skipped months, dirty state halo |
| `--surface-sunk` | muted 72% on background | muted 60% on background | Wells on the page: filter focus tier |
| `--surface-well` | foreground 4.5% | foreground 7% | Wells inside dialogs and panels: rhythm, schema, Edit Tasks rows, Project rows |

Layout: `--row-height` 58px with 10px between rows, `--detail-width` 420px (the Edit Tasks panel is 460px, 560px in Form), `--sidebar-width` 256px. Row metadata items are 6px apart.

## D01 handoff v2 (macOS and diagrams)

Status: D01 handoff v2. Branch: `clients/d01-electron-design`. The macOS client and the architecture diagrams still use these values. Values are opaque sRGB. Native materials must preserve these text contrasts.

| Role | Light surface | Light foreground | Dark surface | Dark foreground | Use |
|---|---|---|---|---|---|
| `background` / `background-foreground` | `#F7F8F5` | `#161D19` | `#171D19` | `#F0F3EF` | Main canvas |
| `card` / `card-foreground` | `#FFFFFF` | `#161D19` | `#1D2620` | `#F0F3EF` | Task and editor panels |
| `popover` / `popover-foreground` | `#FFFFFF` | `#161D19` | `#242F27` | `#F0F3EF` | Quick add and menus |
| `primary` / `primary-foreground` | `#285D46` | `#FFFFFF` | `#A6D7B8` | `#122219` | Commit action |
| `secondary` / `secondary-foreground` | `#E8EDE7` | `#263C2F` | `#2C3B30` | `#E0EBDD` | Secondary action |
| `muted` / `muted-foreground` | `#EDF0EB` | `#546359` | `#253029` | `#AFBDB1` | Quiet bands and secondary text |
| `accent` / `accent-foreground` | `#E0EDE3` | `#244E37` | `#324B3A` | `#DBF1DF` | Selected view and hover |
| `selection` / `selection-foreground` | `#F3F7F3` | `#161D19` | `#222E25` | `#F0F3EF` | Selected task row tint, with a 2px primary leading bar |
| `destructive` / `destructive-foreground` | `#AF302D` | `#FFFFFF` | `#FFB4AA` | `#4E1716` | Error action |
| `success` / `success-foreground` | `#286341` | `#FFFFFF` | `#A6D7B8` | `#122219` | Accepted change |
| `warning` / `warning-foreground` | `#76550B` | `#FFFFFF` | `#EBCB83` | `#302405` | Conflict and offline notice |

`background-foreground` is named `foreground` in shadcn. All other pairs use the names above.

| Role | Light | Dark | Use |
|---|---|---|---|
| `border` | `#D7DED5` | `#405045` | Structural hairline, not a control boundary |
| `input` | `#7B897E` | `#82978A` | Visible field boundary |
| `ring` | `#285D46` | `#A6D7B8` | 2px focus outline, 2px offset |
| `search-highlight` | `#DDEFD8` | `#34583F` | Matched words; inherit the surrounding text foreground |
| `primary-active` | `#1D4935` | `#C1E7CE` | Pressed primary |
| `sidebar` / `sidebar-foreground` | background / foreground | background / foreground | Planning navigation |
| `sidebar-accent` / `sidebar-accent-foreground` | accent pair | accent pair | Selected navigation |
| `sidebar-primary` / `sidebar-primary-foreground` | primary pair | primary pair | Navigation action |
| `sidebar-border`, `sidebar-ring` | border, ring | border, ring | Sidebar edges and focus |
| `chart-1..5` | primary, warning, destructive, muted-foreground, foreground | same semantic roles | Reserved, no v1 charts |

## Type and geometry

| Token | Value | Use |
|---|---|---|
| `font-sans` | system-ui, -apple-system, sans-serif | SF Pro on macOS, system substitute elsewhere |
| `font-mono` | ui-monospace, SFMono-Regular, monospace | Version and shortcut metadata |
| `type-display` | 36/40px, 500, -0.025em | Design page title |
| `type-title` | 24/30px, 600, -0.02em | View title |
| `type-heading` | 16/24px, 600, 0 | Panel heading |
| `type-body` | 14/22px, 400, 0 | Task and form copy |
| `type-caption` | 12/18px, 400, 0 | Metadata |
| `type-code` | 12/18px, 400, 0, mono | Version and shortcuts |
| `space` | 4, 8, 12, 16, 24, 32, 48px | Base 4px. Controls 8px; row columns 8px; panels 24px; sections 48px |
| `radius` | 4, 6, 8, 12, 16, 9999px | Accents, menu rows, controls, panels, toast, badges |
| `control` | 32px default, 28px small, 36px large | Aligned buttons and fields |
| `elevation-flat` | none | Canvas and task rows |
| `elevation-soft` | 0 4px 16px rgb(22 29 25 / 0.10) | Menu and quick add |
| `elevation-dialog` | 0 16px 48px rgb(22 29 25 / 0.18) | Modal conflict resolution |
| `motion-fast` | 120ms ease-out | Hover and selection; disabled under reduced motion |

Status text always accompanies color. Due dates and scheduled dates are distinct fields. Use an IANA time zone next to any time. Native text may scale with Dynamic Type.

## Round 2 interaction roles

`priority-1` uses destructive, `priority-2` uses warning, and `priority-3` and `priority-4` use muted-foreground. Every priority displays P1, P2, P3 or P4 as text. Disabled action buttons use the secondary pair at full opacity. The selected task row uses the selection pair with a 2px primary leading bar. Rows are 42px tall. An optional description snippet adds a second line; metadata never adds a line.
