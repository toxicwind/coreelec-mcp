import { describe, test, expect, afterEach, beforeEach } from "bun:test"
import * as trakt from "../src/trakt.js"

// REAL fixtures captured live from api.trakt.tv 2026-10-31:
// - history: /users/dankbutts/history/shows/the-drew-carey-show?extended=full
// - season:  /shows/the-drew-carey-show/seasons/4?extended=episodes
const REAL_S4E16 = {
  number: 16,
  ids: { trakt: 5463, tmdb: 4527, imdb: "tt0566481" },
  title: "Rats, Kate's Dating a Wrestler",
  first_aired: "1997-02-26T02:00:00.000Z",
}

const REAL_HISTORY_DUP = [
  { id: 14588856682, watched_at: "2026-10-31T02:13:00.000Z", action: "scrobble", episode: { season: 4, number: 17, title: "Three Guys, a Girl and a B-Story" }, show: { title: "The Drew Carey Show", ids: { slug: "the-drew-carey-show", tmdb: 97 } } },
  { id: 14588806168, watched_at: "2026-10-31T01:53:00.000Z", action: "scrobble", episode: { season: 4, number: 17, title: "Three Guys, a Girl and a B-Story" }, show: { title: "The Drew Carey Show", ids: { slug: "the-drew-carey-show", tmdb: 97 } } },
  { id: 14588380088, watched_at: "2026-10-30T22:50:00.000Z", action: "scrobble", episode: { season: 4, number: 16, title: "Rats, Kate's Dating a Wrestler" }, show: { title: "The Drew Carey Show", ids: { slug: "the-drew-carey-show", tmdb: 97 } } },
]

// Local truth: the box's redlight traktcache has exactly ONE S4E17 row (02:13).
const REAL_LOCAL_ROWS = [
  { season: 4, episode: 17, last_played: "2026-10-31T02:13:00.000Z" },
  { season: 4, episode: 16, last_played: "2026-10-30T22:50:00.000Z" },
]

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })

// Hermetic: full env creds so no test ever falls through to the box (ssh).
const savedEnv = { ...process.env }
beforeEach(() => {
  process.env.TRAKT_CLIENT_ID = "test-client"
  process.env.TRAKT_CLIENT_SECRET = "test-secret"
  process.env.TRAKT_ACCESS_TOKEN = "test-token"
  process.env.TRAKT_USER = "dankbutts"
})
afterEach(() => { process.env = savedEnv })

describe("trakt seasonEpisodes", () => {
  test("S4E16 of The Drew Carey Show is Trakt episode 5463", async () => {
    const mockFetch = async (): Promise<Response> =>
      new Response(JSON.stringify([{ number: 15, ids: { trakt: 5464 }, title: "A House Reunited" }, REAL_S4E16]), { status: 200 })
    globalThis.fetch = mockFetch as unknown as typeof fetch
    const eps = await trakt.seasonEpisodes("the-drew-carey-show", 4)
    const e16 = eps.find((e) => e.number === 16)
    expect(e16?.ids.trakt).toBe(5463)
    expect(e16?.ids.tmdb).toBe(4527)
    expect(e16?.title).toBe("Rats, Kate's Dating a Wrestler")
  })

  test("surfaces non-2xx as a throwing error with status in message", async () => {
    const mock401 = async (): Promise<Response> => new Response("bad key", { status: 401 })
    globalThis.fetch = mock401 as unknown as typeof fetch
    expect(trakt.seasonEpisodes("the-drew-carey-show", 4)).rejects.toThrow("Trakt 401")
  })
})

describe("trakt audit helpers (real duplicate-scrobble case)", () => {
  test("pickLastPlayed selects the LATEST of the duplicate S4E17 events", () => {
    const last = trakt.pickLastPlayed(REAL_HISTORY_DUP)
    expect(last?.season).toBe(4)
    expect(last?.episode).toBe(17)
    expect(last?.watchedAt).toBe("2026-10-31T02:13:00.000Z")
    expect(last?.title).toBe("Three Guys, a Girl and a B-Story")
  })

  test("findDuplicates catches the twice-scrobbled S4E17 exactly once", () => {
    const dups = trakt.findDuplicates(REAL_HISTORY_DUP)
    expect(dups).toHaveLength(1)
    expect(dups[0].season).toBe(4)
    expect(dups[0].episode).toBe(17)
    expect(dups[0].events).toBe(2)
    expect(dups[0].watchedAts).toEqual(["2026-10-31T02:13:00.000Z", "2026-10-31T01:53:00.000Z"])
  })

  test("phantomEvents flags only the 01:53 duplicate (no local row backing it)", () => {
    const phantoms = trakt.phantomEvents(REAL_HISTORY_DUP, REAL_LOCAL_ROWS)
    expect(phantoms).toHaveLength(1)
    expect(phantoms[0].watchedAt).toBe("2026-10-31T01:53:00.000Z")
    expect(phantoms[0].episode).toBe(17)
  })

  test("phantomEvents passes clean when Trakt and local agree", () => {
    // Drop the 01:53 phantom; the remaining events are both locally backed.
    const agreed = REAL_HISTORY_DUP.filter((e) => e.watched_at !== "2026-10-31T01:53:00.000Z")
    expect(trakt.phantomEvents(agreed, REAL_LOCAL_ROWS)).toHaveLength(0)
  })
})

describe("trakt creds precedence", () => {
  test("full env set short-circuits the box (source=env)", async () => {
    process.env.TRAKT_CLIENT_ID = "env-client"
    process.env.TRAKT_CLIENT_SECRET = "env-secret"
    process.env.TRAKT_ACCESS_TOKEN = "env-token"
    process.env.TRAKT_USER = "env-user"
    trakt.resetCredsCache()
    const c = await trakt.creds()
    expect(c.source).toBe("env")
    expect(c.clientId).toBe("env-client")
    expect(c.accessToken).toBe("env-token")
    expect(c.user).toBe("env-user")
  })
})
