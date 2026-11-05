import { z } from "zod"
import * as kodi from "../kodi.js"
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { HOST_SCHEMA, text, errText } from "./media.js"

export function registerDiagTools(server: McpServer) {
  server.tool(
    "playback-status",
    "What is currently playing on the TV/box right now: active player state, current item title, position, percentage, speed, and video/audio stream details (codec, resolution, channels). Use to answer 'what's on', check whether playback started, is paused, or stalled.",
    HOST_SCHEMA,
    async ({ host }) => {
      try {
        const cfg = { host }
        const players = await kodi.rpc("Player.GetActivePlayers", {}, cfg)
        if (!players.result?.length) return text({ playing: false })
        const pid = players.result[0].playerid
        const [item, props] = await Promise.all([
          kodi.rpc("Player.GetItem", { playerid: pid, properties: ["title", "year"] }, cfg),
          kodi.rpc("Player.GetProperties", { playerid: pid, properties: ["percentage", "speed", "time", "audiostreams", "currentaudiostream", "videostreams"] }, cfg),
        ])
        return text({ playing: true, item: item.result?.item, ...props.result })
      } catch (e) {
        return errText(e)
      }
    },
  )

  server.tool(
    "box-health",
    "Snapshot box diagnostics: load average, memory, CPU temperature. Use when the Kodi UI feels laggy.",
    HOST_SCHEMA,
    async ({ host }) => {
      try {
        const [load, mem, temp] = await Promise.all([
          kodi.sh("cat /proc/loadavg"),
          kodi.sh("free -m | sed -n 2p"),
          kodi.sh("cat /sys/class/thermal/thermal_zone0/temp"),
        ])
        return text({ load: load.trim(), memory: mem.trim(), cpuTemp: temp.trim() })
      } catch (e) {
        return errText(e)
      }
    },
  )
}
