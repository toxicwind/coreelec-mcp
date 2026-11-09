/**
 * coreelec-mcp — dynamic RPC route registry + SDK.
 *
 * All Kodi JSON-RPC calls go through the RouteRegistry: a dynamic,
 * forward-first system where each route is a named handler that receives
 * a bytecode-like context object (host, port, method, params, timeout).
 *
 * New routes are added by registering a handler — no monolithic switch
 * statements. The registry also exposes `rpc()` (raw) and `sh()` (SSH)
 * as first-class primitives.
 *
 * Public API (imported by tools/*):
 *   rpc()  — raw JSON-RPC call
 *   sh()   — SSH command on the box
 *   rpcRoute(name, params) — typed convenience wrapper
 *   rpcRoute.play()        — Player.Open with autoplay injection
 *   rpcRoute.pollPlayback() — picker/resume auto-complete
 *   rpcRoute.boxBusy()     — redlight scrape/resolve lock check
 *   rpcRoute.pickerOpen()  — sources_results.xml active?
 *   rpcRoute.resumePromptOpen() — sources_playback.xml resume prompt?
 */

import { z } from "zod"

// ─── Config ────────────────────────────────────────────────────────────

export interface KodiConfig {
  host?: string
  port?: number
  timeoutMs?: number
}

export const VERSION = "0.2.0"
const DEFAULT_HOST = process.env.CORELEC_HOST ?? "10.0.0.246"
const DEFAULT_PORT = parseInt(process.env.CORELEC_RPC_PORT ?? "25270", 10)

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

// ─── Bytecode context ──────────────────────────────────────────────────

/**
 * A "bytecode" frame: the minimal set of fields every route handler
 * receives. Think of it as a lightweight JSON-RPC instruction packet.
 */
export interface RpcBytecode {
  host: string
  port: number
  timeoutMs: number
  method: string
  params: Record<string, unknown>
}

// ─── Raw primitives ────────────────────────────────────────────────────

const _nextId = (() => { let n = 1; return () => n++ })()

export async function rpc<T>(
  method: string,
  params?: Record<string, unknown>,
  config?: KodiConfig,
): Promise<any> {
  const { host = DEFAULT_HOST, port = DEFAULT_PORT, timeoutMs = 60000 } = config ?? {}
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

export async function sh(cmd: string, config?: KodiConfig & { sshPass?: string }): Promise<string> {
  const { host = DEFAULT_HOST, sshPass = "coreelec" } = config ?? {}
  const proc = Bun.spawn(["sshpass", "-p", sshPass, "ssh", "-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=/dev/null", `root@${host}`, cmd], {
    stdout: "pipe", stderr: "pipe",
  })
  return await new Response(proc.stdout).text()
}

// ─── Route registry (dynamic forward) ──────────────────────────────────

type RouteHandler = (bc: RpcBytecode) => Promise<unknown>

interface RouteRegistry {
  register(name: string, handler: RouteHandler): void
  call(name: string, params: Record<string, unknown>, config?: KodiConfig): Promise<unknown>
}

function createRegistry(): RouteRegistry {
  const routes = new Map<string, RouteHandler>()

  function makeBytecode(method: string, params: Record<string, unknown>, config?: KodiConfig): RpcBytecode {
    return {
      host: config?.host ?? DEFAULT_HOST,
      port: config?.port ?? DEFAULT_PORT,
      timeoutMs: config?.timeoutMs ?? 8000,
      method,
      params,
    }
  }

  return {
    register(name, handler) {
      routes.set(name, handler)
    },
    async call(name, params, config) {
      const handler = routes.get(name)
      if (!handler) throw new Error(`Route not registered: ${name}`)
      return handler(makeBytecode(name, params, config))
    },
  }
}

const registry = createRegistry()

// ─── Route definitions ─────────────────────────────────────────────────

// Player.Open with autoplay injection
registry.register("play", async (bc: RpcBytecode) => {
  const file = bc.params.file as string
  if (!file) throw new Error("Missing file parameter")
  const opened = withAutoplay(file)
  await rpc("Player.Open", { item: { file: opened } }, { host: bc.host, port: bc.port, timeoutMs: bc.timeoutMs })
  return { file: opened }
})

// Files.GetDirectory for plugin routes
registry.register("listDir", async (bc: RpcBytecode) => {
  const pluginPath = bc.params.pluginPath as string
  const encodedQuery = encodeURIComponent(pluginPath)
  const data = await rpc("Files.GetDirectory", {
    directory: `plugin://plugin.video.eternal/?${encodedQuery}`,
    media: "files",
  }, { host: bc.host, port: bc.port })
  return ((data.result?.files ?? []) as Array<Record<string, unknown>>).map((f) => {
    const url = typeof f.file === "string" ? f.file : ""
    const q = new URLSearchParams(url.split("?", 2)[1] ?? "")
    const num = (k: string) => { const v = q.get(k); return v !== null && v !== "" ? Number(v) : undefined }
    return {
      label: String(f.label ?? ""),
      file: url,
      filetype: String(f.filetype ?? ""),
      type: String(f.type ?? ""),
      playcount: typeof f.playcount === "number" ? f.playcount : undefined,
      season: num("season"),
      episode: num("episode"),
      tmdb_id: q.get("tmdb_id") ?? undefined,
    }
  })
})

// Search routes (thin wrappers over listDir)
registry.register("searchShow", async (bc: RpcBytecode) => {
  const name = bc.params.name as string
  return registry.call("listDir", {
    pluginPath: `mode=build_tvshow_list&action=tmdb_tv_search&query=${encodeURIComponent(name)}`,
  }, { host: bc.host, port: bc.port })
})

registry.register("searchMovie", async (bc: RpcBytecode) => {
  const name = bc.params.name as string
  return registry.call("listDir", {
    pluginPath: `mode=build_movie_list&action=tmdb_movies_search&query=${encodeURIComponent(name)}`,
  }, { host: bc.host, port: bc.port })
})

// Seasons / Episodes
registry.register("seasons", async (bc: RpcBytecode) => {
  return registry.call("listDir", {
    pluginPath: `mode=build_season_list&tmdb_id=${encodeURIComponent(bc.params.tmdbId as string)}`,
  }, { host: bc.host, port: bc.port })
})

registry.register("episodes", async (bc: RpcBytecode) => {
  return registry.call("listDir", {
    pluginPath: `mode=build_episode_list&tmdb_id=${encodeURIComponent(bc.params.tmdbId as string)}&season=${bc.params.season}`,
  }, { host: bc.host, port: bc.port })
})

// Player controls
registry.register("seek", async (bc: RpcBytecode) => {
  const players = await rpc("Player.GetActivePlayers", {}, { host: bc.host, port: bc.port })
  const pid = players.result?.[0]?.playerid ?? 1
  const seekVal = typeof bc.params.value === "number"
    ? { percentage: bc.params.value }
    : { time: bc.params.value }
  return rpc("Player.Seek", { playerid: pid, value: seekVal }, { host: bc.host, port: bc.port })
})

// Box state
registry.register("boxBusy", async (bc: RpcBytecode) => {
  const props = {
    sources: "Window.Property(redlight.sources_busy)",
    resolve: "Window.Property(redlight.resolve_busy)",
    playOpening: "Window.Property(redlight.play_opening)",
  }
  const bools = await rpc("XBMC.GetInfoBooleans", { booleans: Object.values(props) }, { host: bc.host, port: bc.port }).catch(() => undefined)
  const res = bools?.result ?? {}
  return {
    sources: res[props.sources] === true,
    resolve: res[props.resolve] === true,
    playOpening: res[props.playOpening] === true,
    busy: res[props.sources] === true || res[props.resolve] === true || res[props.playOpening] === true,
  }
})

registry.register("pickerOpen", async (bc: RpcBytecode) => {
  const bools = await rpc(
    "XBMC.GetInfoBooleans",
    { booleans: ["Window.IsActive(sources_results.xml)", "Window.IsVisible(sources_results.xml)"] },
    { host: bc.host, port: bc.port },
  ).catch(() => undefined)
  if (bools?.result?.["Window.IsActive(sources_results.xml)"] || bools?.result?.["Window.IsVisible(sources_results.xml)"]) return true
  const data = await rpc("GUI.GetProperties", { properties: ["currentwindow"] }, { host: bc.host, port: bc.port })
  const id = data.result?.currentwindow?.id
  return typeof id === "number" && [13007, 13013].includes(id)
})

registry.register("resumePromptOpen", async (bc: RpcBytecode) => {
  const active = await rpc(
    "XBMC.GetInfoBooleans",
    { booleans: ["Window.IsActive(sources_playback.xml)"] },
    { host: bc.host, port: bc.port },
  ).catch(() => undefined)
  if (active?.result?.["Window.IsActive(sources_playback.xml)"] !== true) return false
  const gui = await rpc("GUI.GetProperties", { properties: ["currentwindow", "currentcontrol"] }, { host: bc.host, port: bc.port }).catch(() => undefined)
  const label: unknown = gui?.result?.currentcontrol?.label
  return typeof label === "string" && /^Resume\s*\d/.test(label.trim())
})

// ─── Convenience API (backward-compatible exports) ─────────────────────

const PICKER_WINDOW_IDS = [13007, 13013]
export const RESUME_FALLBACK_SECONDS = 45

export async function listDir(pluginPath: string, config?: KodiConfig): Promise<ListItem[]> {
  return registry.call("listDir", { pluginPath }, config) as Promise<ListItem[]>
}

export async function searchShow(name: string, config?: KodiConfig): Promise<ListItem[]> {
  return registry.call("searchShow", { name }, config) as Promise<ListItem[]>
}

export async function searchMovie(name: string, config?: KodiConfig): Promise<ListItem[]> {
  return registry.call("searchMovie", { name }, config) as Promise<ListItem[]>
}

export async function seasons(tmdbId: string, config?: KodiConfig): Promise<ListItem[]> {
  return registry.call("seasons", { tmdbId, season: 0 }, config) as Promise<ListItem[]>
}

export async function episodes(tmdbId: string, season: number, config?: KodiConfig): Promise<ListItem[]> {
  return registry.call("episodes", { tmdbId, season }, config) as Promise<ListItem[]>
}

export async function seek(value: number | { hours?: number; minutes?: number; seconds?: number }, config?: KodiConfig): Promise<unknown> {
  return registry.call("seek", { value }, config)
}

export async function boxBusy(config?: KodiConfig): Promise<{ sources: boolean; resolve: boolean; playOpening: boolean; busy: boolean }> {
  return registry.call("boxBusy", {}, config) as Promise<{ sources: boolean; resolve: boolean; playOpening: boolean; busy: boolean }>
}

export async function pickerOpen(config?: KodiConfig): Promise<boolean> {
  return registry.call("pickerOpen", {}, config) as Promise<boolean>
}

export async function resumePromptOpen(config?: KodiConfig): Promise<boolean> {
  return registry.call("resumePromptOpen", {}, config) as Promise<boolean>
}

// ─── Autoplay injection ────────────────────────────────────────────────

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

// ─── High-level play flows ─────────────────────────────────────────────

export interface PollOptions {
  pollSeconds?: number
  intervalMs?: number
  settleMs?: number
}

export async function pollPlayback(config?: KodiConfig, poll: PollOptions = {}): Promise<boolean> {
  const { pollSeconds = RESUME_FALLBACK_SECONDS, intervalMs = 1000, settleMs = 2000 } = poll
  const deadline = Date.now() + pollSeconds * 1000
  let enters = 0
  let delay = intervalMs
  while (true) {
    if (await pickerOpen(config) || await resumePromptOpen(config)) {
      if (enters < 4) {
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
    delay = Math.min(delay * 2, 5000)
  }
}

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

export async function fireIdempotentPlay(file: string, config?: KodiConfig, poll?: PollOptions): Promise<{ fired: boolean; playing: boolean }> {
  const busy = await boxBusy(config)
  if (busy.busy) {
    return { fired: false, playing: await pollPlayback(config, poll) }
  }
  await rpc("Player.Open", { item: { file } }, { ...config, timeoutMs: config?.timeoutMs ?? 15000 })
  return { fired: true, playing: await pollPlayback(config, poll) }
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
  const openedFile = withAutoplay(ep.file)
  const busy = await boxBusy(config)
  kickResolverPlay(openedFile, config, poll)
  return { started: true as const, file: ep.file, openedFile, showTitle: show.label, episodeTitle: ep.label, busy: busy.busy, busyDetail: busy }
}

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

export async function playByMovie(movieName: string, config?: KodiConfig, poll: PollOptions = { intervalMs: 1000 }) {
  const movies = await searchMovie(movieName, config)
  if (movies.length === 0) throw new Error(`No movie found: "${movieName}"`)

  const yearMatch = movieName.match(/(19|20)\d{2}/)
  const year = yearMatch ? yearMatch[0] : undefined
  const title = movieName
    .replace(/\((19|20)\d{2}\)/, "")
    .replace(/\s(19|20)\d{2}$/, "")
    .trim()
    .toLowerCase()

  const playable = movies.filter((m) => /tmdb_id=([^&]+)/.test(m.file))
  if (playable.length === 0) {
    throw new Error(
      `No playable (tmdb_id-carrying) result for "${movieName}". Search returned only collections: ` +
        movies.map((m) => m.label).join(", "),
    )
  }

  let movie: ListItem
  if (year) {
    movie = playable.find((m) => m.label.toLowerCase() === title) ??
      playable.find((m) => m.label.toLowerCase().includes(title)) ??
      playable[0]
  } else {
    movie = playable.find((m) => m.label.toLowerCase() === title) ??
      playable.find((m) => m.label.toLowerCase().replace(/[^a-z0-9 ]/g, "").includes(title.replace(/[^a-z0-9 ]/g, ""))) ??
      playable[0]
  }

  const match = movie.file.match(/tmdb_id=([^&]+)/)
  if (!match) throw new Error(`No tmdb_id in: ${movie.file}`)
  const tmdbId = match[1]
  const url = `plugin://plugin.video.eternal/?mode=playback.media&media_type=movie&tmdb_id=${tmdbId}&is_external=False`
  const opened = withAutoplay(url)
  const busy = await boxBusy(config)
  kickResolverPlay(opened, config, poll)
  return { started: true as const, file: opened, movieTitle: movie.label, tmdbId, busy: busy.busy, busyDetail: busy }
}
