/**
 * coreelec-mcp — MCP server for CoreELEC / Kodi operations.
 * Tool registrations live in src/tools/* — this file is wiring only.
 * Uses bun as runtime (see bin/coreelec-mcp.ts entrypoint).
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { registerMediaTools } from "./src/tools/media.js"
import { registerDiagTools } from "./src/tools/diag.js"
import { registerBoxSearchTools } from "./src/tools/boxsearch.js"
import { registerTraktTools } from "./src/tools/trakt.js"
import { registerCecTools } from "./src/tools/cec.js"
import { registerArgosTools } from "./src/tools/argos.js"

const server = new McpServer({
  name: "coreelec",
  version: "0.1.0",
})

registerMediaTools(server)
registerDiagTools(server)
registerBoxSearchTools(server)
registerTraktTools(server)
registerCecTools(server)
registerArgosTools(server)

// Start server
const transport = new StdioServerTransport()
await server.connect(transport)
console.error("coreelec-mcp server running on stdio")
