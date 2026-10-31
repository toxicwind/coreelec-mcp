import { describe, test, expect } from "bun:test"
import { toPoint, EMBED_DIM, QDRANT_COLLECTION } from "../src/semsearch.js"

describe("semsearch point mapping", () => {
  const doc = {
    slug: "the-drew-carey-show",
    title: "The Drew Carey Show",
    tmdb_id: 97,
    trakt_id: 97,
    overview: "Drew, Lewis and Oswald date the same girl.",
    source: "history" as const,
  }

  test("same slug always maps to the same numeric point id (re-ingest upserts, never duplicates)", () => {
    const a = toPoint(doc, Array(EMBED_DIM).fill(0.1))
    const b = toPoint({ ...doc }, Array(EMBED_DIM).fill(0.2))
    expect(a.id).toBe(b.id)
    expect(Number.isInteger(a.id)).toBe(true)
  })

  test("payload carries the full doc verbatim (slug/title/tmdb/trakt/overview/source)", () => {
    const p = toPoint(doc, Array(EMBED_DIM).fill(0.1))
    expect(p.payload).toEqual({ ...doc })
  })

  test("different slugs map to different ids", () => {
    const a = toPoint(doc, Array(EMBED_DIM).fill(0.1))
    const b = toPoint({ ...doc, slug: "muzzle-city-of-wolves-2025" }, Array(EMBED_DIM).fill(0.1))
    expect(a.id).not.toBe(b.id)
  })

  test("collection + dim contract matches the live qdrant setup", () => {
    expect(QDRANT_COLLECTION).toBe("trakt_descriptions")
    expect(EMBED_DIM).toBe(1536) // arctic-embed-l via router :25250, live-verified 2026-10-31
  })
})
