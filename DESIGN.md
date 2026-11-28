# VoltGrid Design Specification (Archival Index)

## Aesthetic Direction
- High-craft light-mode operational console inspired by Linear, Stripe, and Condense.
- Anti-slop rules: Zero drop shadows, zero glassmorphism/backdrop-blur, zero gradients, zero emojis anywhere in UI copy or labels.
- Clean `1px` structural hairlines (`#E2E8F0`) and `6px` border radius across cards, panels, and buttons.

## Color Tokens
- App canvas: `#F8FAFC`
- Elevated surface / panels: `#FFFFFF`
- Subtle secondary surface: `#F1F5F9`
- Hairline border: `#E2E8F0`
- Primary ink: `#0F172A`
- Secondary ink: `#475569`
- Muted ink: `#64748B`
- Reachable route segment: `#2563EB`
- Unreachable shortfall segment: `#94A3B8`
- Charger detour segment: `#D97706`
- Post-charge continuation segment: `#16A34A`
- Status semantic accents: `#16A34A` (Healthy/Charging), `#D97706` (Watch/Rerouting), `#DC2626` (Critical)

## Typography
- Display / UI / Labels: `Plus Jakarta Sans`, tight heading tracking (`-0.02em`).
- Telemetry / Coordinates / Counters: `JetBrains Mono` with `font-variant-numeric: tabular-nums` so numbers never shift horizontally during 1 Hz updates.

## Spatial Layout & Progressive Disclosure
- Top bar (`48px` height): VoltGrid brand mark, Bengaluru fleet live status pill, active alert counter, and Simulation Controls trigger.
- Left panel (`280px` width): Fleet Roster (`EV_041`–`EV_045`) showing asset ID, `fleet_state` badge, SoC %, pack temp, and remaining km.
- Center canvas: Full-height `45°` pitched 2.5D MapLibre GL JS view of Bengaluru with subtle white 3D building extrusions and miniature top-down EV icons interpolated smoothly at 60 FPS via `requestAnimationFrame`.
- Route visibility rule: Route polylines remain hidden for unselected vehicles. Selecting a vehicle flies the map smoothly (`450ms`) and renders only that vehicle's reachable blue segment, grey shortfall segment, and (when watch/critical/rerouting) amber charger detour plus green continuation.
- Right inspector (`340px` width): Selected vehicle BMS telemetry, coolant delta, range vs. remaining km breakdown, alert explanation, and **Approve Charger Reroute** action button.

## Motion Rules
- Micro-interactions and hover/state shifts under `200ms` using `transform` and `opacity`.
- Camera focus transitions via `map.flyTo` over `450ms`.
- Restrained `2s` border-ring pulse applied strictly to `CRITICAL` vehicles.