import { z } from "zod"
import * as kodi from "../kodi.js"
import { boxRecentPlayed } from "../trakt.js"
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"

export const HOST_SCHEMA = {
  host: z.string().optional().default("10.0.0.246").describe("CoreELEC box IP"),
}

export function text(v: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(v, null, 2) }] }
}

export function errText(e: unknown) {
  const msg = e instanceof Error ? e.message : String(e)
  return { content: [{ type: "text" as const, text: `Error: ${msg}` }], isError: true as const }
}

export function registerMediaTools(server: McpServer) {
  server.tool(
    "search-show",
    "Search for a TV show by name in the redlight addon library. Returns matching shows with tmdb_id and file URLs for chaining to seasons/episodes/play.",
    { query: z.string().describe("Show name to search for"), ...HOST_SCHEMA },
    async ({ query, host }) => text(await kodi.searchShow(query, { host })),
  )

  server.tool(
    "search-movie",
    "Search for a movie by name in the redlight addon library. Returns matching movies with tmdb_id and file URLs for chaining to play-movie.",
    { query: z.string().describe("Movie name to search for"), ...HOST_SCHEMA },
    async ({ query, host }) => text(await kodi.searchMovie(query, { host })),
  )

  server.tool(
    "play-movie",
    "Play a movie by name: searches, resolves the best source via redlight's playback.media route with autoplay, and starts playback. May take up to 90s while the resolver scrapes sources.",
    { name: z.string().describe("Movie name to play"), ...HOST_SCHEMA },
    async ({ name, host }) => {
      try {
        return text(await kodi.playByMovie(name, { host }))
      } catch (e) {
        return errText(e)
      }
    },
  )

  server.tool(
    "seasons",
    "Get the season list for a TV show. Takes a tmdb_id (from search-show results). Each season has a file URL that chains to episodes.",
    { tmdbId: z.string().describe("TMDb ID from search-show results"), ...HOST_SCHEMA },
    async ({ tmdbId, host }) => text(await kodi.seasons(tmdbId, { host })),
  )

  server.tool(
    "episodes",
    "Get the episode list for a season. Each episode has a playback.media file URL ready for Player.Open. Use tmdb_id and season number.",
    {
      tmdbId: z.string().describe("TMDb ID from search-show"),
      season: z.number().int().min(0).describe("Season number (0=specials, 1=first)"),
      ...HOST_SCHEMA,
    },
    async ({ tmdbId, season, host }) => text(await kodi.episodes(tmdbId, season, { host })),
  )

  server.tool(
    "play",
    "Play a specific episode. Takes show name, season, episode number — chains through search → seasons → episodes → Player.Open automatically. The addon resolves the source (alldebrid/torbox etc) and starts playback.",
    {
      show: z.string().describe("Show name, e.g. 'Extras'"),
      season: z.number().int().min(1).describe("Season number"),
      episode: z.number().int().min(1).describe("Episode number within season"),
      ...HOST_SCHEMA,
    },
    async ({ show, season, episode, host }) => {
      try {
        return text(await kodi.playByShow(show, season, episode, { host }))
      } catch (e) {
        return errText(e)
      }
    },
  )

  server.tool(
    "play-tmdb",
    "Play an episode by TMDB id directly — no name search, no search-history dependency. Works on CoreELEC AND the Hisense redlight fork (whose empty search history stubs out to an on-screen-keyboard dead end).",
    {
      tmdbId: z.string().describe("TMDb ID, e.g. 97 = The Drew Carey Show"),
      season: z.number().int().min(1).describe("Season number"),
      episode: z.number().int().min(1).describe("Episode number within season"),
      ...HOST_SCHEMA,
    },
    async ({ tmdbId, season, episode, host }) => {
      try {
        return text(await kodi.playByTmdb(tmdbId, season, episode, { host }))
      } catch (e) {
        return errText(e)
      }
    },
  )

  server.tool(
    "discover",
    "Discover a show: search by name, list all seasons. Returns show info, tmdb_id, and season list — useful before episodes/play.",
    { name: z.string().describe("Show name to discover"), ...HOST_SCHEMA },
    async ({ name, host }) => {
      try {
        return text(await kodi.discoverShow(name, { host }))
      } catch (e) {
        return errText(e)
      }
    },
  )

  server.tool(
    "play-file",
    "Play a specific file URL directly. Use this when you already have a playback.media URL from episodes search.",
    { file: z.string().describe("The file URL from an episode (playback.media format)"), ...HOST_SCHEMA },
    async ({ file, host }) => {
      try {
        return text(await kodi.play(file, { host }))
      } catch (e) {
        return errText(e)
      }
    },
  )

  server.tool(
    "seek",
    "Seek active playback on the TV to a specific percentage (0.0 to 100.0) or timestamp.",
    {
      percentage: z.number().min(0).max(100).optional().describe("Percentage to seek to (e.g. 25.0 for 25% through)"),
      hours: z.number().int().min(0).optional().describe("Hours"),
      minutes: z.number().int().min(0).optional().describe("Minutes"),
      seconds: z.number().int().min(0).optional().describe("Seconds"),
      ...HOST_SCHEMA,
    },
    async ({ percentage, hours, minutes, seconds, host }) => {
      try {
        let seekVal: number | { hours?: number; minutes?: number; seconds?: number }
        if (percentage !== undefined) {
          seekVal = percentage
        } else if (hours !== undefined || minutes !== undefined || seconds !== undefined) {
          seekVal = { hours: hours ?? 0, minutes: minutes ?? 0, seconds: seconds ?? 0 }
        } else {
          seekVal = 0.0
        }
        await kodi.seek(seekVal, { host })
        return text({ seeked: true, value: seekVal })
      } catch (e) {
        return errText(e)
      }
    },
  )

  server.tool(
    "synopsis",
    "Get full plot overview, air date, and episode details from TMDB with verified working key. If show/season/episode omitted, inspects currently active or last-played item.",
    {
      show: z.string().optional().describe("Show name, e.g. 'The Drew Carey Show'"),
      tmdbId: z.string().optional().describe("TMDb ID (e.g. '97')"),
      season: z.number().int().min(0).optional().describe("Season number"),
      episode: z.number().int().min(1).optional().describe("Episode number"),
      ...HOST_SCHEMA,
    },
    async ({ show, tmdbId, season, episode, host }) => {
      try {
        const TMDB_KEY = "7b2b174744f774ba48145e2859bb2e2c"
        let targetTmdb = tmdbId
        let targetSeason = season
        let targetEpisode = episode
        let targetShow = show

        if (!targetTmdb || targetSeason === undefined || targetEpisode === undefined) {
          const recent = await boxRecentPlayed(20, { host }).catch(() => undefined)
          const all = [...(recent?.redlightCache ?? []), ...(recent?.kodiLibrary ?? [])]
          const match = targetShow
            ? all.find((r) => ("title" in r && r.title?.toLowerCase().includes(targetShow!.toLowerCase())) || ("show" in r && r.show?.toLowerCase().includes(targetShow!.toLowerCase())))
            : all.find((r) => r.season !== undefined && r.episode !== undefined)
          if (match) {
            if (!targetTmdb && "mediaId" in match && match.mediaId) targetTmdb = match.mediaId
            if (targetSeason === undefined && match.season !== undefined) targetSeason = match.season
            if (targetEpisode === undefined && match.episode !== undefined) targetEpisode = match.episode
            if (!targetShow) targetShow = ("title" in match ? match.title : match.show) ?? ""
          }
        }

        if (!targetTmdb && targetShow) {
          const found = await kodi.searchShow(targetShow, { host })
          const m = found[0]?.file?.match(/tmdb_id=([^&]+)/)
          if (m) targetTmdb = m[1]
        }

        if (!targetTmdb || targetSeason === undefined || targetEpisode === undefined) {
          throw new Error("Could not determine show TMDB ID, season, or episode. Please specify them.")
        }

        const url = `https://api.themoviedb.org/3/tv/${targetTmdb}/season/${targetSeason}/episode/${targetEpisode}?api_key=${TMDB_KEY}`
        const resp = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } })
        if (!resp.ok) throw new Error(`TMDB responded with HTTP ${resp.status}: ${await resp.text()}`)
        const data = (await resp.json()) as any
        return text({
          show: targetShow,
          tmdbId: targetTmdb,
          season: targetSeason,
          episode: targetEpisode,
          title: data.name,
          airDate: data.air_date,
          overview: data.overview,
          voteAverage: data.vote_average,
        })
      } catch (e) {
        return errText(e)
      }
    },
  )

  server.tool(
    "play-next",
    "Play the next uncompleted episode of a TV show (or the most recently played show on the box if omitted). Auto-detects last played season/episode, increments with season rollover, resolves source via redlight with autoplay, and starts playback.",
    {
      show: z.string().optional().describe("Show name (e.g. 'The Drew Carey Show'). If omitted, plays next episode of whatever was watched most recently."),
      ...HOST_SCHEMA,
    },
    async ({ show, host }) => {
      try {
        const recent = await boxRecentPlayed(30, { host })
        const all = [...recent.redlightCache, ...recent.kodiLibrary]
        const lastItem = show
          ? all.find((r) => ("title" in r && r.title?.toLowerCase().includes(show.toLowerCase())) || ("show" in r && r.show?.toLowerCase().includes(show.toLowerCase())))
          : all.find((r) => r.season !== undefined && r.episode !== undefined)

        if (!lastItem || lastItem.season === undefined || lastItem.episode === undefined) {
          if (show) {
            return text(await kodi.playByShow(show, 1, 1, { host }))
          }
          throw new Error("No recent TV show found in box history.")
        }

        const tmdbId = "mediaId" in lastItem && lastItem.mediaId ? lastItem.mediaId : undefined
        const currentSeason = lastItem.season
        const currentEpisode = lastItem.episode
        const showTitle = ("title" in lastItem ? lastItem.title : lastItem.show) ?? show ?? "Show"

        let nextSeason = currentSeason
        let nextEpisode = currentEpisode + 1

        if (tmdbId) {
          const seasonEps = await kodi.episodes(tmdbId, currentSeason, { host }).catch(() => [])
          if (seasonEps.length > 0 && !seasonEps.some((e) => e.episode === nextEpisode)) {
            nextSeason = currentSeason + 1
            nextEpisode = 1
          }
          return text(await kodi.playByTmdb(tmdbId, nextSeason, nextEpisode, { host }))
        }

        return text(await kodi.playByShow(showTitle, nextSeason, nextEpisode, { host }))
      } catch (e) {
        return errText(e)
      }
    },
  )

  server.tool(
    "play-previous",
    "Play the previous episode of a TV show (or current show if omitted) with optional seek position.",
    {
      show: z.string().optional().describe("Show name. If omitted, takes current/recent show."),
      seekPercentage: z.number().min(0).max(100).optional().default(0.0).describe("Percentage to seek to once playback starts (default: 0.0 to restart from start)"),
      ...HOST_SCHEMA,
    },
    async ({ show, seekPercentage, host }) => {
      try {
        const recent = await boxRecentPlayed(30, { host })
        const all = [...recent.redlightCache, ...recent.kodiLibrary]
        const lastItem = show
          ? all.find((r) => ("title" in r && r.title?.toLowerCase().includes(show.toLowerCase())) || ("show" in r && r.show?.toLowerCase().includes(show.toLowerCase())))
          : all.find((r) => r.season !== undefined && r.episode !== undefined)

        if (!lastItem || lastItem.season === undefined || lastItem.episode === undefined) {
          throw new Error("No recent TV show found in box history.")
        }

        const tmdbId = "mediaId" in lastItem && lastItem.mediaId ? lastItem.mediaId : undefined
        const currentSeason = lastItem.season
        const currentEpisode = lastItem.episode
        const showTitle = ("title" in lastItem ? lastItem.title : lastItem.show) ?? show ?? "Show"

        const prevSeason = currentEpisode > 1 ? currentSeason : Math.max(1, currentSeason - 1)
        const prevEpisode = currentEpisode > 1 ? currentEpisode - 1 : 1

        let res: any
        if (tmdbId) {
          res = await kodi.playByTmdb(tmdbId, prevSeason, prevEpisode, { host })
        } else {
          res = await kodi.playByShow(showTitle, prevSeason, prevEpisode, { host })
        }

        if (seekPercentage !== undefined) {
          void (async () => {
            for (let i = 0; i < 20; i++) {
              await new Promise((r) => setTimeout(r, 1500))
              const players = await kodi.rpc("Player.GetActivePlayers", {}, { host }).catch(() => undefined)
              if (players?.result?.length > 0) {
                await kodi.seek(seekPercentage, { host }).catch(() => undefined)
                break
              }
            }
          })()
        }

        return text({ ...res, seekPercentage })
      } catch (e) {
        return errText(e)
      }
    },
  )
}
