# VoltGrid Design Specification (Swiss Modernism — peak)

## Aesthetic Direction
- Swiss International Typographic Style at its peak: strict grid, flat surfaces, hairline structure (1px `line` rules), massive tight-tracked grotesque headlines, and extreme typographic hierarchy. Müller-Brockmann discipline — the layout is the design.
- Monochrome chrome. Color exists ONLY where it encodes meaning: route segments (contract values) and semantic status (`ok`/`warn`/`bad`). No accent chroma — selection and active states are pure ink.
- Anti-slop rules, absolute: zero gradients, zero drop shadows, zero glassmorphism/backdrop-blur, zero rounded pills, zero decorative badges, zero emojis, zero pulsing or glow, zero marketing prose. Corners are 2px everywhere. Buttons are flat ink or hairline outline.
- Light and dark mode, both first-class. The theme is driven by CSS custom properties (`--canvas`, `--surface`, `--line`, `--ink`, ...) exposed to Tailwind as semantic utilities (`bg-surface`, `text-ink`, `border-line`). Components must never hardcode hex colors.
- Plain, predictable language and controls: text labels over icons-only chrome, obvious affordances, no novelty interactions.

## Theme Tokens
| Token | Light | Dark | Role |
| --- | --- | --- | --- |
| `canvas` | `#F4F4F1` | `#101010` | App canvas |
| `surface` | `#FFFFFF` | `#181818` | Elevated panels |
| `surface-2` | `#EBEBE7` | `#202020` | Subtle secondary surface / hover |
| `line` | `#E0E0DA` | `#2E2E2C` | Hairline borders |
| `line-strong` | `#C7C7C0` | `#454540` | Emphasised hairlines |
| `ink` | `#141412` | `#F2F2F0` | Primary text (also selection/active accent) |
| `ink-2` | `#5C5C56` | `#A6A6A0` | Secondary text |
| `ink-3` | `#9C9C94` | `#6E6E68` | Muted labels |
| `ok` / `warn` / `bad` | `#16A34A` / `#D97706` / `#DC2626` | `#4ADE80` / `#FBBF24` / `#F87171` | Semantic status — the only chroma |

Route polyline colors are contract values delivered by the backend and stay fixed in both themes:
reachable `#2563EB`, shortfall `#94A3B8`, charger detour `#D97706`, continuation `#16A34A`.

## Typography
- Display / UI / Labels: `Inter` (neo-grotesque), headlines very large and very tight (`38–56px`, tracking `-0.04em` to `-0.045em`).
- Micro-labels: JetBrains Mono, uppercase, `10px`, `0.12em`–`0.18em` letter-spacing, muted ink.
- Telemetry / Coordinates / Counters: `JetBrains Mono` with `font-variant-numeric: tabular-nums` so numbers never shift horizontally during 1 Hz updates.

## Spatial Layout
- Top bar (`48px`): brand wordmark, section nav (text tabs with a `2px` accent underline when active), a compact mono status strip, plain action buttons, and a light/dark toggle.
- Left panel (`268px`): fleet rows (not cards) with a left selection bar, status dot + text, slim SoC bar, and tabular key numbers.
- Center canvas: full-height MapLibre GL JS Bengaluru map (Carto Voyager in light mode, Carto Dark Matter in dark mode), `45°` pitched, with a Three.js vehicle overlay.
- Route visibility rule: route polylines stay hidden for unselected vehicles. Selecting a vehicle flies the map (`450–600ms`) and renders only that vehicle's segments.
- Right inspector (`340px`): status line, range-vs-trip summary, ranked charging hub rows, one clear primary action, and a collapsible details table.

## Shape & Motion
- Border radius `4px` for controls and panels; `9999px` only for dots and progress bars.
- Micro-interactions under `200ms` using `color`/`opacity` transitions only.
- Camera focus via `map.flyTo` over `~450–600ms`.
- Restrained `2s` pulse on critical status indicators only.

## Theming Mechanics
- `index.html` applies the stored/system theme before first paint (no flash).
- Theme state lives in `src/lib/theme.ts` (`useTheme`), persisted to `localStorage` under `voltgrid-theme`, defaulting to `prefers-color-scheme`.
- Map marker/overlay DOM chips reference CSS variables so they follow the active theme; the basemap restyle re-initializes the map on theme change.
