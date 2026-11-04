/**
 * coreelec-mcp LIVE — headless HDMI-CEC control against the real box.
 *
 * Hits the live CoreELEC box (10.0.0.246) over SSH via kodi.sh. Requires the
 * box to be online and a CEC backend (cec-ctl or cec-client). Skips cleanly if
 * the box is unreachable so CI/offline runs don't fail.
 */

import { describe, it, expect } from "bun:test";
import * as kodi from "../src/kodi.ts";

const HOST = process.env.CORELEC_HOST ?? "10.0.0.246";

async function boxUp(): Promise<boolean> {
  try {
    const out = await kodi.sh("echo up", { host: HOST });
    return out.includes("up");
  } catch {
    return false;
  }
}

describe("cec live (box 246)", () => {
  it("discovers a CEC backend and scans the bus", async () => {
    if (!(await boxUp())) return;
    const out = await kodi.sh("command -v cec-ctl; command -v cec-client; ls /dev/cec0 2>/dev/null", { host: HOST });
    // At least one backend or the kernel device must be present to control TV/AVR.
    expect(out.length).toBeGreaterThan(0);
  });

  it("scans the CEC bus for TV and audio system", async () => {
    if (!(await boxUp())) return;
    const backend = await kodi.sh("command -v cec-ctl", { host: HOST });
    const scan = backend.includes("cec-ctl")
      ? await kodi.sh("cec-ctl --playback -D 2>&1 || cec-ctl -D 2>&1", { host: HOST })
      : await kodi.sh("echo 'scan' | cec-client -d 1 -s 2>&1", { host: HOST });
    // The chain TV (0) + audio system (5) should appear when HDMI-CEC is live.
    const hasTv = /Device\s+0:/.test(scan) || /device #0:/.test(scan);
    const hasAvr = /Device\s+5:/.test(scan) || /device #3:/.test(scan) || /Audio System/.test(scan);
    expect(hasTv || hasAvr).toBe(true);
  });
});