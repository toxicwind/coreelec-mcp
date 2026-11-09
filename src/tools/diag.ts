import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import * as kodi from "../kodi.js"
import { HOST_SCHEMA, text, errText } from "./media.js"

// Trim a full URL to just the basename for display
function trimUrl(url: string): string {
  if (!url) return url
  try {
    const q = url.split("?")[0]
    const b = q.split("/").pop() ?? q
    return b.length > 60 ? b.slice(0, 57) + "…" : b
  } catch {
    return url.length > 60 ? url.slice(0, 57) + "…" : url
  }
}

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
        const [item, props, streams] = await Promise.all([
          kodi.rpc("Player.GetItem", { playerid: pid, properties: ["title", "year", "file"] }, cfg),
          kodi.rpc("Player.GetProperties", { playerid: pid, properties: ["percentage", "speed", "time", "totaltime"] }, cfg),
          kodi.rpc("Player.GetProperties", { playerid: pid, properties: ["audiostreams", "videostreams"] }, cfg),
        ])
        const audioRaw = (streams.result?.audiostreams ?? []) as Array<Record<string, unknown>>
        const videoRaw = (streams.result?.videostreams ?? []) as Array<Record<string, unknown>>
        const result: Record<string, unknown> = {
          playing: true,
          item: {
            title: item.result?.item?.title,
            year: item.result?.item?.year,
            file: trimUrl(item.result?.item?.file ?? ""),
            type: item.result?.item?.type,
          },
          ...props.result,
        }
        const audio = audioRaw.map((s) => ({
          codec: s.codec,
          channels: s.channels,
          language: s.language,
        }))
        if (audio.length > 0) result.audioStreams = audio
        const video = videoRaw.map((s) => ({
          codec: s.codec,
          width: s.width,
          height: s.height,
          aspect: s.aspect,
        }))
        if (video.length > 0) result.videoStreams = video
        return text(result)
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
