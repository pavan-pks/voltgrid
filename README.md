# VoltGrid — Real-Time EV Fleet Telemetry & Charging Dispatch

Built for the Configure 2026 Mobility Hackathon using Condense, Apache Kafka, FastAPI, React, and MapLibre GL JS.

## Setup
1. Copy `.env.example` to `.env` and set your Kafka credentials (`KAFKA_BOOTSTRAP`, `KAFKA_USERNAME`, `KAFKA_PASSWORD`). Never commit `.env` or secrets to Git.
2. Ensure all Kafka topics and consumer groups use the `loner_` prefix (`loner_ev_telemetry`, `loner_ev_enriched`, `loner_ev_alerts`, `loner_ev_commands`).
3. Run the simulator, Condense pipeline, backend API, and frontend dev server as documented in `ARCHITECTURE.md`

## Asset Attribution & Licensing
- **3D EV Delivery Van Model (`frontend/public/models/ev_van.glb`)**: Premade `CesiumMilkTruck.glb` sample model from the [Khronos Group glTF-Sample-Models](https://github.com/KhronosGroup/glTF-Sample-Models/tree/master/2.0/CesiumMilkTruck) repository, licensed under CC-BY-4.0 / Apache-2.0.
- **Street Routing**: Turn-by-turn road geometries via the [OSRM](https://project-osrm.org/) open-source routing engine and OpenStreetMap contributors.
- **Map Tiles**: Carto Voyager GL basemap style.