// bun entrypoint — auto-import shim + CLI routing
import * as kodi from "../src/kodi.js"
import * as trakt from "../src/trakt.js"
import * as sem from "../src/semsearch.js"
const { VERSION } = kodi

// Bun.argv is reliable; process.argv may be empty in some bun versions
const args = (typeof Bun !== "undefined" ? Bun.argv.slice(2) : process.argv.slice(2)) as string[]
const cfg: kodi.KodiConfig = {}
const hostArg = args.find((a) => a.startsWith("--host="))
if (hostArg) cfg.host = hostArg.split("=")[1]

if (args[0] === "play") {
  kodi.playByShow(args[1], parseInt(args[2]), parseInt(args[3]), cfg).then(
    (r) => console.log(JSON.stringify(r, null, 2)),
    (e) => { console.error(e.message); process.exit(1) },
  )
} else if (args[0] === "play-tmdb") {
  kodi.playByTmdb(args[1], parseInt(args[2], 10), parseInt(args[3], 10), cfg).then((r) => console.log(JSON.stringify(r, null, 2)))
} else if (args[0] === "search") {
  kodi.searchShow(args[1], cfg).then((r) => console.log(JSON.stringify(r, null, 2)))
} else if (args[0] === "seasons") {
  kodi.seasons(args[1], cfg).then((r) => console.log(JSON.stringify(r, null, 2)))
} else if (args[0] === "episodes") {
  kodi.episodes(args[1], parseInt(args[2]), cfg).then((r) => console.log(JSON.stringify(r, null, 2)))
} else if (args[0] === "discover") {
  kodi.discoverShow(args[1], cfg).then((r) => console.log(JSON.stringify(r, null, 2)))
} else if (args[0] === "health") {
  const [load, mem, temp, players] = await Promise.all([
    kodi.sh("cat /proc/loadavg"),
    kodi.sh("free -m | sed -n 2p"),
    kodi.sh("cat /sys/class/thermal/thermal_zone0/temp"),
    kodi.rpc("Player.GetActivePlayers", {}, cfg).then((r) => r.result).catch(() => []),
  ])
  const active = (players as Array<{ type?: string }>)?.[0]?.type ?? "idle"
  console.log(JSON.stringify({ load: load.trim(), memory: mem.trim(), cpuTempC: (parseInt(temp.trim(), 10) / 1000).toFixed(1), playback: active }, null, 2))
} else if (args[0] === "history") {
  trakt.history(null, parseInt(args[1] ?? "10", 10), cfg).then((r) => console.log(JSON.stringify(r, null, 2)))
} else if (args[0] === "last") {
  trakt.history(null, 1, cfg).then((r) => console.log(JSON.stringify(r, null, 2)))
} else if (args[0] === "audit") {
  trakt.auditShow(args[1], 25, cfg).then((r) => console.log(JSON.stringify(r, null, 2)))
} else if (args[0] === "recent") {
  trakt.boxRecentPlayed(parseInt(args[1] ?? "10", 10), cfg).then((r) => console.log(JSON.stringify(r, null, 2)))
} else if (args[0] === "semsearch") {
  sem.semanticSearch(args.slice(1).join(" "), 8).then((r) => console.log(JSON.stringify(r, null, 2)))
} else if (args[0] === "index-trakt") {
  sem.rebuildIndex(parseInt(args[1] ?? "200", 10)).then((r) => console.log(JSON.stringify({ indexed: r }, null, 2)))
} else {
  console.log(`CoreELEC MCP v${VERSION}
Usage: bun bin/coreelec-mcp.ts play|search|seasons|episodes|discover|history|last|audit|recent|semsearch|index-trakt ...`)
}
