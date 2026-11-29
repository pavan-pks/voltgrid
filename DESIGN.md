# VoltGrid Design Specification (Modern SaaS)

## Aesthetic Direction
- Modern SaaS product aesthetic — futuristic and polished like a top-tier developer product: soft depth, glassy chrome, gradient brand accents, generous radii, and strong typographic hierarchy. Think Linear / Vercel-grade polish applied to an operations console.
- Light and dark mode, both first-class. The theme is driven by CSS custom properties (`--canvas`, `--surface`, `--ink`, `--grad-brand`, `--shadow-*`, ...) exposed to Tailwind as semantic utilities (`bg-surface`, `text-ink`, `border-line`, `shadow-card`). Components must never hardcode hex colors.
- Depth system: `shadow-card` for panels and cards, `shadow-panel`/`shadow-lift` for floating elements, `shadow-glow` for primary actions. The top bar and floating chips use `vg-glass` (backdrop blur). Gradient usage is reserved for the brand mark, hero headline accents (`vg-gradient-text`), primary buttons (`vg-btn-primary`), and progress fills — never behind body text or as callout boxes.
- Anti-slop rules still hold: zero emojis anywhere in UI copy or labels, no pulsing/glowing status badges, no marketing prose in operational surfaces, no tinted callout boxes. Beauty comes from craft — spacing, type, depth, motion — not decoration.
- Plain, predictable language and controls: text labels over icons-only chrome, obvious affordances, no novelty interactions.

## Theme Tokens
| Token | Light | Dark | Role |
| --- | --- | --- | --- |
| `canvas` | `#F6F7FB` | `#0A0E1C` | App canvas |
| `surface` | `#FFFFFF` | `#11172B` | Elevated panels |
| `surface-2` | `#EEF1F7` | `#1A2239` | Subtle secondary surface / hover |
| `line` | `#E2E6F0` | `#26314F` | Hairline borders |
| `ink` | `#0E1526` | `#EDF1FB` | Primary text |
| `ink-2` | `#4B5872` | `#9FADC9` | Secondary text |
| `ink-3` | `#8C97AD` | `#6B7897` | Muted labels |
| `accent` | `#2563EB` | `#6EA3FF` | Primary accent (links, selection, focus) |
| `accent-2` | `#7C3AED` | `#A78BFA` | Gradient partner for brand accents |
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
