/**
 * argos-shim — backwards-compat bridge into the local argos/xerj node (:25254).
 *
 * The node's _memory API creates namespaces with a 384-dim semantic_text
 * template, but the node's [embedding] lane is proxy/bge-m3 = 1024-dim — every
 * first store into a fresh namespace 400s with "embedding backend returned
 * width 1024, mapping requires 384". This shim pre-creates each namespace
 * index with dimensions=1024 before storing, so stores/recalls just work.
 *
 * (2026-11-08: .argos-memory-coreelec was rebuilt by hand with the 1024
 * mapping — this shim generalizes that fix to every namespace.)
 */
const ARGOS_BASE = process.env.ARGOS_BASE ?? "http://127.0.0.1:25254"
const EMBED_DIMS = 1024 // bge-m3 via proxy lane (ops/argos-node.toml)
const INDEX = (ns: string) => `.argos-memory-${ns}`

async function jsonFetch(path: string, init?: RequestInit): Promise<{ status: number; body: any }> {
  const res = await fetch(`${ARGOS_BASE}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
    signal: AbortSignal.timeout(30000),
  })
  let body: any = null
  try {
    body = await res.json()
  } catch {}
  return { status: res.status, body }
}

/** True if the namespace index exists. */
export async function namespaceExists(ns: string): Promise<boolean> {
  const { body } = await jsonFetch(`/_memory/${encodeURIComponent(ns)}`)
  return body?.exists === true
}

/** Create the namespace index with the embedder's real width (no-op if exists). */
export async function ensureNamespace(ns: string): Promise<boolean> {
  if (await namespaceExists(ns)) return false
  const { status, body } = await jsonFetch(`/${INDEX(ns)}`, {
    method: "PUT",
    body: JSON.stringify({ mappings: { properties: { text: { type: "semantic_text", dimensions: EMBED_DIMS } } } }),
  })
  if (status !== 200 && status !== 201) {
    // 400 "already exists" is a benign race
    if (!String(body?.error?.reason ?? "").includes("already exists")) {
      throw new Error(`ensureNamespace(${ns}) failed: ${status} ${JSON.stringify(body).slice(0, 200)}`)
    }
  }
  return true
}

/** Store a memory; pre-creates the namespace at the right width if needed. */
export async function remember(ns: string, text: string): Promise<unknown> {
  await ensureNamespace(ns)
  const { status, body } = await jsonFetch(`/_memory/${encodeURIComponent(ns)}`, {
    method: "POST",
    body: JSON.stringify({ text }),
  })
  if (status !== 200 && status !== 201) throw new Error(`remember failed: ${status} ${JSON.stringify(body).slice(0, 200)}`)
  return body
}

/** Recall by BM25 (default) or meaning (semantic). */
export async function recall(ns: string, query: string, semantic = false): Promise<Array<{ text?: string; [k: string]: unknown }>> {
  const params = new URLSearchParams({ q: query })
  if (semantic) params.set("semantic", "true")
  const { status, body } = await jsonFetch(`/_memory/${encodeURIComponent(ns)}?${params}`)
  if (status !== 200) throw new Error(`recall failed: ${status}`)
  return body?.entries ?? []
}
