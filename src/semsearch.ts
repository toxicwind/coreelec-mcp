/**
 * semsearch.ts — semantic Trakt description search backed by estate Qdrant.
 *
 * Embeddings: OpenAI-compatible /v1/embeddings via the estate router
 *   (default http://127.0.0.1:25250, model snowflake/arctic-embed-l, dim 1536 —
 *   live-verified 2026-10-31; the nvidia/nemotron-3.5-embed-1b route 400s).
 * Vectors: Qdrant HTTP at 127.0.0.1:25133 (pens/estate/qdrant-config.yaml —
 *   NOT :6333). Collection: trakt_descriptions, cosine, payload =
 *   { slug, title, tmdb_id, trakt_id, overview }.
 */

const EMBED_URL = process.env.SEMANTIC_EMBED_URL ?? "http://127.0.0.1:25250/v1/embeddings"
const EMBED_MODEL = process.env.SEMANTIC_EMBED_MODEL ?? "snowflake/arctic-embed-l"
const QDRANT_URL = process.env.QDRANT_URL ?? "http://127.0.0.1:25133"
export const QDRANT_COLLECTION = process.env.QDRANT_COLLECTION ?? "trakt_descriptions"
export const EMBED_DIM = 1536

export interface SemanticDoc {
  slug: string
  title: string
  tmdb_id?: number
  trakt_id?: number
  overview: string
  source: "popular" | "history" | "watchlist"
}

export async function embed(texts: string[]): Promise<number[][]> {
  const res = await fetch(EMBED_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: EMBED_MODEL, input: texts }),
    signal: AbortSignal.timeout(30000),
  })
  if (!res.ok) {
    const body = await res.text()
    throw new Error(`embeddings ${res.status} on ${EMBED_URL}: ${body.slice(0, 200)}`)
  }
  type Emb = { data: Array<{ embedding: number[] }> }
  const j = (await res.json()) as unknown as Emb
  return j.data.map((d) => d.embedding)
}

async function qdrant<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${QDRANT_URL}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  })
  const j = (await res.json()) as unknown as { status: string; result?: T; err?: string }
  if (res.status >= 300 || j.status === "error") {
    throw new Error(`qdrant ${method} ${path} -> ${res.status}: ${JSON.stringify(j).slice(0, 200)}`)
  }
  return j.result as T
}

export async function ensureCollection(): Promise<void> {
  const r = await qdrant<{ exists: boolean }>("GET", `/collections/${QDRANT_COLLECTION}/exists`)
  if (r?.exists) return
  await qdrant("PUT", `/collections/${QDRANT_COLLECTION}`, {
    vectors: { size: EMBED_DIM, distance: "Cosine" },
  })
}

/** Pure: map a doc + vector to a qdrant point. */
export function toPoint(doc: SemanticDoc, vector: number[]): { id: number; vector: number[]; payload: Record<string, unknown> } {
  // Deterministic numeric id from the slug so re-ingests upsert instead of duplicating.
  let h = 2166136261
  for (let i = 0; i < doc.slug.length; i++) {
    h ^= doc.slug.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return { id: h >>> 0, vector, payload: { ...doc } }
}

export async function upsertDocs(docs: SemanticDoc[]): Promise<number> {
  if (docs.length === 0) return 0
  await ensureCollection()
  const vectors = await embed(docs.map((d) => `${d.title}\n${d.overview}`))
  const points = docs.map((d, i) => toPoint(d, vectors[i]))
  await qdrant("PUT", `/collections/${QDRANT_COLLECTION}/points?wait=true`, { points })
  return points.length
}

export interface SemanticHit extends SemanticDoc {
  score: number
}

export async function semanticSearch(query: string, limit = 8): Promise<SemanticHit[]> {
  const [vector] = await embed([query])
  type Hit = { score: number; payload: SemanticDoc }
  const result = await qdrant<{ hits?: Hit[] } | Hit[]>("POST", `/collections/${QDRANT_COLLECTION}/points/search`, {
    vector,
    limit,
    with_payload: true,
  })
  const hits = Array.isArray(result) ? result : (result?.hits ?? [])
  return hits.map((h) => ({ ...h.payload, score: h.score }))
}

/**
 * Build the corpus: Trakt popular shows + the user's history/watchlist shows,
 * all with real overviews (extended=full). Dedupes by slug.
 */
export async function buildCorpus(popularLimit = 200, config?: import("./trakt.js").TraktConfig): Promise<SemanticDoc[]> {
  const trakt = await import("./trakt.js")
  const docs = new Map<string, SemanticDoc>()
  type FullShow = { title: string; overview: string; ids: { slug: string; tmdb?: number; trakt?: number } }
  const pop = await trakt.traktGet<FullShow[]>(`/shows/popular?extended=full&limit=${popularLimit}`, config)
  for (const s of pop) {
    if (!s.overview) continue
    docs.set(s.ids.slug, { slug: s.ids.slug, title: s.title, tmdb_id: s.ids.tmdb, trakt_id: s.ids.trakt, overview: s.overview, source: "popular" })
  }
  const mine = await trakt.traktGet<FullShow[]>(`/users/me/history/shows?extended=full&limit=100`, config)
  for (const h of mine) {
    const s = (h as unknown as { show?: FullShow }).show
    if (!s?.overview) continue
    docs.set(s.ids.slug, { slug: s.ids.slug, title: s.title, tmdb_id: s.ids.tmdb, trakt_id: s.ids.trakt, overview: s.overview, source: "history" })
  }
  return [...docs.values()]
}

/** Full rebuild: corpus → embed → upsert. Returns indexed count. */
export async function rebuildIndex(popularLimit = 200, config?: import("./trakt.js").TraktConfig): Promise<number> {
  const corpus = await buildCorpus(popularLimit, config)
  // Batch: 64 overviews per embedding call keeps payloads sane.
  let n = 0
  for (let i = 0; i < corpus.length; i += 64) {
    n += await upsertDocs(corpus.slice(i, i + 64))
  }
  return n
}
