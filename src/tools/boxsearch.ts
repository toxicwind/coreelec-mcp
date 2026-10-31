import { z } from "zod"
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { HOST_SCHEMA, errText } from "./media.js"

// ─── box search: read-only filesystem trio over the CoreELEC box ──────
// The box (armhf userland) cannot run bun/ffs — a pure-python3 trio engine
// (/storage/ffs-coreelec-mcp/server.py) IS the backbone, reached read-only
// over ssh. These tools search the box's filesystem (default /storage/.kodi).

const BOX_SSH = (host: string, pyargs: string[]): Promise<string> => {
  const cmd = [
    "sshpass", "-p", "coreelec", "ssh",
    "-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=/dev/null",
    "-o", "ConnectTimeout=8", `root@${host}`,
    `python3 /storage/ffs-coreelec-mcp/server.py`,
  ]
  return new Promise((resolve, reject) => {
    const proc = Bun.spawn(cmd, { stdin: "pipe", stdout: "pipe", stderr: "pipe" })
    const lines = [
      JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
      JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: pyargs[0] as string, arguments: JSON.parse(pyargs[1] as string) } }),
    ].join("\n") + "\n"
    proc.stdin.write(lines); proc.stdin.end()
    const timer = setTimeout(() => { try { proc.kill() } catch {} }, 45000)
    ;(async () => {
      const out = await new Response(proc.stdout).text()
      clearTimeout(timer)
      try { resolve(out) } catch { reject(new Error("box search failed")) }
    })()
  })
}

function lastJson(s: string): string {
  const blocks = s.split(/\n(?=Content-Length:)/).filter(b => b.trim())
  for (const b of [...blocks].reverse()) {
    const m = b.match(/\{\n[\s\S]*$/) || b.match(/(\{.*\})/s)
    if (m) { try { JSON.parse(m[1]); return m[1] } catch {} }
  }
  return "{}"
}

const SEARCH_ARGS = {
  root: z.string().optional().default("/storage/.kodi"),
  limit: z.number().optional().default(20),
  ...HOST_SCHEMA,
}

export function registerBoxSearchTools(server: McpServer) {
  server.tool(
    "box-search",
    "Fused trio search (BM25+AST+symbol) over the CoreELEC box filesystem (default /storage/.kodi). Read-only.",
    { query: z.string().describe("Search terms"), ...SEARCH_ARGS },
    async ({ query, root, limit, host }) => {
      try {
        const out = await BOX_SSH(host, ["coreelec_search", JSON.stringify({ query, root, limit })])
        return { content: [{ type: "text" as const, text: lastJson(out) }] }
      } catch (e) {
        return errText(e)
      }
    },
  )

  server.tool(
    "box-grep",
    "BM25 literal search over the CoreELEC box filesystem.",
    { query: z.string().describe("Literal terms to find"), ...SEARCH_ARGS },
    async ({ query, root, limit, host }) => {
      try {
        const out = await BOX_SSH(host, ["coreelec_grep", JSON.stringify({ query, root, limit })])
        return { content: [{ type: "text" as const, text: lastJson(out) }] }
      } catch (e) {
        return errText(e)
      }
    },
  )

  server.tool(
    "box-ast",
    "Python AST symbol search (classes/functions) over the CoreELEC box filesystem.",
    { pattern: z.string().describe("Symbol name substring"), ...SEARCH_ARGS },
    async ({ pattern, root, limit, host }) => {
      try {
        const out = await BOX_SSH(host, ["coreelec_ast", JSON.stringify({ pattern, root, limit })])
        return { content: [{ type: "text" as const, text: lastJson(out) }] }
      } catch (e) {
        return errText(e)
      }
    },
  )
}
