# AGENTS.md — VoltGrid

## Project Overview
VoltGrid is a real-time EV fleet telemetry and charging-dispatch platform built for the Configure 2026 Mobility Hackathon (`EV_041`–`EV_045`, `Tata Nexon EV`, `40.5 kWh`) across Bengaluru corridors.
- Ingestion, enrichment, and routing run through Condense and Apache Kafka.
- Read `CONTRACTS.md`, `DESIGN.md`, and `ARCHITECTURE.md` before making structural changes.

## Kafka & Infrastructure Rules
- Broker: `20.219.168.118:9093`
- Auth: `SASL_PLAINTEXT`, `SCRAM-SHA-512`, username `loner`, password loaded from `os.getenv("KAFKA_PASSWORD")`.
- Prefix rule: Every topic and consumer `group.id` must use `loner_` (e.g., `loner_EVTest`, `loner_ev_telemetry`, `loner_ev_enriched`, `loner_ev_alerts`, `loner_ev_commands`).
- Never attempt client-side topic creation (`loner` lacks `CREATE` ACL).
- Never hardcode secrets, tokens, or passwords in code or commit `.env` files.
- Keep Condense connector count strictly within the 10-connector workspace limit.

## Code & UI Standards
- Follow `DESIGN.md` strictly: Swiss modernism at its peak — flat monochrome surfaces, 1px hairline grid, 2px radii, zero shadows/gradients/glass, color only for semantic status and route segments. First-class light and dark mode driven by CSS custom-property design tokens exposed as Tailwind semantic utilities. Never hardcode hex colors in components. No emojis in UI.
- Anti-slop rules: zero drop shadows, zero glassmorphism, zero gradients, zero decorative pill badges, zero emojis in UI copy or code comments/logs.
- Use `Plus Jakarta Sans` for UI text and `JetBrains Mono` with `font-variant-numeric: tabular-nums` for telemetry numbers. Uppercase micro-labels use `0.08em`+ tracking.
- Keep route polylines hidden until a vehicle is selected; render reachable (`#2563EB`), shortfall (`#94A3B8`), charger detour (`#D97706`), and continuation (`#16A34A`) cleanly (fixed contract colors in both themes).
- Normalize/guard Bengaluru coordinates (`lat: 12.80..13.20`, `lon: 77.45..77.80`) so out-of-range test messages never break map rendering.

## Testing & Repo Hygiene
- Put repeatable verification tests under `tests/` and avoid leaving uncleaned temporary scripts in the repo root.
- Keep code modular, typed, and free of placeholder stubs.