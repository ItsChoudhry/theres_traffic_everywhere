# Deploying There's Traffic Everywhere on a VPS

Runs **Rust server + SQLite + React/Three.js/WASM PWA** behind **Nginx Proxy Manager** on a shared `proxy` Docker network. Uses the prebuilt `~100 MB` image from GitHub Actions (`ghcr.io/itschoudhry/theres_traffic_everywhere:latest`).

## 1. On the VPS

Make sure Nginx Proxy Manager is already running (so the `proxy` Docker network exists), then:

```bash
git clone https://github.com/ItsChoudhry/theres_traffic_everywhere.git traffic-everywhere
cd traffic-everywhere
docker compose pull && docker compose up -d
```

In Nginx Proxy Manager (**Hosts → Proxy Hosts → Add Proxy Host**):
- **Domain Names:** `your-traffic.duckdns.org`
- **Scheme:** `http`
- **Forward Hostname / IP:** `traffic-app`
- **Forward Port:** `8080`
- **SSL tab:** Request a new SSL Certificate + Force SSL → Save

*(Note: set the `ghcr.io` package visibility to **Public** under **GitHub → Packages** for keyless pulls — or run `docker login ghcr.io` on the VPS for a private package.)*

Verify it's live:
```bash
curl -s https://your-domain.com/api/v1/health
```

## 2. How Players Save Progress
1. Open the game and go to **Settings → Save Progress**.
2. Type a **name** and a **PIN** (4+ digits/chars) and tap **Create Account** (existing local progress is saved right away).
3. If they ever clear cookies or open the game on a tablet/new phone, they just tap **Settings → Save Progress**, enter their same name and PIN, and tap **Sign In** — all cleared levels and grades come right back from SQLite.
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
