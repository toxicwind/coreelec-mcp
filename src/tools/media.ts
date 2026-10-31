import { z } from "zod"
import * as kodi from "../kodi.js"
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
}
