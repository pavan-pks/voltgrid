# VoltGrid Design Specification (Swiss Minimal)

## Aesthetic Direction
- Minimal, Swiss/International-Typographic-Style operational console: strong grid, flat surfaces, hairline structure, tight typographic hierarchy, and one accent color.
- Light and dark mode, both first-class. The theme is driven by CSS custom properties (`--canvas`, `--surface`, `--ink`, ...) exposed to Tailwind as semantic utilities (`bg-surface`, `text-ink`, `border-line`). Components must never hardcode hex colors.
- Anti-slop rules: zero drop shadows, zero glassmorphism/backdrop-blur, zero gradients, zero decorative pill badges, zero emojis anywhere in UI copy or labels.
- Plain, predictable language and controls: text labels over icons-only chrome, obvious affordances, no novelty interactions.

## Theme Tokens
| Token | Light | Dark | Role |
| --- | --- | --- | --- |
| `canvas` | `#F6F6F4` | `#101013` | App canvas |
| `surface` | `#FFFFFF` | `#18181C` | Elevated panels |
| `surface-2` | `#EFEFEC` | `#212126` | Subtle secondary surface / hover |
| `line` | `#E2E2DE` | `#2C2C33` | Hairline borders |
| `ink` | `#141416` | `#F0F0F2` | Primary text |
| `ink-2` | `#55555D` | `#A8A8B1` | Secondary text |
| `ink-3` | `#8B8B93` | `#75757F` | Muted labels |
| `accent` | `#2563EB` | `#7AA5FF` | Single accent (links, selection, focus) |
| `ok` / `warn` / `bad` | `#16A34A` / `#D97706` / `#DC2626` | `#4ADE80` / `#FBBF24` / `#F87171` | Semantic status |

Route polyline colors are contract values delivered by the backend and stay fixed in both themes:
reachable `#2563EB`, shortfall `#94A3B8`, charger detour `#D97706`, continuation `#16A34A`.

## Typography
- Display / UI / Labels: `Plus Jakarta Sans`, headings with tight tracking (`-0.02em` to `-0.03em`).
- Micro-labels: uppercase, `10–11px`, `0.08em`–`0.12em` letter-spacing, muted ink.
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
