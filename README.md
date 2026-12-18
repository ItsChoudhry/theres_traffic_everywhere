# There's Traffic Everywhere

A little 3D crowd-matching parking-jam puzzle game I built for my wife and her friends to play.

<p align="center">
  <img src="docs/screenshots/menu.png" alt="Main Menu" width="30%" />
  &nbsp;
  <img src="docs/screenshots/gameplay.gif" alt="Gameplay demo" width="30%" />
  &nbsp;
  <img src="docs/screenshots/south-asia.png" alt="South Asia — Level 7" width="30%" />
</p>

<p align="center">
  <img src="docs/screenshots/desktop-america.png" alt="America — Level 33" width="94%" />
</p>

## What's in it

- **100 levels + endless mode (`Lv 101+`)** cycling through 6 regions (East Asia, South Asia, Middle East, Africa, Latin America, America) with custom Blender `.glb` vehicles, scenery, ground art, and 10 loop track shapes.
- **Daily Challenge** — one shared puzzle per day (UTC-seeded in Rust/WASM), 1 try only, with mid-game resume.
- **Solver-checked puzzles** — every campaign level is solvable without boosters, with `A+` / `A` / `B` / `C` grades based on extra bays unlocked, plus Undo, Shuffle, and an off-thread Hint button.
- **Extra mechanics as you go** — mystery `?` cars, disappearing garages, boulder-locked bays, frozen vehicles, VIP limos, countdown ambulances, and boom gates.
- **Synthesized regional audio** — Web Audio synth (no audio files) with a different scale, instrument feel, and bay drum per region.
- **Works on any screen** — fills the viewport on phones, tablets, and desktops, with an offline PWA service worker.
- **Optional save sync** — tiny Rust + SQLite backend (`crates/bus-server`) so players can sign in with a Name + PIN and keep their progress even if they clear cookies or switch devices.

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
  └── Serves /api/v1/* (Name + PIN auth & monotonic progress merge)
            │
            ▼
SQLite (traffic.db — single file in a persistent Docker volume)
```

| Path | Purpose |
|---|---|
| `crates/bus-engine/` | Rust simulation, 2D OBB geometry, validator, solver, and endless/daily generators (native + WASM). |
| `crates/bus-server/` | Optional Axum + bundled SQLite API and static SPA host (`bus-server reset-pin <name> <new-pin>` CLI included). |
| `web/` | React + Vite + Three.js frontend, Web Audio synth, persistence layer, service worker, and `.glb` models. |
| `levels/` | 100 validated campaign level JSON files. |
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
