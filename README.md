# CamSoda Live — Nuvio & Stremio Addon

A self-hostable **Nuvio** (and **Stremio**) addon that exposes live public webcams from CamSoda using the standard Stremio Addon Protocol (`manifest.json`, `catalog`, `meta`, `stream`).

> **18+ Content Notice:** This addon declares `behaviorHints.adult: true` and only accesses publicly broadcast free rooms. It does not circumvent private/ticket/paid shows or Cloudflare/bot challenges.

## Why an Addon (not a Nuvio Plugin)?

- **Nuvio Plugins** (local JS scrapers) only resolve streams for existing TMDB movies/shows.
- **Nuvio Addons** (Stremio protocol HTTP services) provide custom live catalogs, search, room metadata, and live HLS playback across **Nuvio Mobile, Nuvio TV, Nuvio Desktop, Nuvio Smart TV (Tizen/webOS), and Stremio**.

## Features

- **Category Catalogs:** Female, Couples, Male, Trans, and All Live (`type: "tv"`, landscape 16:9 cards)
- **Region & Tag Filtering:** North America, Europe, Eastern Europe, Central / South America, Asia, plus HD, New, and popular tags
- **Live Room Search & Pagination:** Search by username, display name, room subject, or tags (plus direct exact-username lookup)
- **Dual HLS Delivery Modes:**
  - **Direct HLS** (`index.ll.m3u8` + `index.m3u8`) with `behaviorHints.proxyHeaders` (`User-Agent`, `Referer`, `Origin`) for Nuvio Mobile, Desktop, and Android TV
  - **Built-in HMAC-Signed HLS Proxy** (`/proxy/hls` & `/proxy/seg`) that injects required headers and rewrites playlists for Smart TVs (Samsung Tizen / LG webOS) and browser players
- **Interactive `/configure` UI:** Toggle categories, stream delivery mode, minimum viewers, and copy your personalized manifest URL
- **In-Flight Request Coalescing & TTL Caching:** Keeps live room lists fresh without hammering upstream endpoints

## Quick Start

### Option 1: Local Node.js (Recommended — Home / Residential Network)

> **Hosting Note:** CamSoda places Cloudflare bot challenges on many cloud datacenter IPs. Running this addon on a home PC, Mac, NAS, or Raspberry Pi on your local Wi-Fi avoids datacenter IP blocks.

```bash
npm install
npm start
```

Open `http://<YOUR_LAN_IP>:7000/configure` in a browser (for example, `http://192.168.1.50:7000/configure`), pick your categories/options, and copy the generated manifest URL.

### Option 2: Docker Compose

```bash
docker compose up -d --build
```

### Installing in Nuvio

1. Open **Nuvio** on your phone, TV, or desktop.
2. Go to **Settings → Addons → Add Addon**.
3. Paste your manifest URL (e.g. `http://192.168.1.50:7000/manifest.json` or the custom URL from `/configure`).
4. Select **Install Addon**.

To access outside your home network, you can expose port `7000` over Tailscale, WireGuard, or a Cloudflare Tunnel (`cloudflared tunnel --url http://127.0.0.1:7000`). The server automatically detects `X-Forwarded-Proto` and `X-Forwarded-Host` headers (or you can set `ADDON_URL`).

## Environment Variables

See [`.env.example`](.env.example) for all available options:

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `7000` | Port to listen on |
| `HOST` | `0.0.0.0` | Bind host (`0.0.0.0` for LAN access) |
| `ADDON_URL` | *(auto-detected)* | Public base URL override |
| `ENABLE_HLS_PROXY` | `true` | Enable `/proxy/hls` & `/proxy/seg` for Smart TV / Web playback |
| `PROXY_SIGNING_SECRET` | *(random per boot)* | HMAC secret for signing proxy URLs (set a fixed value if running multiple instances) |
| `CATALOG_CACHE_TTL_MS` | `45000` | Catalog cache TTL in ms |
| `STREAM_CACHE_TTL_MS` | `15000` | Stream token cache TTL in ms |
| `CAMSODA_COOKIE` | *(empty)* | Optional `Cookie` header |

## Running Tests

```bash
npm test
```
