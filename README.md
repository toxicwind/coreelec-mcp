<div align="center">

# 🎬 coreelec-mcp

**Universal Model Context Protocol (MCP) server for CoreELEC, LibreELEC, and Kodi.**  
*Search, binge TV shows, resolve debrid sources with zero UI clicks, seek, and stream live audio/video diagnostics over Kodi JSON-RPC.*

[![GitHub](https://img.shields.io/badge/github-toxicwind%2Fcoreelec--mcp-181717.svg?style=for-the-badge&logo=github&logoColor=white)](https://github.com/toxicwind/coreelec-mcp)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue?style=for-the-badge)](LICENSE)
[![Bun](https://img.shields.io/badge/bun-1.4.4-black?style=for-the-badge&logo=bun)](https://bun.sh)
[![MCP](https://img.shields.io/badge/protocol-MCP%20v1.0-orange?style=for-the-badge)](https://modelcontextprotocol.io)
[![Tests](https://img.shields.io/badge/tests-7%20passed-brightgreen?style=for-the-badge)](tests/)

</div>

---

## 🏗️ Architecture

```
                   ┌──────────────────────────────────────────────┐
                   │    MCP Clients (Claude, Cursor, Tau, Kappa)  │
                   └──────────────────────┬───────────────────────┘
                                          │ stdio / MCP Gateway
                                          ▼
                   ┌──────────────────────────────────────────────┐
                   │                 coreelec-mcp                 │
                   │  • 1-call TV binge router (play-next, seek)  │
                   │  • Autoplay enforcer & sources window solver │
                   │  • Trakt local cache auditor & semantic kNN  │
                   └──────┬───────────────────────────────┬───────┘
                          │                               │
             HTTP / JSON-RPC (:8080)             SSH / stdio (ARM box)
                          │                               │
                          ▼                               ▼
  ┌───────────────────────────────────┐       ┌────────────────────────┐
  │      CoreELEC / Kodi 21 Omega     │       │   ffs-coreelec-mcp     │
  │  • Redlight debrid scraper engine │       │   • Python3 BM25 search│
  │  • Hardware HDMI audio bitstream  │       │   • AST code inspector │
  │    (Dolby Atmos / DTS-HD MA)      │       └────────────────────────┘
  └───────────────────────────────────┘
```

---

## ⚡ Quick Install

`coreelec-mcp` is an open stdio server. It runs anywhere Bun or Node is installed and connects across your LAN to any CoreELEC, LibreELEC, or Kodi instance.

### 1. Claude Desktop

Add to `~/Library/Application Support/Claude/claude_desktop_config.json` (macOS) or `%APPDATA%\Claude\claude_desktop_config.json` (Windows):

```json
{
  "mcpServers": {
    "coreelec": {
      "command": "bun",
      "args": ["run", "/path/to/coreelec-mcp/server.ts"],
      "env": {
        "CORELEC_HOST": "10.0.0.246",
        "CORELEC_RPC_PORT": "8080"
      }
    }
  }
}
```

### 2. Cursor / Windsurf

Add to `.cursor/mcp.json` or your global MCP settings:

```json
{
  "mcpServers": {
    "coreelec": {
      "command": "bun",
      "args": ["run", "/path/to/coreelec-mcp/server.ts"]
    }
  }
}
```

### 3. Tau Coding Agent

Add to `~/.tau/agent/mcp.json`:

```json
{
  "mcpServers": {
    "coreelec": {
      "command": "bun",
      "args": ["run", "/home/toxic/pens/geode/products/coreelec-mcp/server.ts"],
      "enabled": true
    }
  }
}
```

### 4. Kappa TUI

Add to `~/.config/kappa/kappa.jsonc`:

```jsonc
{
  "mcp": {
    "servers": {
      "coreelec": {
        "command": "bun",
        "args": ["run", "/home/toxic/pens/geode/products/coreelec-mcp/server.ts"]
      }
    }
  }
}
```

### 5. Thresher / mcpproxy Gateway

Add to `mcp_config.json`:

```json
{
  "name": "coreelec-mcp",
  "protocol": "stdio",
  "command": "bun",
  "args": ["/path/to/coreelec-mcp/server.ts"],
  "enabled": true
}
```

---

## 🛠️ Complete Tool Catalog

All tools accept an optional `host` argument (defaults to `10.0.0.246`).

### 📺 1-Call Playback & Binging (`media.ts`)

| Tool | Signature | Description |
|---|---|---|
| `play-next` | `(show?: str)` | **Binge TV**: auto-detects last played episode on the box, handles season rollover, resolves source with `autoplay`, and starts playback without UI lockup. |
| `play-previous` | `(show?: str, seekPercentage?: num=0)` | **Rewind**: plays the previous episode with optional seek point (`0` = beginning, `25` = 25% in). |
| `play-tmdb` | `(tmdbId: str, season: int, episode: int)` | **Direct ID play**: bypasses search history completely (`tmdb_id=97&season=4&episode=19`). |
| `play-movie` | `(name: str)` | **1-call movie**: searches TMDB, picks best match, resolves source, and plays. |
| `play` | `(show: str, season: int, episode: int)` | Resolve a show episode by name and play. |
| `synopsis` | `(show?: str, season?: int, episode?: int)` | **Instant plot overview**: returns title, air date, overview, and rating from TMDB API. |
| `seek` | `(percentage?: num, minutes?: int, seconds?: int)` | Jump active playback to any percentage (`0-100`) or timestamp (`HH:MM:SS`). |
| `search-show` | `(query: str)` | Search TV shows by name (returns TMDB IDs & season directories). |
| `search-movie` | `(query: str)` | Search movies by name (returns TMDB IDs & direct movie URLs). |
| `play-file` | `(file: str)` | Play an already-resolved file URL directly. |
| `seasons` | `(tmdbId: str)` | List season folders for a show. |
| `episodes` | `(tmdbId: str, season: int)` | List episode titles, numbers, and playback URLs for a season. |
| `discover` | `(category: str)` | Discover movies or shows by category (`trending`, `popular`, etc.). |

### 🩺 Live Diagnostics (`diag.ts`)

| Tool | Signature | Description |
|---|---|---|
| `playback-status` | `()` | Live player state: position, total time, percentage, speed, and audio/video stream codecs. |
| `box-health` | `()` | Box load, memory usage, and CPU temperature via SSH. |

### 🔍 Box Filesystem & Code Intelligence (`boxsearch.ts`)

| Tool | Signature | Description |
|---|---|---|
| `box-search` | `(query: str, root?: str)` | BM25 fuzzy search over the CoreELEC filesystem (runs natively in Python on device). |
| `box-grep` | `(pattern: str, root?: str)` | Regex and literal grep across on-box files. |
| `box-ast` | `(pattern: str, root?: str)` | Python AST symbol search across on-box Kodi addons. |

### 📊 Trakt & Watch History (`trakt.ts`)

| Tool | Signature | Description |
|---|---|---|
| `coreelec-recent-played` | `(limit?: int)` | **Local Ground Truth**: Reads Kodi library (`MyVideos131`) + Redlight `traktcache` directly from the box's SQLite DBs. |
| `trakt-history` | `(show?: str, limit?: int)` | Server-side Trakt watch history. |
| `trakt-last-played` | `()` | Latest watched episode/movie from Trakt cloud. |
| `trakt-audit` | `()` | Detects duplicate scrobbles and phantom unbacked events between the box and Trakt. |
| `trakt-semantic-search` | `(query: str)` | Natural language search over show overviews (e.g. *"three guys date the same girl"*). Qdrant vector store (`:25133`). |
| `trakt-index-rebuild` | `(limit?: int)` | Rebuilds and embeds Trakt descriptions into Qdrant. |

---

## 🔗 Redlight & Kodi Deeplink Specification

Redlight operates over Kodi's internal plugin protocol (`plugin://plugin.video.redlight/?...`).

### 1. Verified Route Matrix

| Target | Mode & Action Query | Output Format |
|---|---|---|
| **TV Search** | `mode=build_tvshow_list&action=tmdb_tv_search&query=<q>` | `build_season_list&tmdb_id=<id>` |
| **Seasons** | `mode=build_season_list&tmdb_id=<id>` | `build_episode_list&tmdb_id=<id>&season=<n>` |
| **Episodes** | `mode=build_episode_list&tmdb_id=<id>&season=<n>` | `playback.media&media_type=episode&...` |
| **TV Playback** | `mode=playback.media&media_type=episode&tmdb_id=<id>&season=<n>&episode=<m>&autoplay=true` | Direct video stream |
| **Movie Search** | `mode=build_movie_list&action=tmdb_movies_search&query=<q>` | `playback.media&media_type=movie&...` |
| **Movie Playback** | `mode=playback.media&media_type=movie&tmdb_id=<id>&autoplay=true` | Direct video stream |

### 2. Autoplay & Window Handling (`sources_results.xml`)

- **Why `autoplay=true` is required:** Redlight's resolver defaults to opening the GUI source dialog (`sources_results.xml`, window IDs `13007` and `13013`). Without `&autoplay=true`, Kodi will hang on the picker waiting for manual remote input.
- **Autonomous Resolution:** `coreelec-mcp` monitors `XBMC.GetInfoBooleans("Window.IsVisible(sources_results.xml)")` and automatically dispatches `Input.Select` via JSON-RPC once sources populate.

### 3. Direct JSON-RPC Invocation Examples

```bash
# Direct Playback: The Drew Carey Show S04E19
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

# Seek to 25%
curl -s -X POST http://10.0.0.246:8080/jsonrpc \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","method":"Player.Seek","params":{"playerid":1,"value":{"percentage":25}},"id":1}'
```

---

## 🔊 Audio Chain (Atmos & DTS-HD MA)

Verified audio configuration for HDMI passthrough (e.g. Marantz AVR):
- `audiodevice`: `ALSA:hdmi:CARD=AMLAUGESOUND,DEV=0`
- `stereoupmix`: `false` (prevents artificial center/LFE generation)
- `passthrough`: `true` with bitstream mode enabled (`IEC958_mode_raw=2` in `/sys/class/amhdmitx/amhdmitx0/config`).
- Bitstream pass-through verified for **DTS-HD Master Audio** and **Dolby TrueHD / Atmos**.

---

## 🧪 Testing

Run the full deterministic test suite with Bun:

```bash
bun test
```

All 7 playback and Trakt contracts pass against mock Kodi RPCs and real captured fixtures.

---

## 📄 License

MIT © [toxicwind](https://github.com/toxicwind)
