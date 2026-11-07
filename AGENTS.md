# AGENTS.md — coreelec-mcp (fleet primitive)

> **What this is**: the estate's first-class control plane for the CoreELEC
> box (10.0.0.246, S905X3, Kodi 21.3 Omega). It is a **fleet primitive** —
> any agent (tau/kappa) that needs to search, binge, or play on the box routes
> through this product, never raw SSH JSON-RPC guessing.

## Non-negotiable

1. **Play via `play-tmdb` / `playByTmdb`, never hand-built URLs.**
   `playByTmdb` injects `autoplay=true` into the resolver URL. Without it,
   redlight opens the sources picker (window 13007) and hangs headless
   ("Control 2000 ... can't focus"). Hand-built `Player.Open` URLs that omit
   `autoplay=true` are the #1 bug this product exists to prevent.

2. **The correct TMDB id matters.** A wrong `tmdb_id` resolves to a different
   show (e.g. `31147` = "I-Techie", NOT The Drew Carey Show which is `97`).
   Wrong id → `metadata.tvshow_meta()` returns 0 seasons → scrapers get
   `season='None'` → `int('None')` crash → endless loading. Always resolve the
   real TMDB id via search before playing.

3. **Port SSOT is 25270, not 8080.** Box JSON-RPC HTTP moved to **25270**
   (2026-11-05) to sit in the estate 25xxx range and avoid low-range conflicts
   (slyguy proxy 8095, etc.). Default lives in `src/kodi.ts` +
   `pens/estate/devices/coreelec/.env`. Never hardcode 8080.

4. **Audio sink must be ALSA, not PulseAudio.** CoreELEC runs pulseaudio
   system-wide; kodi's `ValidateOutputDevices` can migrate the output device
   to `PULSE:Default` even with `--audio-backend=alsa`. PulseAudio resamples to
   PCM and cannot bitstream-passthrough → `ActiveAE - large audio sync error`
   → AVR can't lock. Fix: `systemctl stop/disable pulseaudio`; kodi then opens
   `CAESinkALSA hdmi:CARD=AMLAUGESOUND,DEV=0`.

5. **Single kodi.bin instance.** A stale second kodi.bin holds ports (slyguy
   proxy 8095, 1060) → fresh kodi's bind fails → `Address already in use` →
   Python `PyList_New()` SIGSEGV → crash. After any restart, verify exactly 1
   kodi.bin and that 8095/25270 are owned by the live one.

## Verified playback contract (2026-11-05)

- `bun bin/coreelec-mcp.ts play-tmdb 97 6 15` → plays Drew Carey S06E15
  "Drew's in a Coma (2)" via aiostreams, autoplay injected, ~33s total.
- Zero `ActiveAE sync error` after pulseaudio disabled.
- External scrapers (SNOWFLAKE/KONTRAST/KNABEN/LIMETORRENTS) patched:
  `int(data.get('season') or 0)` — no more `int('None')` crash on scrape.

## Box facts (verified)

- OS: CoreELEC 21.3-Omega (LibreELEC derivative), Amlogic-ng.arm, kernel 4.9.269.
- armhf userland: aarch64/x64 bun and FFS will NOT execute on the box. Use the
  pure-python `ffs-coreelec-mcp` (remote/) for on-box search.
- HDMI out → Marantz AVR (EDID "marantz-AVR"). Audio passthrough target.
- SSH: `root:coreelec@10.0.0.246`. JSON-RPC: `http://10.0.0.246:25270/jsonrpc`.

## Files

- `bin/coreelec-mcp.ts` — CLI entrypoint (play-tmdb, search, seasons, episodes).
- `src/kodi.ts` — JSON-RPC client, `playByTmdb`, `withAutoplay`, port default.
- `src/trakt.ts` — trakt history/audit.
- `src/semsearch.ts` — semantic search over trakt.
- `remote/ffs-coreelec-mcp.py` — pure-python stdio MCP for on-box search.
- `remote/coreelec-media.py` / `coreelec-server.py` — box-side helpers.

## Config SSOT

`pens/estate/devices/coreelec/.env` — `CORELEC_HOST`, `CORELEC_RPC_PORT=25270`,
`CORELEC_RPC_URL`. `.env.example` is the blanked reference. Keep in sync.

## Fluid moving substrate (the box's plugin code is OURS — ALL of it)

**hestia + the CoreELEC box + the box's live plugin source are a fluid,
owned, moving substrate — not an immutable consumer.** Every layer between
"the user wants a movie on the TV" and "it is playing" — and every addon that
serves it — is first-class estate code and may be edited directly and
permanently, then reloaded:

1. **ALL box plugins are directly editable — all of them.** Their python
   lives under `/storage/.kodi/addons/*/resources/` (`plugin.video.eternal` →
   `modules/sources.py`, `service.py`, every scraper/debrid/stream addon it
   drives). We own them all — sudo root via
   `ssh root:coreelec@10.0.0.246`. A defect in ANY of them is OUR defect to
   fix in place (e.g. the autoplay→picker fall-through that hangs source
   selection), never a "third-party block".
2. **The entire `/storage/.kodi` tree is a moving substrate.** Addons,
   settings, caches, databases — all owned by us, all mutable at source, all
   subject to the same "fix at root, never work around" rule.
3. **pkgs are a runtime, not a wall.** Correcting box-side behaviour is a
   normal code change: edit the addon python, let Kodi reload, verify. Do not
   re-route around the box (raw RPC blind-fires) when the fix belongs in the
   plugin source.
4. **hestia is the hearth over this substrate.** It owns the durable run
   stores / evals / approvals / replay that make box-side changes repeatable
   and recoverable, keeping the fire (playback) alive across restarts.
5. **Every fix lands in real files and survives restart — on the BOX and in
   the product repo.** No monkeypatching, no runtime-only hacks. Mirror a
   box-side plugin fix back into this product's docs/source when it changes
   the contract (src/kodi.ts play routes mirror Eternal's autoplay).

This is why this AGENTS.md says "never raw SSH JSON-RPC guessing": guessing at
`Player.Open` URLs bypasses the box-source substrate we own. When the box
behaves wrong, change the substrate — do not work around it half-sight.