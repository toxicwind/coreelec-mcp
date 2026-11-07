/**
 * coreelec-mcp — direct JSON-RPC client for CoreELEC / Kodi HTTP API.
 * Route chain from redlight addon source:
 *   build_tvshow_list → build_season_list → build_episode_list → Player.Open
 */

export const VERSION = "0.2.0"
// Box config SSOT: pens/estate/devices/coreelec/.env (CORELEC_HOST / CORELEC_RPC_PORT).
// Overridable per-call via KodiConfig. Falls back to box 246 defaults.
// Port remapped 2026-11-05 from 8080 -> 25270 (estate 25xxx range, avoids
// low-range conflicts with slyguy proxy 8095 / other box services).
const DEFAULT_HOST = process.env.CORELEC_HOST ?? "10.0.0.246"
const DEFAULT_PORT = parseInt(process.env.CORELEC_RPC_PORT ?? "25270", 10)

export interface KodiConfig {
  host?: string
  port?: number
  timeoutMs?: number
}

export interface ListItem {
  label: string
  file: string
  filetype: string
  type: string
  playcount?: number
  progress?: number
  art?: Record<string, string>
  info?: Record<string, string | number>
  season?: number
  episode?: number
  title?: string
  tmdb_id?: string
  imdb_id?: string
  year?: number
}

const _nextId = (() => { let n = 1; return () => n++ })()

export async function rpc<T>(
  method: string,
  params?: Record<string, unknown>,
  config?: KodiConfig,
): Promise<any> {
  const { host = DEFAULT_HOST, port = DEFAULT_PORT, timeoutMs = 8000 } = config ?? {}
  const body = JSON.stringify({ jsonrpc: "2.0", id: _nextId(), method, params })
  const signal = AbortSignal.timeout(timeoutMs)
  const res = await fetch(`http://${host}:${port}/jsonrpc`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    signal,
  })
  const data = await res.json() as any
  if (data.error) throw new Error(`Kodi RPC error ${data.error.code}: ${data.error.message}`)
  return data
}

/**
 * Run a shell command on the box via Kodi's JSON-RPC? No — Kodi has no shell
 * API. Use SSH (password coreelec per box config). Only for read-only probes.
 */
export async function sh(cmd: string, config?: KodiConfig & { sshPass?: string }): Promise<string> {
  const { host = DEFAULT_HOST, sshPass = "coreelec" } = config ?? {}
  const proc = Bun.spawn(["sshpass", "-p", sshPass, "ssh", "-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=/dev/null", `root@${host}`, cmd], {
    stdout: "pipe", stderr: "pipe",
  })
  return await new Response(proc.stdout).text()
}

export async function listDir(pluginPath: string, config?: KodiConfig): Promise<ListItem[]> {
  // Kodi's Files.GetDirectory rejects un-encoded '&'/'=' in the plugin query —
  // the WHOLE query must be URL-encoded as a single blob after the '?'.
  const encodedQuery = encodeURIComponent(pluginPath)
  const data = await rpc("Files.GetDirectory", { directory: `plugin://plugin.video.eternal/?${encodedQuery}`, media: "files" }, config)
  return ((data.result?.files ?? []) as Array<Record<string, unknown>>).map((f) => {
    // redlight items carry their routing params in the plugin URL, not in
    // Kodi's item details — season/episode/tmdb_id must be parsed out of it.
    const url = typeof f.file === "string" ? f.file : ""
    const q = new URLSearchParams(url.split("?", 2)[1] ?? "")
    const num = (k: string) => { const v = q.get(k); return v !== null && v !== "" ? Number(v) : undefined }
    const item: ListItem = {
      label: String(f.label ?? ""),
      file: url,
      filetype: String(f.filetype ?? ""),
      type: String(f.type ?? ""),
      playcount: typeof f.playcount === "number" ? f.playcount : undefined,
      season: num("season"),
      episode: num("episode"),
      tmdb_id: q.get("tmdb_id") ?? undefined,
    }
    return item
  })
}

export async function searchShow(name: string, config?: KodiConfig): Promise<ListItem[]> {
  // Real redlight TV search route: build_tvshow_list → tmdb_tv_search.
  // Verified live on CoreELEC 2026-10-31: returns build_season_list&tmdb_id items directly.
  return listDir(
    `mode=build_tvshow_list&action=tmdb_tv_search&query=${encodeURIComponent(name)}`,
    config,
  )
}

export async function searchMovie(name: string, config?: KodiConfig): Promise<ListItem[]> {
  // Real redlight movie search route: build_movie_list → tmdb_movies_search.
  // The keyword route (tmdb_keyword_movie) returns TMDB keyword *ids*, not
  // movies — a dead end for direct play (verified live 2026-10-30).
  return listDir(
    `mode=build_movie_list&action=tmdb_movies_search&query=${encodeURIComponent(name)}`,
    config,
  )
}

export async function seasons(tmdbId: string, config?: KodiConfig): Promise<ListItem[]> {
  return listDir(`mode=build_season_list&tmdb_id=${encodeURIComponent(tmdbId)}`, config)
}

export async function episodes(tmdbId: string, season: number, config?: KodiConfig): Promise<ListItem[]> {
  return listDir(`mode=build_episode_list&tmdb_id=${encodeURIComponent(tmdbId)}&season=${season}`, config)
}

export interface PollOptions {
  /** Total wall-clock budget for the completion loop (kairos-shaped; do not
   *  cart 90s hang budgets around). Default 30s. */
  pollSeconds?: number
  /** Delay between player/picker checks. Fast first check, then back off:
   *  grows 1s → 2s → 4s → capped. */
  intervalMs?: number
  /** Wait after the picker appears before Enter, letting sources populate. */
  settleMs?: number
}

/**
 * Fire the resolver play detached: Player.Open (client-side abort only —
 * Kodi keeps resolving after the fetch aborts) followed by pollPlayback's
 * picker self-completion. The tool response returns immediately (kairos 4s
 * budget; resolver scrapes take 20-70s) and the box-side flow completes
 * regardless of whether the MCP client disconnected.
 */
export function kickResolverPlay(file: string, config?: KodiConfig, poll?: PollOptions): void {
  void (async () => {
    try {
      const playing = await fireIdempotentPlay(file, config, poll)
      console.error(`[coreelec-mcp] resolver play ${playing ? "confirmed" : "UNCONFIRMED"}: ${file}`)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      console.error(`[coreelec-mcp] resolver play failed: ${msg}`)
    }
  })()
}

export async function play(file: string, config?: KodiConfig, poll?: PollOptions): Promise<{ playing: boolean }> {
  const res = await fireIdempotentPlay(file, config, poll)
  return { playing: res.playing }
}

/** Seek active player to a specific percentage (0.0 to 100.0) or time. */
export async function seek(value: number | { hours?: number; minutes?: number; seconds?: number }, config?: KodiConfig): Promise<unknown> {
  const players = await rpc("Player.GetActivePlayers", {}, config)
  const pid = players.result?.[0]?.playerid ?? 1
  const seekVal = typeof value === "number" ? { percentage: value } : { time: value }
  return rpc("Player.Seek", { playerid: pid, value: seekVal }, config)
}

/** Window ids of redlight's sources picker (sources_results.xml / skin dialog). */
const PICKER_WINDOW_IDS = [13007, 13013]

/** Raise pollSeconds default high enough to survive redlight's 15s resume
 *  countdown plus the scrape window. The SourcesPlayback resume prompt
 *  auto-resumes after 15s if left alone, but confirming it immediately (below)
 *  removes the wait and keeps the flow deterministic. */
export const RESUME_FALLBACK_SECONDS = 45

/** True when redlight's sources picker window is on screen. */
export async function pickerOpen(config?: KodiConfig): Promise<boolean> {
  const bools = await rpc(
    "XBMC.GetInfoBooleans",
    { booleans: ["Window.IsActive(sources_results.xml)", "Window.IsVisible(sources_results.xml)"] },
    config,
  ).catch(() => undefined)
  if (
    bools?.result?.["Window.IsActive(sources_results.xml)"] ||
    bools?.result?.["Window.IsVisible(sources_results.xml)"]
  ) {
    return true
  }
  const data = await rpc("GUI.GetProperties", { properties: ["currentwindow"] }, config)
  const id = data.result?.currentwindow?.id
  return typeof id === "number" && PICKER_WINDOW_IDS.includes(id)
}

/**
 * True when redlight's SourcesPlayback resume prompt is up. That dialog
 * (sources_playback.xml, the same window that shows the scraper progress /
 * resolver go) has three modes; only `window_mode == "resume"` presents the
 * Resume / Start Over / Cancel buttons. It auto-focuses the Resume button
 * (control 3010, verified in sources.py: enable_resume → setFocusId(3010)),
 * so a single Input.Select confirms "Resume 34%" and playback proceeds.
 */
export async function resumePromptOpen(config?: KodiConfig): Promise<boolean> {
  // The window is up and holding the input; if it were resolving we would
  // already have active players. Resume mode is the one that blocks waiting
  // on a human instead of playing.
  const active = await rpc(
    "XBMC.GetInfoBooleans",
    { booleans: ["Window.IsActive(sources_playback.xml)"] },
    config,
  ).catch(() => undefined)
  const windowActive = active?.result?.["Window.IsActive(sources_playback.xml)"] === true
  if (!windowActive) return false
  const gui = await rpc("GUI.GetProperties", { properties: ["currentwindow", "currentcontrol"] }, config).catch(() => undefined)
  // The resume dialog focuses the "Resume 34%" button (3010). The scraper /
  // resolver phases of the same window show progress controls instead.
  const label: unknown = gui?.result?.currentcontrol?.label
  return typeof label === "string" && /^Resume\s*\d/.test(label.trim())
}

/**
 * Redlight's scrape/resolve lock state (verified live 2026-10-31 against the
 * real sources.py). `get_sources()` sets `redlight.sources_busy` before
 * scraping and holds it until the scrape + resolve finish; `play_file()` takes
 * `redlight.resolve_busy` while resolving a picked source; `play_opening` is
 * held while Player.Open is starting. Any of these true means the box is
 * ALREADY working on a play — firing another `Player.Open` would hit
 * get_sources()'s "already running" guard, toast "Source search already
 * running.", abort, and never play (the exact loop observed live). So callers
 * must treat a busy box as "wait & complete the existing flow", never re-fire.
 */
export interface BoxBusy {
  sources: boolean
  resolve: boolean
  playOpening: boolean
  busy: boolean
}

export async function boxBusy(config?: KodiConfig): Promise<BoxBusy> {
  const props = {
    sources: "Window.Property(redlight.sources_busy)",
    resolve: "Window.Property(redlight.resolve_busy)",
    playOpening: "Window.Property(redlight.play_opening)",
  }
  const bools = await rpc("XBMC.GetInfoBooleans", { booleans: Object.values(props) }, config).catch(() => undefined)
  const res = bools?.result ?? {}
  const sources = res[props.sources] === true
  const resolve = res[props.resolve] === true
  const playOpening = res[props.playOpening] === true
  return {
    sources,
    resolve,
    playOpening,
    busy: sources || resolve || playOpening,
  }
}

/**
 * Poll for playback after a resolver play. `autoplay=true` does not always
 * fire — verified live 2026-10-30: the sources picker (13007) opened and hung
 * until Enter. Resume points add a second modal — redlight's SourcesPlayback
 * resume prompt ("Resume 34%" / "Start Over" / "Cancel", sources_playback.xml,
 * verified live 2026-10-31: playback stalled on it until a manual Enter). So
 * while polling, complete the selection ourselves: when either the picker or
 * the resume prompt is up, settle briefly, then Input.Select the focused
 * choice (top source, or Resume). Enters are capped so a persistent modal
 * can't spin the loop forever. If the box reports busy (scrape/resolve in
 * flight) but no modal and no player yet, KEEP WAITING — the flow is still
 * working and re-firing would hit the "already running" lock.
 */
export async function pollPlayback(config?: KodiConfig, poll: PollOptions = {}): Promise<boolean> {
  const {
    pollSeconds = RESUME_FALLBACK_SECONDS,
    intervalMs = 1000,
    settleMs = 2000,
  } = poll
  const deadline = Date.now() + pollSeconds * 1000
  let enters = 0
  let delay = intervalMs
  while (true) {
    if (await pickerOpen(config) || await resumePromptOpen(config)) {
      if (enters < 4) {
        // Let the resolver populate the source list (picker) or the countdown
        // mark Resume ready (resume prompt) before confirming.
        await new Promise((r) => setTimeout(r, settleMs))
        await rpc("Input.Select", {}, config)
        enters++
      }
    } else {
      const check = await rpc("Player.GetActivePlayers", {}, config)
      if (check.result?.length > 0) return true
    }
    if (Date.now() >= deadline) return false
    await new Promise((r) => setTimeout(r, delay))
    // Exponential backoff capped at 5s: first check lands fast, later ones
    // stay responsive without hammering the RPC endpoint.
    delay = Math.min(delay * 2, 5000)
  }
}

/**
 * Fire a resolver play only when the box is idle. If redlight is already
 * scraping/resolving (sources_busy / resolve_busy / play_opening true), a
 * second Player.Open is rejected by get_sources() with "Source search already
 * running." and aborts — so instead of re-firing, hand the existing flow to
 * pollPlayback, which completes its resume/source-select modal and waits for
 * playback. Returns true when we were able to start a fresh play.
 */
export async function fireIdempotentPlay(file: string, config?: KodiConfig, poll?: PollOptions): Promise<{ fired: boolean; playing: boolean }> {
  const busy = await boxBusy(config)
  if (busy.busy) {
    // In-flight scrape/resolve: don't re-fire. Just complete/wait it out.
    return { fired: false, playing: await pollPlayback(config, poll) }
  }
  await rpc("Player.Open", { item: { file } }, { ...config, timeoutMs: config?.timeoutMs ?? 15000 })
  return { fired: true, playing: await pollPlayback(config, poll) }
}

/**
 * Redlight's `mode=playback.media` route is a *resolver*, not a direct play:
 * without `autoplay=true` it opens the sources picker (window 13007,
 * sources_results.xml) and waits for a user pick instead of starting
 * playback. Inject `autoplay=true` so the box auto-selects the best cached
 * source and Player.Open actually starts the episode.
 */
export function withAutoplay(file: string): string {
  if (!file) return file
  try {
    const [base, query = ""] = file.split("?", 2)
    const params = new URLSearchParams(query)
    if (params.get("autoplay") !== "true") params.set("autoplay", "true")
    return `${base}?${params.toString()}`
  } catch {
    return `${file}${file.includes("?") ? "&" : "?"}autoplay=true`
  }
}

export async function playByShow(showName: string, season: number, episodeNum: number, config?: KodiConfig, poll: PollOptions = { intervalMs: 1000 }) {
  const shows = await searchShow(showName, config)
  if (shows.length === 0) throw new Error(`No show found: "${showName}"`)
  const show = shows[0]
  const match = show.file.match(/tmdb_id=([^&]+)/)
  if (!match) throw new Error(`No tmdb_id in: ${show.file}`)
  const eps = await episodes(match[1], season, config)
  const ep = eps.find((e) => e.episode === episodeNum)
  if (!ep) throw new Error(`No episode ${episodeNum} in season ${season} of "${show.label}"`)
  // TV episodes resolve through the same playback.media resolver as movies —
  // same picker hazard, same 20-70s scrape window. Detached — never block
  // the tool response on the resolver.
  const openedFile = withAutoplay(ep.file)
  const busy = await boxBusy(config)
  kickResolverPlay(openedFile, config, poll)
  return { started: true as const, file: ep.file, openedFile, showTitle: show.label, episodeTitle: ep.label, busy: busy.busy, busyDetail: busy }
}

/**
 * Play by TMDB id directly — search-history independent. The Hisense fork
 * (wizard.red.the, Kodi 13.5) returns a "[B]NEW SEARCH...[/B] →
 * search.get_key_id" stub when its search history is empty, and get_key_id
 * hangs on the on-screen keyboard (verified 2026-10-31) — so name-search
 * play can never work headless there. Direct tmdb_id routes work identically
 * on the box and the fork: build_episode_list → playback.media resolver.
 */
export async function playByTmdb(tmdbId: string, season: number, episodeNum: number, config?: KodiConfig, poll: PollOptions = { pollSeconds: 45, intervalMs: 1500 }) {
  const eps = await episodes(tmdbId, season, config)
  const ep = eps.find((e) => e.episode === episodeNum)
  if (!ep) throw new Error(`No episode ${episodeNum} in season ${season} for tmdb ${tmdbId}`)
  const openedFile = withAutoplay(ep.file)
  const busy = await boxBusy(config)
  kickResolverPlay(openedFile, config, poll)
  return { started: true as const, file: ep.file, openedFile, episodeTitle: ep.label, busy: busy.busy, busyDetail: busy }
}

export async function discoverShow(name: string, config?: KodiConfig) {
  const shows = await searchShow(name, config)
  if (shows.length === 0) throw new Error(`No show found: "${name}"`)
  const show = shows[0]
  const match = show.file.match(/tmdb_id=([^&]+)/)
  if (!match) throw new Error(`No tmdb_id: ${show.file}`)
  return { show, tmdbId: match[1], seasons: await seasons(match[1], config) }
}

/**
 * Play a movie by name: search → pick best match → resolver with autoplay.
 * playback.media for movies behaves like TV: without autoplay=true it opens
 * the source picker window instead of starting playback. The resolver can
 * take 20-70s to scrape sources, so the Player.Open wait is longer than TV.
 */
export async function playByMovie(movieName: string, config?: KodiConfig, poll: PollOptions = { intervalMs: 1000 }) {
  const movies = await searchMovie(movieName, config)
  if (movies.length === 0) throw new Error(`No movie found: "${movieName}"`)

  // Redlight search returns real movies alongside *collection* entries whose
  // file is `mode=open_movieset_choice&key_id=...` with NO tmdb_id. A collection
  // is not playable via playback.media — resolve a concrete tmdb_id entry:
  // 1. skip collections (no tmdb_id / external-movieset routes)
  // 2. prefer an exact title match (optionally with a `YYYY` year in the query)
  const yearMatch = movieName.match(/(19|20)\d{2}/)
  const year = yearMatch ? yearMatch[0] : undefined
  const title = movieName.replace(/\((19|20)\d{2}\)/, "").trim().toLowerCase()

  const concrete = movies.filter((m) => /tmdb_id=([^&]+)/.test(m.file))
  if (concrete.length === 0) {
    throw new Error(
      `No playable (tmdb_id-carrying) result for "${movieName}". Search returned only collections: ` +
        movies.map((m) => m.label).join(", "),
    )
  }

  let movie = year
    ? concrete.find((m) => /tmdb_id=([^&]+)/.test(m.file) && m.label.toLowerCase() === title) ??
      concrete.find((m) => /tmdb_id=([^&]+)/.test(m.file) && m.label.toLowerCase().includes(title))
    : concrete.find((m) => /tmdb_id=([^&]+)/.test(m.file) && m.label.toLowerCase() === title) ??
      concrete.find((m) => /tmdb_id=([^&]+)/.test(m.file) && m.label.toLowerCase().replace(/[^a-z0-9 ]/g, "").includes(title.replace(/[^a-z0-9 ]/g, ""))) ??
      concrete[0]

  const match = movie.file.match(/tmdb_id=([^&]+)/)
  if (!match) throw new Error(`No tmdb_id in: ${movie.file}`)
  const tmdbId = match[1]
  const url = `plugin://plugin.video.eternal/?mode=playback.media&media_type=movie&tmdb_id=${tmdbId}&is_external=False`
  const opened = withAutoplay(url)
  const busy = await boxBusy(config)
  kickResolverPlay(opened, config, poll)
  return { started: true as const, file: opened, movieTitle: movie.label, tmdbId, busy: busy.busy, busyDetail: busy }
}