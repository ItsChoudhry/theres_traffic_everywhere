# There's Traffic Everywhere

A little 3D crowd-matching parking-jam puzzle game I built for my wife and her friends to play.

<p align="center">
  <img src="docs/screenshots/menu.png" alt="Main Menu" width="30%" />
  &nbsp;
  <img src="docs/screenshots/gameplay.gif" alt="Gameplay demo — South Asia Level 7" width="30%" />
  &nbsp;
  <img src="docs/screenshots/east-asia.png" alt="East Asia — Level 35" width="30%" />
</p>

<p align="center">
  <img src="docs/screenshots/desktop-america.png" alt="America — Level 120" width="94%" />
</p>

## What's in it

- **300 levels + procedural endless mode (`Lv 301+`)** cycling through 6 regions (East Asia, South Asia, Middle East, Africa, Latin America, America) with custom Blender `.glb` vehicles, scenery, ground art, 10 loop track shapes, and 28 base silhouettes + symmetry/cutout variants (plus procedural silhouette masks in Endless & Daily), lazy-loaded per level.
- **Daily Challenge & Daily Board** — one shared procedural puzzle per day (UTC-seeded in Rust/WASM), 1 try only, with mid-game resume and a private Daily Leaderboard ordered by first to clear (showing grade, run time, and finish clock time).
- **Shareable Victory Cards** — generates an image-only `1080×1350` PNG card for any cleared level or Daily (showing grade, time, moves, and Daily finish rank, with no invite links) that opens your phone's native share sheet for WhatsApp, Snapchat, or Stories.
- **Solver-checked puzzles & live timer** — every campaign, daily, and endless level is verified solvable without boosters, with a live pause/resume HUD timer, `A+` / `A` / `B` / `C` grades based on extra bays unlocked, plus Undo, Shuffle, and an off-thread Hint button.
- **12 colors & progressive mechanics (all introduced by Lv 120)** — mystery `?` cars, disappearing & wide multi-lane mega-tunnel garages (clearing once their final car enters a bay), boulder-locked bays, frozen vehicles, VIP limos, countdown ambulances, boom gates, golden chained convoys, 180° spin-on-park `↻` cars, two-step locked pull-pins, 2-layer underground lift platforms, smoke fog clouds, boulder-smashing bulldozers, 24-seat red fire trucks, and orange rope tethers (tying a locked vehicle to 2–3 surrounding anchor cars).
- **Synthesized regional audio** — Web Audio synth (no audio files) with a different scale, instrument feel, and bay drum per region.
- **Works on any screen** — fills the viewport on phones, tablets, and desktops, with an offline PWA service worker.
- **Optional save sync** — tiny Rust + SQLite backend (`crates/bus-server`) so players can sign in with a Name + PIN, keep progress across devices, and appear on the Daily Board.

## Architecture

```text
Browser / Phone / Tablet (PWA)
  ├── React + TypeScript UI + Three.js 3D Scene + Web Audio Synth
  ├── Puzzle Engine (crates/bus-engine -> WebAssembly, runs locally)
  └── Local Cache (localStorage + sw.js offline cache)
            │
            │  HTTPS (optional, same-origin HttpOnly cookie)
            ▼
Caddy (Docker reverse proxy — automatic Let's Encrypt HTTPS + HTTP/3)
            │
            ▼
bus-server (crates/bus-server — single Rust Axum binary on port 8080)
  ├── Serves static web/dist/ bundle (when STATIC_DIR is set)
  └── Serves /api/v1/* (Name + PIN auth, monotonic progress merge & Daily Board)
            │
            ▼
SQLite (traffic.db — single file in a persistent Docker volume)
```

| Path | Purpose |
|---|---|
| `crates/bus-engine/` | Rust simulation, 2D OBB geometry, validator, solver, and endless/daily generators (native + WASM). |
| `crates/bus-server/` | Optional Axum + bundled SQLite API and static SPA host (`bus-server reset-pin <name> <new-pin>` CLI included). |
| `web/` | React + Vite + Three.js frontend, Web Audio synth, persistence layer, service worker, and `.glb` models. |
| `levels/` | 300 validated campaign level JSON files + lightweight `manifest.json` for lazy loading. |
| `scripts/` | Python shaped-level & 300-level campaign generators (`gen_shaped_levels.py`, `generate_campaign.py`). |
| `docs/LEVEL_DESIGN_PLAYBOOK.md` | Design rubric, mechanic debut schedule, and silhouette reference. |
| `assets/blender/` | Blender 5.3 asset-generation scripts. |
| `.github/workflows/ci.yml` | Runs tests/builds and pushes the `linux/amd64` Docker image to `ghcr.io` on push to `main`. |
| `docs/deploy-vps.md` | Short VPS deploy, backup, and PIN-reset notes. |

## Self-Hosting

Since gameplay runs in the browser via WebAssembly, the server only serves static files and tiny JSON saves — prebuilt image from GitHub Actions.

```bash
git clone https://github.com/ItsChoudhry/theres_traffic_everywhere.git traffic-everywhere
cd traffic-everywhere
cp .env.example .env   # set DOMAIN
docker compose pull && docker compose up -d
```

`.env` and `data/` are excluded from git and Docker, so your config and SQLite database stay strictly on your server. See [docs/deploy-vps.md](docs/deploy-vps.md) for the rest of the setup, updates, and PIN resets.

## Running Locally

Needs Rust (`1.93+` + `wasm32-unknown-unknown`), `wasm-bindgen-cli@0.2.130`, and Node (`22+`).

```bash
# Build WASM bindings
npm --prefix web run build:wasm

# Frontend only (saves to localStorage)
npm --prefix web run dev -- --host

# Full server version (Name + PIN save sync at http://localhost:8080)
VITE_SYNC_ENABLED=true npm --prefix web run build
cargo build --release -p bus-server
STATIC_DIR=web/dist ./target/release/bus-server
```

```bash
# Tests
cargo test -p bus-engine --release --offline
cargo test -p bus-server --offline
npm --prefix web test
```
