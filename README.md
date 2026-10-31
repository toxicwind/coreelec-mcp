<div align="center">

# 🎬 coreelec-mcp

### MCP server for the CoreELEC / Kodi box — search, play, and diagnose media over Kodi JSON-RPC

[![License: MIT](https://img.shields.io/badge/license-MIT-blue?style=for-the-badge)](LICENSE)
[![Bun](https://img.shields.io/badge/bun-1.4.4-black?style=for-the-badge&logo=bun)](https://bun.sh)
[![MCP](https://img.shields.io/badge/MCP-server-orange?style=for-the-badge)](https://modelcontextprotocol.io)
[![estate](https://img.shields.io/badge/estate-geode-yellow?style=for-the-badge)](https://github.com/toxicwind/estate)

**Search movies/shows, start playback with one call, and read live player state — without touching a remote.**

</div>

---

## Why this exists

CoreELEC boxes (and the Kodi APK on Android TV) speak **Kodi JSON-RPC on `:8080`** — a rich, authenticated-optional API that drives search, playback, and diagnostics. But redlight's `playback.media` resolver is a *resolver*, not a direct play: it can reach into source-picker UI that hangs without a button press.

`coreelec-mcp` wraps that whole flow so an agent can:
- **search** for a movie/show by name (TMDB-backed)
- **play** it in one call — the server opens the resolver, auto-detects the source-picker window, and presses *Select* itself (no UI dependency)
- **diagnose** playback: active players, current stream codec, position, speed, health

The playback calls are **detached and kairos-shaped**: they return immediately (never block the tool budget on 20–70 s scraper resolve) while the box-side flow completes in the background.

---

## ✨ Features

- **One-call playback** — `play-movie` / `play` resolve + self-complete the source picker
- **Detached resolver** — no tool ever hangs on a scrape (kairos 4 s budget respected)
- **Live diagnostics** — `playback-status` reads stream codecs, `box-health` reads load/mem/temp via SSH
- **Read-only box search** — `box-search` / `box-grep` / `box-ast` over the ARM box's filesystem (pure-python3 stdio MCP on-device, ssh passthrough)
- **No UI dependency** — pure JSON-RPC; the picker is completed programmatically

---

## 📊 Architecture

```mermaid
flowchart LR
    A[tau / kappa] -->|MCP stdio| B[coreelec-mcp]
    B --> C[src/kodi.ts<br/>JSON-RPC client]
    C -->|Player.Open / Files.GetDirectory / Player.GetProperties| D[CoreELEC :8080]
    D --> E[redlight addon<br/>playback.media resolver]
    C -->|search-movie / play-movie / playback-status| F[tools/media.ts, diag.ts]
    G[src/tools/boxsearch.ts] -->|sshpass ssh| H[ARM box<br/>ffs-coreelec-mcp]
```

```
Claude → MCP stdio → server.ts → tools/{media,diag,boxsearch}.ts → kodi.ts → Kodi JSON-RPC :8080
```

---

## 🚀 Quick start

```bash
# install deps (Bun 1.4.4)
bun install

# typecheck + test
bun x tsc --noEmit && bun test

# run as MCP stdio server
bun server.ts
```

> **Requires Bun 1.4.4** (the estate standard). The CoreELEC box is reachable at `10.0.0.246:8080/jsonrpc` (no auth) and `root:coreelec` over SSH on the same host.

---

## 🔧 Tools

### Search & playback (`media.ts`)

| Tool | Description |
|------|-------------|
| `play-next` | **1-call TV binge**: auto-detects last played episode on the box (or requested show), handles season rollover, resolves source with `autoplay`, and starts playback |
| `play-previous` | **1-call rewind**: plays previous episode, optional `seekPercentage` (e.g. `0` for start, `25` for 25% in) |
| `play-tmdb` | Play directly by TMDB id (`tmdb_id=97&season=4&episode=19`) — bypasses any empty search-history stubs |
| `synopsis` | Full episode plot overview, original air date, and rating directly from TMDB API with working key |
| `seek` | Jump active playback to any percentage (`0-100`) or specific `time` (minutes/seconds) via Kodi JSON-RPC |
| `search-show` | Search TV shows by name (TMDB) |
| `search-movie` | Search movies by name (TMDB) |
| `play-movie` | Play a movie: resolve + self-complete picker, detached |
| `play` | Resolve a show's episode via `playback.media`, detached |
| `play-file` | Play an already-resolved file URL directly |
| `seasons` / `episodes` / `discover` | Browse a show's seasons/episodes, or discover |

### Diagnostics (`diag.ts`)

| Tool | Description |
|------|-------------|
| `playback-status` | Live player state: position, speed, current audio/video streams |
| `box-health` | Box load / memory / CPU temp via SSH |

### Box search (`boxsearch.ts`)

| Tool | Description |
|------|-------------|
| `box-search` | Fuzzy file search on the box (pure-python3 BM25) |
| `box-grep` | Grep box filesystem |
| `box-ast` | Structural AST search on box Python files |

### Trakt & watch history (`trakt.ts` — first-class, 2026-10-31)

| Tool | Description |
|------|-------------|
| `trakt-history` | Recent Trakt watch history (optional show filter, resolved via Trakt search) |
| `trakt-last-played` | Latest watched episode/movie from Trakt |
| `trakt-audit` | Cross-check Trakt history vs the box's redlight `traktcache`: duplicate scrobbles + phantom (unbacked) events |
| `coreelec-recent-played` | Recent plays FROM THE BOX: Kodi library (`MyVideos131` `files.lastPlayed`) + redlight `traktcache` watched/progress — local truth, kept separate from Trakt's server-side history |
| `trakt-semantic-search` | Semantic search over Trakt show descriptions — natural language like "three guys date the same girl". Estate Qdrant (`:25133`, collection `trakt_descriptions`) + embeddings via the router (`:25250`, `snowflake/arctic-embed-l`, dim 1536 — live-verified; nemotron-embed routes 400) |
| `trakt-index-rebuild` | Build/refresh the semantic index: Trakt popular + your history shows, overviews embedded and upserted (deterministic slug ids — re-ingest upserts, never duplicates). CLI: `bun bin/coreelec-mcp.ts index-trakt [n]` |

---

## 🔗 Redlight & Kodi Deeplink Specification

Redlight operates over Kodi's internal plugin protocol (`plugin://plugin.video.redlight/?...`). This section specifies the verified URL contracts, parameter flags, and direct RPC invocation patterns.

### 1. Verified Route Matrix

| Target | Mode & Action Query | Destination Object | Notes |
|---|---|---|---|
| **TV Search** | `mode=build_tvshow_list&action=tmdb_tv_search&query=<q>` | Season directories (`build_season_list`) | Real TMDB multi-show search (returns TMDb IDs directly) |
| **Seasons** | `mode=build_season_list&tmdb_id=<id>` | Episode directories (`build_episode_list`) | Lists seasons with season numbers |
| **Episodes** | `mode=build_episode_list&tmdb_id=<id>&season=<n>` | Episode items (`playback.media`) | Returns episode titles, numbers, and file URLs |
| **TV Playback** | `mode=playback.media&media_type=episode&tmdb_id=<id>&season=<n>&episode=<n>&autoplay=true` | Direct video stream | **Requires `autoplay=true`** to bypass source picker |
| **Movie Search** | `mode=build_movie_list&action=tmdb_movies_search&query=<q>` | Movie items (`playback.media`) | TMDB movie search with poster/fanart metadata |
| **Movie Playback** | `mode=playback.media&media_type=movie&tmdb_id=<id>&autoplay=true` | Direct video stream | Resolves debrid/torrent and launches player |

### 2. Autoplay & Window Handling (`sources_results.xml`)

- **Why `autoplay=true` is load-bearing:** Redlight's `playback.media` is a resolver that defaults to opening the GUI source dialog (`sources_results.xml`, window IDs `13007` and `13013`). Without `&autoplay=true`, Kodi will pause indefinitely on the picker waiting for user navigation.
- **Automatic Fallback:** If a stream requires manual selection, `coreelec-mcp` monitors `XBMC.GetInfoBooleans("Window.IsVisible(sources_results.xml)")` and dispatches `Input.Select` via JSON-RPC once the list populates.

### 3. Direct JSON-RPC Invocation

To open any deeplink directly from curl, scripts, or agent harnesses:

```bash
# Play Season 4 Episode 19 of The Drew Carey Show (TMDB 97)
curl -s -X POST http://10.0.0.246:8080/jsonrpc \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "method": "Player.Open",
    "params": {
      "item": {
        "file": "plugin://plugin.video.redlight/?mode=playback.media&media_type=episode&tmdb_id=97&season=4&episode=19&autoplay=true"
      }
    },
    "id": 1
  }'
```

---

## ⚙️ Config

- **Box host** — override per call with `host` (default `10.0.0.246`), or set
  `CORELEC_HOST` / `CORELEC_RPC_PORT` in the environment (SSOT: `pens/estate/devices/coreelec/.env`).
- **SSH** — `boxsearch` tools use `sshpass -p coreelec root@<host>`; the box is armhf (no bun/node), so on-box tools run as a pure-python3 stdio MCP reached through SSH passthrough.
- **Trakt credentials** — SSOT is the redlight addon's `settings.db` ON THE BOX
  (`databases/settings.db`: `trakt.client` / `trakt.secret` / `trakt.token` /
  `trakt.user` / `trakt.expires`), read over SSH on demand. `TRAKT_CLIENT_ID` /
  `TRAKT_CLIENT_SECRET` / `TRAKT_ACCESS_TOKEN` / `TRAKT_USER` env vars override
  (full set short-circuits the box; verified by `tests/trakt.test.ts`).
- **Semantic lane** — `SEMANTIC_EMBED_URL` (default router `:25250/v1/embeddings`),
  `SEMANTIC_EMBED_MODEL` (default `snowflake/arctic-embed-l`), `QDRANT_URL`
  (default `http://127.0.0.1:25133` — the estate qdrant-config.yaml port, NOT
  :6333), `QDRANT_COLLECTION` (default `trakt_descriptions`). Index seeded
  2026-10-31 with 108 show descriptions.

---

## 🧪 Testing

The playback contract is pinned TDD-style (`tests/playback.test.ts`, 5 tests):
- resolver URL carries `autoplay=true`
- the source-picker window (13007/13013) is detected and `Input.Select` is sent
- the response never blocks on the scrape (detached kick)

```bash
bun test
```

The Trakt contract is pinned against REAL captured fixtures
(`tests/trakt.test.ts`, 7 tests): The Drew Carey Show S4E16 is Trakt episode
**5463** ("Rats, Kate's Dating a Wrestler"), and the twice-scrobbled S4E17
duplicate (2026-10-31 01:53 + 02:13) audits to exactly one phantom.

---

## 🔒 Security & license

- Kodi JSON-RPC on `:8080` has **no auth** — this tooling assumes a trusted LAN. Never expose `:8080` beyond your network.
- **License:** MIT. Part of the estate (`pens/geode/products/coreelec-mcp`).

---

## 📦 Tooling source

Source lives in `pens/geode/products/coreelec-mcp/` (canonical). On-box tools
(`src/remote/*`) deploy to the CoreELEC box's `ffs-coreelec-mcp` pure-python3
server. Device facts and credentials live in `pens/estate/devices/coreelec/.env`
(gitignored).