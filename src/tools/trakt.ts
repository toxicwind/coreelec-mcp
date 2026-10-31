import { z } from "zod"
import * as kodi from "../kodi.js"
import * as trakt from "../trakt.js"
import * as sem from "../semsearch.js"
import { text, errText, HOST_SCHEMA } from "./media.js"
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"

export function registerTraktTools(server: McpServer) {
  server.tool(
    "trakt-history",
    "Recent watch history from Trakt (user from box redlight settings.db). Optional show filter: pass a show name, resolved via Trakt search. Returns episode, title, watched_at — most recent first.",
    {
      show: z.string().optional().describe("Show name filter, e.g. 'The Drew Carey Show'"),
      limit: z.number().int().min(1).max(100).optional().default(10).describe("Max history items"),
      ...HOST_SCHEMA,
    },
    async ({ show, limit, host }) => {
      try {
        const slug = show ? (await trakt.resolveShow(show, { host })).ids.slug : null
        const items = await trakt.history(slug, limit, { host })
        return text({
          user: (await trakt.creds({ host })).user,
          show: show ?? "(all)",
          count: items.length,
          history: items.map((i) => ({
            id: i.id,
            action: i.action,
            watched_at: i.watched_at,
            season: i.episode?.season,
            episode: i.episode?.number,
            title: i.episode?.title ?? i.show?.title,
          })),
        })
      } catch (e) {
        return errText(e)
      }
    },
  )

  server.tool(
    "trakt-last-played",
    "The most recent episode (or movie) watched on Trakt. With a show filter: last watched episode of that show, from live Trakt history.",
    {
      show: z.string().optional().describe("Show name filter"),
      ...HOST_SCHEMA,
    },
    async ({ show, host }) => {
      try {
        const slug = show ? (await trakt.resolveShow(show, { host })).ids.slug : null
        const items = await trakt.history(slug, 25, { host })
        const last = trakt.pickLastPlayed(items)
        if (!last) return text({ show: show ?? "(all)", lastPlayed: null, note: "no episode events in history" })
        return text({ show: show ?? "(all)", lastPlayed: last, eventCount: items.length })
      } catch (e) {
        return errText(e)
      }
    },
  )

  server.tool(
    "trakt-audit",
    "Cross-check Trakt watch history against the box's redlight traktcache: flags duplicate scrobbles (same episode watched 2+ times on Trakt) and phantom events (Trakt events with no local watched row).",
    {
      show: z.string().describe("Show name to audit, e.g. 'The Drew Carey Show'"),
      limit: z.number().int().min(1).max(100).optional().default(25).describe("History window"),
      ...HOST_SCHEMA,
    },
    async ({ show, limit, host }) => {
      try {
        return text(await trakt.auditShow(show, limit, { host }))
      } catch (e) {
        return errText(e)
      }
    },
  )

  server.tool(
    "coreelec-recent-played",
    "Recent plays FROM THE BOX ITSELF — two independent sources: Kodi library (MyVideos131 episodes+movies by files.lastPlayed) and the redlight addon cache (traktcache watched/progress). This is local playback truth, separate from Trakt's server-side history.",
    {
      limit: z.number().int().min(1).max(50).optional().default(10).describe("Max rows per source"),
      ...HOST_SCHEMA,
    },
    async ({ limit, host }) => {
      try {
        return text(await trakt.boxRecentPlayed(limit, { host }))
      } catch (e) {
        return errText(e)
      }
    },
  )

  server.tool(
    "trakt-semantic-search",
    "Semantic search over Trakt show descriptions (estate Qdrant :25133 + arctic-embed-l via the router). Natural-language queries like 'three guys date the same girl' or 'fake documentary about a has-been actor'. Needs the index built once via trakt-index-rebuild.",
    {
      query: z.string().describe("Natural-language description to search for"),
      limit: z.number().int().min(1).max(25).optional().default(8).describe("Max hits"),
      ...HOST_SCHEMA,
    },
    async ({ query, limit, host }) => {
      void host
      try {
        const hits = await sem.semanticSearch(query, limit)
        return text({ query, count: hits.length, hits })
      } catch (e) {
        return errText(e)
      }
    },
  )

  server.tool(
    "trakt-index-rebuild",
    "Build/refresh the semantic index: Trakt popular shows (default 200) + your history shows, overview texts embedded (arctic-embed-l via SEMANTIC_EMBED_URL, default router :25250) and upserted into Qdrant collection trakt_descriptions. Takes ~30-90s depending on the embedding lane.",
    {
      popularLimit: z.number().int().min(10).max(500).optional().default(200).describe("How many popular shows to pull"),
      ...HOST_SCHEMA,
    },
    async ({ popularLimit, host }) => {
      void host
      try {
        const n = await sem.rebuildIndex(popularLimit)
        return text({ indexed: n, collection: sem.QDRANT_COLLECTION, embedModel: process.env.SEMANTIC_EMBED_MODEL ?? "snowflake/arctic-embed-l" })
      } catch (e) {
        return errText(e)
      }
    },
  )
}
