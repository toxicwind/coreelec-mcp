import * as kodi from "./src/kodi.ts"

const t0 = Date.now()
const r = await kodi.playByMovie("Idiocracy", { timeoutMs: 15000 })
console.log("elapsed_ms", Date.now() - t0)
console.log(JSON.stringify(r, null, 2))
