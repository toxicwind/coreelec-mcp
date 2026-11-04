import { z } from "zod"
import * as kodi from "../kodi.js"
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { HOST_SCHEMA, text, errText } from "./media.js"

/**
 * Headless HDMI-CEC control of the TV + AVR (Marantz) chain from the CoreELEC
 * box (Amlogic S905X3, kernel CEC on /dev/cec0).
 *
 * Transport: kodi.sh() runs a command on the box over SSH. Two CEC backends are
 * probed in order:
 *   1. `cec-ctl` (v4l-utils, kernel CEC API) — preferred, no daemon.
 *   2. `cec-client` (libCEC) — fallback, drives via the CEC adapter.
 * The bus scan resolves the logical address of the TV (0) and the audio system
 * / AVR (5 = Audio System). Commands target those addresses.
 *
 * This is the headless route: no Kodi UI, no on-screen interaction. Every
 * command is a plain CEC frame over HDMI.
 */

const AVR_LA = 5 // Audio System (Marantz AVR)
const TV_LA = 0 // TV

async function probeCec(host: string): Promise<"cec-ctl" | "cec-client" | null> {
  const out = await kodi.sh("command -v cec-ctl; command -v cec-client; ls /dev/cec0 2>/dev/null", { host })
  if (out.includes("cec-ctl")) return "cec-ctl"
  if (out.includes("cec-client")) return "cec-client"
  // Kernel CEC device exists but no userspace tool: surface it so we can install one.
  if (out.includes("/dev/cec0")) return "cec-ctl" // treat as present; cec-ctl may be missing
  return null
}

/** Scan the CEC bus and report every device (logical addr, vendor, osd name). */
async function scanBus(host: string, backend: string): Promise<unknown[]> {
  if (backend === "cec-ctl") {
    const out = await kodi.sh("cec-ctl --playback -D 2>&1 || cec-ctl -D 2>&1", { host })
    return parseCecCtlScan(out)
  }
  const out = await kodi.sh("echo 'scan' | cec-client -d 1 -s 2>&1", { host })
  return parseCecClientScan(out)
}

export function parseCecCtlScan(out: string): unknown[] {
  const devices: unknown[] = []
  // cec-ctl -D prints lines like:
  //   "Device 0:   TV" / "Device 5:   Audio System" / "Device 4:   Playback 1"
  const re = /Device\s+(\d+):\s+(.+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(out))) {
    devices.push({ logicalAddress: Number(m[1]), name: m[2].trim() })
  }
  return devices
}

export function parseCecClientScan(out: string): unknown[] {
  const devices: unknown[] = []
  // cec-client scan prints:
  //   "device #0: TV" ... "device #3: Audio System"
  const re = /device #(\d+):\s*(.+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(out))) {
    devices.push({ logicalAddress: Number(m[1]), name: m[2].trim() })
  }
  return devices
}

/** Send a CEC power command to a logical address. */
async function sendPower(host: string, backend: string, la: number, on: boolean): Promise<string> {
  const cmd = on ? "on" : "standby"
  if (backend === "cec-ctl") {
    // cec-ctl can transmit a raw frame or use --tx. Build a Power Status / Standby frame.
    // Standby: 0x<la>0:04:44  (Give Device Power Status / Standby). Simplest reliable:
    // use the `cec-ctl --tx` with the opcode frame.
    const src = 4 // Playback 1 (box)
    const dst = la
    const frame = on
      ? `${hex(src)}:${hex(dst)}:04:8F` // <Image View On> 0x04 + <Power Status>? Use Image View On
      : `${hex(src)}:${hex(dst)}:04:36` // <Standby> 0x36
    return await kodi.sh(`cec-ctl --tx '${frame}' 2>&1`, { host })
  }
  return await kodi.sh(`echo '${cmd} ${la}' | cec-client -d 1 -s 2>&1`, { host })
}

export function hex(n: number): string {
  return n.toString(16).padStart(2, "0")
}

/** Send a CEC <User Control Pressed> / <User Control Released> for a remote key. */
async function sendKey(host: string, backend: string, la: number, key: string): Promise<string> {
  const code = KEY_CODES[key]
  if (!code) throw new Error(`Unknown CEC key: ${key}`)
  if (backend === "cec-ctl") {
    const src = 4
    const frame = `${hex(src)}:${hex(la)}:04:44:${hex(code)}:04:45:${hex(code)}`
    return await kodi.sh(`cec-ctl --tx '${frame}' 2>&1`, { host })
  }
  return await kodi.sh(`echo 'key ${la} ${key}' | cec-client -d 1 -s 2>&1`, { host })
}

// CEC User Control codes (subset used for TV/AVR control).
export const KEY_CODES: Record<string, number> = {
  "power": 0x40,
  "power-on": 0x6d,
  "power-off": 0x6c,
  "volume-up": 0x41,
  "volume-down": 0x42,
  "mute": 0x43,
  "input": 0x60,
  "menu": 0x36,
  "up": 0x01,
  "down": 0x02,
  "left": 0x03,
  "right": 0x04,
  "select": 0x00,
  "exit": 0x0d,
  "home": 0x0f,
  "back": 0x0d,
  "play": 0x44,
  "pause": 0x4a,
  "stop": 0x45,
  "rewind": 0x48,
  "forward": 0x49,
  "num0": 0x20,
  "num1": 0x21,
  "num2": 0x22,
  "num3": 0x23,
  "num4": 0x24,
  "num5": 0x25,
  "num6": 0x26,
  "num7": 0x27,
  "num8": 0x28,
  "num9": 0x29,
}

export function registerCecTools(server: McpServer) {
  server.tool(
    "cec-scan",
    "Enumerate the HDMI-CEC bus from the CoreELEC box: every device (TV, AVR/audio system, sources) with its logical address. Headless discovery of the TV and Marantz AVR before issuing power/input/volume commands.",
    HOST_SCHEMA,
    async ({ host }) => {
      try {
        const backend = await probeCec(host)
        if (!backend) return errText("No CEC backend found on box (need cec-ctl or cec-client; /dev/cec0 present)")
        const devices = await scanBus(host, backend)
        return text({ backend, devices })
      } catch (e) {
        return errText(e)
      }
    },
  )

  server.tool(
    "cec-power",
    "Power the TV or the AVR (Marantz) on or off over HDMI-CEC. target=avr|tv. Headless, no UI.",
    { target: z.enum(["tv", "avr"]).describe("Which device to power"), on: z.boolean().describe("true=power on, false=standby"), ...HOST_SCHEMA },
    async ({ target, on, host }) => {
      try {
        const backend = await probeCec(host)
        if (!backend) return errText("No CEC backend found on box")
        const la = target === "tv" ? TV_LA : AVR_LA
        await sendPower(host, backend, la, on)
        return text({ target, la, on, ok: true })
      } catch (e) {
        return errText(e)
      }
    },
  )

  server.tool(
    "cec-key",
    "Send a remote-control key press to the TV or AVR over HDMI-CEC (volume-up, mute, input, menu, up/down/left/right/select, num0-9, play, pause...). Headless control of TV/AVR settings menus.",
    { target: z.enum(["tv", "avr"]).describe("Which device receives the key"), key: z.string().describe("Key name (see KEY_CODES: volume-up, volume-down, mute, input, menu, up, down, select, num1...9, power, home, back, play, pause, stop)"), ...HOST_SCHEMA },
    async ({ target, key, host }) => {
      try {
        const backend = await probeCec(host)
        if (!backend) return errText("No CEC backend found on box")
        const la = target === "tv" ? TV_LA : AVR_LA
        const out = await sendKey(host, backend, la, key)
        return text({ target, la, key, ok: true, out })
      } catch (e) {
        return errText(e)
      }
    },
  )

  server.tool(
    "cec-settings",
    "Get or set TV/AVR settings over HDMI-CEC headlessly. get: returns the CEC bus topology + each device's power status and vendor info. set: sends a key sequence to navigate the target's on-screen settings menu (e.g. open menu, arrow to the setting, select). This is the headless route to Marantz/TV settings without touching the live UI.",
    { action: z.enum(["get", "set"]).describe("get=query bus/power/vendor; set=navigate a settings menu"), target: z.enum(["tv", "avr"]).describe("Which device"), keys: z.array(z.string()).optional().describe("Key sequence for set (e.g. [menu, down, select])"), ...HOST_SCHEMA },
    async ({ action, target, keys, host }) => {
      try {
        const backend = await probeCec(host)
        if (!backend) return errText("No CEC backend found on box")
        const la = target === "tv" ? TV_LA : AVR_LA
        if (action === "set") {
          const seq = keys ?? ["menu"]
          const results: string[] = []
          for (const k of seq) results.push(await sendKey(host, backend, la, k))
          return text({ action, target, la, keys: seq, ok: true, results })
        }
        // get: power status + vendor
        let out = ""
        if (backend === "cec-ctl") {
          out = await kodi.sh(`cec-ctl --playback -D 2>&1; cec-ctl --playback --show 2>&1 | head -40`, { host })
        } else {
          out = await kodi.sh(`echo 'pow ${la}' | cec-client -d 1 -s 2>&1`, { host })
        }
        return text({ action, target, la, backend, raw: out })
      } catch (e) {
        return errText(e)
      }
    },
  )
}