# Deploying There's Traffic Everywhere on a VPS

Single-command self-hosting (**Rust server + SQLite + React/Three.js/WASM PWA + Caddy auto-HTTPS**). Runs comfortably on a **$4–$6/mo Droplet** (512 MB–1 GB RAM) using the prebuilt `~100 MB` image from GitHub Actions.

## 1. On the VPS
Point a domain `A` record at your VPS IP (ports **80** and **443** open), install Docker (`curl -fsSL https://get.docker.com | sh`), then:

```bash
git clone https://github.com/ItsChoudhry/theres_traffic_everywhere.git traffic-everywhere
cd traffic-everywhere
cp .env.example .env
```

Edit `.env` (must be **lowercase** for `APP_IMAGE`):
```env
DOMAIN=your-domain.com
APP_IMAGE=ghcr.io/itschoudhry/theres_traffic_everywhere:latest
```

Pull and start:
```bash
docker compose pull && docker compose up -d
```

*(Note: after your first push to `main` finishes in GitHub Actions, set the `ghcr.io` package visibility to **Public** under **GitHub → Packages** if you want keyless pulls — or run `docker login ghcr.io` on the VPS for a private package. If you prefer building locally on a 2 GB+ / ARM64 VPS instead of pulling, omit `APP_IMAGE` and run `docker compose up -d --build`.)*

Verify it's live:
```bash
curl -s https://your-domain.com/api/v1/health
```

## 2. How Players Save Progress
1. Open the game and go to **Settings → Save Progress**.
2. Type a **name** and a **PIN** (4+ digits/chars) and tap **Create Account** (existing local progress is saved right away).
3. If they ever clear cookies or open the game on a tablet/new phone, they just tap **Settings → Save Progress**, enter their same name and PIN, and tap **Sign In** — all cleared levels, grades, and daily streaks come right back from SQLite.
4. Once signed in, players can update their own PIN anytime via **Settings → Save Progress → Change PIN**.

### Resetting a Forgotten PIN
```bash
docker compose exec app /app/bus-server reset-pin Sarah 1234
```
They can then sign in with `1234` and change it back to their own PIN in Settings.

## 3. Updates & Backups
- **Update (after pushing to `main` and CI finishes):**
  ```bash
  docker compose pull && docker compose up -d
  ```
  *(The SQLite database lives in the `bus_data` Docker volume and is preserved.)*
- **Backup DB:**
  ```bash
  docker compose exec app cp /data/traffic.db /data/traffic-backup.db
  docker compose cp app:/data/traffic-backup.db ./traffic-backup-$(date +%F).db
  ```
