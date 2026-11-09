import { z } from "zod"
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { remember, recall } from "../argos-shim.js"
import { text, errText } from "./media.js"

export function registerArgosTools(server: McpServer) {
  server.tool(
    "argos-remember",
    "Store a durable memory in the local argos/xerj node (namespaced, semantic recall). Use for box/playback findings worth remembering.",
    { namespace: z.string().min(1).describe("Memory namespace, e.g. coreelec"), text: z.string().min(1).describe("The memory text to store") },
    async ({ namespace, text: body }) => {
      try {
        return text(await remember(namespace, body))
      } catch (e) {
        return errText(e)
      }
    },
  )

  server.tool(
    "argos-recall",
    "Recall memories from the local argos/xerj node by keyword (default) or by meaning (semantic:true).",
    { namespace: z.string().min(1).describe("Memory namespace, e.g. coreelec"), query: z.string().min(1).describe("Query text"), semantic: z.boolean().optional().describe("Recall by meaning instead of keyword") },
    async ({ namespace, query, semantic }) => {
      try {
        return text(await recall(namespace, query, semantic ?? false))
      } catch (e) {
        return errText(e)
      }
    },
  )
}
