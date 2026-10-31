/**
 * trakt.ts — first-class Trakt integration for coreelec-mcp.
 *
 * Credential SSOT: the redlight addon's settings.db ON THE BOX
 *   /storage/.kodi/userdata/addon_data/plugin.video.redlight/databases/settings.db
 *   rows trakt.client / trakt.secret / trakt.token / trakt.user / trakt.expires
 * TRAKT_* env vars override (same precedence pattern as CORELEC_HOST in kodi.ts).
 *
 * API: api.trakt.tv, trakt-api-version 2, OAuth Bearer from the box token.
 */

import * as kodi from "./kodi.js"

export interface TraktConfig {
  host?: string
  clientId?: string
  clientSecret?: string
  accessToken?: string
  user?: string
}

export interface TraktCreds {
  clientId: string
  clientSecret: string
  accessToken: string
  user: string
  source: "env" | "box" | "partial-env"
}

export interface TraktHistoryItem {
  id: number
  watched_at: string
  action: string
  episode?: { season: number; number: number; title: string }
  show?: { title: string; ids?: { slug?: string; tmdb?: number } }
}

export interface TraktShow {
  title: string
  ids: { slug: string; tmdb?: number }
}

export interface AuditRow {
  season: number
  episode: number
  last_played: string
}

export interface AuditResult {
  show: string
  slug: string
  tmdbId?: number
  lastPlayed?: { season: number; episode: number; title: string; watchedAt: string }
  traktEvents: number
  localEvents: number
  duplicates: Array<{ season: number; episode: number; events: number; watchedAts: string[] }>
  phantom: Array<{ season: number; episode: number; watchedAt: string; note: string }>
}

let cachedCreds: TraktCreds | null = null

function envCreds(): Partial<TraktCreds> {
  return {
    clientId: process.env.TRAKT_CLIENT_ID || undefined,
    clientSecret: process.env.TRAKT_CLIENT_SECRET || undefined,
    accessToken: process.env.TRAKT_ACCESS_TOKEN || undefined,
    user: process.env.TRAKT_USER || undefined,
  }
}

/**
 * Read redlight's Trakt credentials from the box settings.db via ssh+python3.
 * The box is the SSOT: the addon scrobbles with these exact credentials.
 */
export async function boxCreds(config?: kodi.KodiConfig): Promise<{ client: string; secret: string; token: string; user: string; expires: string }> {
  const script = [
    "import sqlite3, json",
    "p='/storage/.kodi/userdata/addon_data/plugin.video.redlight/databases/settings.db'",
    "c=sqlite3.connect(f'file:{p}?ro=1', uri=True)",
    "r={k: v for k, v in c.execute(\"SELECT setting_id, setting_value FROM settings WHERE setting_id IN ('trakt.client','trakt.secret','trakt.token','trakt.user','trakt.expires')\")}",
    "c.close()",
    "print(json.dumps(r))",
  ].join("\n")
  const out = await kodi.sh(`echo '${script.replace(/'/g, "'\\''")}' > /tmp/trakt_creds.py && python3 /tmp/trakt_creds.py`, config)
  const j = JSON.parse(out.trim().split("\n").filter((l) => l.startsWith("{")).pop() ?? "{}") as Record<string, string>
  if (!j["trakt.client"]) throw new Error("box settings.db has no trakt.client — redlight not configured?")
  return { client: j["trakt.client"], secret: j["trakt.secret"], token: j["trakt.token"], user: j["trakt.user"], expires: j["trakt.expires"] }
}

/** Resolve credentials: env overrides, box settings.db fills the rest. */
export async function creds(config?: kodi.KodiConfig & TraktConfig): Promise<TraktCreds> {
  if (cachedCreds) return cachedCreds
  const env = envCreds()
  const haveAllEnv = env.clientId && env.clientSecret && env.accessToken && env.user
  if (haveAllEnv) {
    cachedCreds = { clientId: env.clientId!, clientSecret: env.clientSecret!, accessToken: env.accessToken!, user: env.user!, source: "env" }
    return cachedCreds
  }
  const box = await boxCreds(config)
  cachedCreds = {
    clientId: env.clientId ?? box.client,
    clientSecret: env.clientSecret ?? box.secret,
    accessToken: env.accessToken ?? box.token,
    user: env.user ?? box.user,
    source: "partial-env",
  }
  return cachedCreds
}

/** Low-level authenticated Trakt GET. Throws on non-2xx with body excerpt. */
export async function traktGet<T>(path: string, config?: kodi.KodiConfig & TraktConfig): Promise<T> {
  const c = await creds(config)
  const res = await fetch(`https://api.trakt.tv${path}`, {
    headers: {
      "trakt-api-version": "2",
      "trakt-api-key": c.clientId,
      Authorization: `Bearer ${c.accessToken}`,
    },
    signal: AbortSignal.timeout(15000),
  })
  if (!res.ok) {
    const body = await res.text()
    throw new Error(`Trakt ${res.status} on ${path}: ${body.slice(0, 200)}`)
  }
  return (await res.json()) as unknown as T
}

/** Search Trakt for a show; returns title + slug + tmdb id. */
export async function searchShow(query: string, config?: kodi.KodiConfig & TraktConfig): Promise<TraktShow[]> {
  type Row = { show: { title: string; ids: { slug: string; tmdb?: number } } }
  const rows = await traktGet<Row[]>(`/search/show?query=${encodeURIComponent(query)}`, config)
  return rows.map((r) => ({ title: r.show.title, ids: r.show.ids }))
}

/** Resolve a show query to the first search hit (convenience wrapper). */
export async function resolveShow(query: string, config?: kodi.KodiConfig & TraktConfig): Promise<TraktShow> {
  const hits = await searchShow(query, config)
  if (hits.length === 0) throw new Error(`No Trakt show found: "${query}"`)
  return hits[0]
}

/** User history, optionally scoped to a show slug. */
export async function history(showSlug: string | null, limit = 10, config?: kodi.KodiConfig & TraktConfig): Promise<TraktHistoryItem[]> {
  const c = await creds(config)
  const scope = showSlug ? `/shows/${showSlug}` : ""
  return traktGet<TraktHistoryItem[]>(`/users/${c.user}/history${scope}?extended=full&limit=${limit}`, config)
}

/** Pure: pick the latest watched episode from history rows. */
export function pickLastPlayed(items: TraktHistoryItem[]): AuditResult["lastPlayed"] | undefined {
  const eps = items.filter((i) => i.episode)
  if (eps.length === 0) return undefined
  const latest = eps.reduce((a, b) => (new Date(b.watched_at) > new Date(a.watched_at) ? b : a))
  return { season: latest.episode!.season, episode: latest.episode!.number, title: latest.episode!.title, watchedAt: latest.watched_at }
}

/** Pure: find duplicate watch events (same episode watched 2+ times within window). */
export function findDuplicates(items: TraktHistoryItem[]): AuditResult["duplicates"] {
  const byEp = new Map<string, TraktHistoryItem[]>()
  for (const i of items) {
    if (!i.episode) continue
    const k = `${i.episode.season}x${i.episode.number}`
    byEp.set(k, [...(byEp.get(k) ?? []), i])
  }
  const dups: AuditResult["duplicates"] = []
  for (const [k, evs] of byEp) {
    if (evs.length > 1) {
      const [s, e] = k.split("x").map(Number)
      dups.push({ season: s, episode: e, events: evs.length, watchedAts: evs.map((v) => v.watched_at) })
    }
  }
  return dups
}

/** Pure: cross-check Trakt events against the box cache; phantom = Trakt event with no local backing. */
export function phantomEvents(items: TraktHistoryItem[], local: AuditRow[]): AuditResult["phantom"] {
  const localAts = new Set(local.map((r) => r.last_played))
  return items
    .filter((i) => i.episode && !localAts.has(i.watched_at))
    .map((i) => ({ season: i.episode!.season, episode: i.episode!.number, watchedAt: i.watched_at, note: "no matching local watched row" }))
}

/**
 * The audit: Trakt history for a show vs the redlight traktcache on the box.
 * Proves which scrobbles the box actually produced and flags over-counting.
 */
export async function auditShow(showQuery: string, limit = 25, config?: kodi.KodiConfig & TraktConfig): Promise<AuditResult> {
  const show = await resolveShow(showQuery, config)
  const items = await history(show.ids.slug, limit, config)
  const local = await boxWatched(show.ids.tmdb?.toString() ?? "", config)
  return {
    show: show.title,
    slug: show.ids.slug,
    tmdbId: show.ids.tmdb,
    lastPlayed: pickLastPlayed(items),
    traktEvents: items.length,
    localEvents: local.length,
    duplicates: findDuplicates(items),
    phantom: phantomEvents(items, local),
  }
}

/** Read the box's redlight traktcache watched rows for a TMDB id. */
export async function boxWatched(tmdbId: string, config?: kodi.KodiConfig): Promise<AuditRow[]> {
  if (!tmdbId) return []
  const script = [
    "import sqlite3, json",
    `p='/storage/.kodi/userdata/addon_data/plugin.video.redlight/databases/traktcache.db'`,
    "c=sqlite3.connect(f'file:{p}?ro=1', uri=True)",
    `rows=[dict(season=r[2], episode=r[3], last_played=r[4]) for r in c.execute("SELECT * FROM watched WHERE db_type='episode' AND media_id='${tmdbId}'")]`,
    "c.close()",
    "print(json.dumps(rows))",
  ].join("\n")
  const out = await kodi.sh(`echo '${script.replace(/'/g, "'\\''")}' > /tmp/trakt_watched.py && python3 /tmp/trakt_watched.py`, config)
  const line = out.trim().split("\n").filter((l) => l.startsWith("[") || l.startsWith("{")).pop() ?? "[]"
  return JSON.parse(line) as unknown as AuditRow[]
}

/** Reset cached credentials (for tests / credential rotation). */
export function resetCredsCache(): void {
  cachedCreds = null
}

export interface TraktEpisode {
  number: number
  ids: { trakt: number; tmdb?: number }
  title: string
  first_aired?: string
}

/** Season episode list from Trakt (real Trakt episode ids — TDD fixtures). */
export async function seasonEpisodes(slug: string, season: number, config?: kodi.KodiConfig & TraktConfig): Promise<TraktEpisode[]> {
  type Row = { number: number; ids: { trakt: number; tmdb?: number }; title: string; first_aired?: string }
  const rows = await traktGet<Row[]>(`/shows/${slug}/seasons/${season}?extended=episodes`, config)
  return rows.map((r) => ({ number: r.number, ids: r.ids, title: r.title, first_aired: r.first_aired }))
}

export interface BoxRecentPlayed {
  kodiLibrary: Array<{ kind: string; show?: string; title: string; season?: number; episode?: number; lastPlayed: string }>
  redlightCache: Array<{ kind: string; mediaId: string; title: string; season?: number; episode?: number; lastPlayed: string; resume?: string }>
}

/**
 * Recent plays from the box itself — the local-truth endpoint, separate from
 * Trakt's server-side history. Kodi library rows come from MyVideos131
 * (files.lastPlayed); redlight rows from traktcache watched (completions)
 * and progress (in-flight/resume plays, which watched may not record yet).
 */
export async function boxRecentPlayed(limit = 10, config?: kodi.KodiConfig): Promise<BoxRecentPlayed> {
  const script = [
    "import sqlite3, json",
    "lib='/storage/.kodi/userdata/Database/MyVideos131.db'",
    "rl='/storage/.kodi/userdata/addon_data/plugin.video.redlight/databases/traktcache.db'",
    `L=${limit}`,
    "out={'kodiLibrary': [], 'redlightCache': []}",
    "try:",
    " c=sqlite3.connect(f'file:{lib}?ro=1', uri=True)",
    " for r in c.execute('SELECT t.c00, e.c12, e.c13, e.c00, f.lastPlayed FROM episode e JOIN tvshow t ON e.idShow=t.idShow JOIN files f ON e.idFile=f.idFile WHERE f.lastPlayed IS NOT NULL ORDER BY f.lastPlayed DESC LIMIT ' + str(L)):",
    "  out['kodiLibrary'].append({'kind': 'episode', 'show': r[0], 'season': r[1], 'episode': r[2], 'title': r[3], 'lastPlayed': r[4]})",
    " for r in c.execute('SELECT m.c00, f.lastPlayed FROM movie m JOIN files f ON m.idFile=f.idFile WHERE f.lastPlayed IS NOT NULL ORDER BY f.lastPlayed DESC LIMIT ' + str(L)):",
    "  out['kodiLibrary'].append({'kind': 'movie', 'title': r[0], 'lastPlayed': r[1]})",
    " c.close()",
    "except Exception as e:",
    " out['kodiLibraryError']=str(e)",
    "try:",
    " c=sqlite3.connect(f'file:{rl}?ro=1', uri=True)",
    " for r in c.execute(\"SELECT media_id, title, season, episode, last_played FROM watched WHERE db_type='episode' AND last_played != '0000-00-00' ORDER BY last_played DESC LIMIT \" + str(L)):",
    "  out['redlightCache'].append({'kind': 'episode', 'mediaId': r[0], 'title': r[1], 'season': r[2], 'episode': r[3], 'lastPlayed': r[4]})",
    " for r in c.execute(\"SELECT media_id, title, season, episode, last_played, resume_point FROM progress WHERE db_type IN ('episode','movie') AND last_played != '0000-00-00' ORDER BY last_played DESC LIMIT \" + str(L)):",
    "  out['redlightCache'].append({'kind': 'episode-progress' if r[2] != '' else 'movie-progress', 'mediaId': r[0], 'title': r[1], 'season': r[2], 'episode': r[3], 'lastPlayed': r[4], 'resume': r[5]})",
    " c.close()",
    "except Exception as e:",
    " out['redlightError']=str(e)",
    "print(json.dumps(out))",
  ].join("\n")
  const out = await kodi.sh(`echo '${script.replace(/'/g, "'\\''")}' > /tmp/trakt_recent.py && python3 /tmp/trakt_recent.py`, config)
  const line = out.trim().split("\n").filter((l) => l.startsWith("{")).pop() ?? "{}"
  return JSON.parse(line) as unknown as BoxRecentPlayed
}
