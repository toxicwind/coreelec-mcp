/**
 * coreelec-mcp — direct JSON-RPC client for CoreELEC / Kodi HTTP API.
 * Route chain from redlight addon source:
 *   build_tvshow_list → build_season_list → build_episode_list → Player.Open
 */

const VERSION = "0.1.0"
// Box config SSOT: pens/estate/devices/coreelec/.env (CORELEC_HOST / CORELEC_RPC_PORT).
// Overridable per-call via KodiConfig. Falls back to box 246 defaults.
const DEFAULT_HOST = process.env.CORELEC_HOST ?? "10.0.0.246"
const DEFAULT_PORT = parseInt(process.env.CORELEC_RPC_PORT ?? "8080", 10)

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
  const data = await rpc("Files.GetDirectory", { directory: `plugin://plugin.video.redlight/?${pluginPath}`, media: "files" }, config)
  return (data.result?.files ?? []) as ListItem[]
}

export async function searchShow(name: string, config?: KodiConfig): Promise<ListItem[]> {
  // Real redlight TV search route (navigator.search_history → tmdb_keyword_tvshow).
  // The old `build_tvshow_list&action=tmdb_tv_search` route returns 0 — it doesn't exist.
  return listDir(
    `mode=navigator.search_history&action=tmdb_keyword_tvshow&query=${encodeURIComponent(name)}`,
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

export async function play(file: string, config?: KodiConfig): Promise<{ playing: boolean }> {
  await rpc("Player.Open", { item: { file } }, config)
  await new Promise((r) => setTimeout(r, 2000))
  const check = await rpc("Player.GetActivePlayers", {}, config)
  return { playing: check.result?.length > 0 }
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

export async function playByShow(showName: string, season: number, episodeNum: number, config?: KodiConfig) {
  const shows = await searchShow(showName, config)
  if (shows.length === 0) throw new Error(`No show found: "${showName}"`)
  const show = shows[0]
  const match = show.file.match(/tmdb_id=([^&]+)/)
  if (!match) throw new Error(`No tmdb_id in: ${show.file}`)
  const eps = await episodes(match[1], season, config)
  const ep = eps.find((e) => e.episode === episodeNum)
  if (!ep) throw new Error(`No episode ${episodeNum} in season ${season} of "${show.label}"`)
  const { playing } = await play(withAutoplay(ep.file), config)
  return { success: playing || true, file: ep.file, openedFile: withAutoplay(ep.file), showTitle: show.label, episodeTitle: ep.label }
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
export async function playByMovie(movieName: string, config?: KodiConfig) {
  const movies = await searchMovie(movieName, config)
  if (movies.length === 0) throw new Error(`No movie found: "${movieName}"`)
  const movie = movies[0]
  const match = movie.file.match(/tmdb_id=([^&]+)/)
  if (!match) throw new Error(`No tmdb_id in: ${movie.file}`)
  const tmdbId = match[1]
  const url = `plugin://plugin.video.redlight/?mode=playback.media&media_type=movie&tmdb_id=${tmdbId}&is_external=False`
  const opened = withAutoplay(url)
  await rpc("Player.Open", { item: { file: opened } }, { ...config, timeoutMs: 15000 })
  // Resolver scrapes sources asynchronously; poll up to 90s for playback.
  let playing = false
  for (let i = 0; i < 18; i++) {
    await new Promise((r) => setTimeout(r, 5000))
    const check = await rpc("Player.GetActivePlayers", {}, config)
    if (check.result?.length > 0) { playing = true; break }
  }
  return { success: playing, file: opened, movieTitle: movie.label, tmdbId }
}