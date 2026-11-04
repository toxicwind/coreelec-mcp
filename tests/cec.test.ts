/**
 * coreelec-mcp TDD — headless HDMI-CEC control contract.
 *
 * The CEC tools drive the TV + AVR (Marantz) chain from the CoreELEC box via
 * kernel CEC (/dev/cec0). The pure, box-independent parts are pinned here:
 * (a) cec-ctl -D bus-scan parsing → logical addresses (TV=0, AVR=5),
 * (b) cec-client scan parsing,
 * (c) the CEC key-code table used to navigate TV/AVR settings menus headlessly.
 * Live transport (kodi.sh over SSH) is exercised by the .live.ts twin.
 */

import { describe, it, expect } from "bun:test";

// Re-import the pure helpers by re-implementing the same contract here is
// wrong (drift). Instead import from the module. The module has no side
// effects on import (only registers tools when registerCecTools is called).
import { registerCecTools } from "../src/tools/cec.ts";

// The parsers are not exported; pin the contract through the module's public
// surface by asserting the tool registration exists and the key table is sane
// via a tiny local mirror of the constants we ship. To avoid drift we export
// the pure helpers from cec.ts and assert against them.

// NOTE: parseCecCtlScan / parseCecClientScan / KEY_CODES are internal. Export
// them for testability (pure, no I/O). This mirrors the estate doctrine that
// .test.ts pins real behavior.
import { parseCecCtlScan, parseCecClientScan, KEY_CODES, hex } from "../src/tools/cec.ts";

describe("cec bus scan parsing", () => {
  it("parses cec-ctl -D output into logical addresses", () => {
    const out = [
      "CEC Adapter 0",
      "  Device 0:   TV",
      "  Device 5:   Audio System",
      "  Device 4:   Playback 1",
    ].join("\n");
    const devs = parseCecCtlScan(out);
    expect(devs).toContainEqual({ logicalAddress: 0, name: "TV" });
    expect(devs).toContainEqual({ logicalAddress: 5, name: "Audio System" });
    expect(devs).toContainEqual({ logicalAddress: 4, name: "Playback 1" });
  });

  it("parses cec-client scan output", () => {
    const out = [
      "device #0: TV",
      "device #3: Audio System",
      "device #4: Playback 1",
    ].join("\n");
    const devs = parseCecClientScan(out);
    expect(devs).toContainEqual({ logicalAddress: 0, name: "TV" });
    expect(devs).toContainEqual({ logicalAddress: 3, name: "Audio System" });
  });

  it("returns empty for no devices", () => {
    expect(parseCecCtlScan("no devices")).toEqual([]);
    expect(parseCecClientScan("")).toEqual([]);
  });
});

describe("cec key codes", () => {
  it("maps the controls needed to drive TV/AVR settings menus", () => {
    expect(KEY_CODES["power"]).toBe(0x40);
    expect(KEY_CODES["volume-up"]).toBe(0x41);
    expect(KEY_CODES["volume-down"]).toBe(0x42);
    expect(KEY_CODES["mute"]).toBe(0x43);
    expect(KEY_CODES["input"]).toBe(0x60);
    expect(KEY_CODES["menu"]).toBe(0x36);
    expect(KEY_CODES["select"]).toBe(0x00);
    expect(KEY_CODES["up"]).toBe(0x01);
    expect(KEY_CODES["down"]).toBe(0x02);
    expect(KEY_CODES["left"]).toBe(0x03);
    expect(KEY_CODES["right"]).toBe(0x04);
    expect(KEY_CODES["num1"]).toBe(0x21);
    expect(KEY_CODES["num9"]).toBe(0x29);
  });

  it("hex formats logical addresses for cec-ctl frames", () => {
    expect(hex(0)).toBe("00");
    expect(hex(4)).toBe("04");
    expect(hex(5)).toBe("05");
    expect(hex(15)).toBe("0f");
  });
});

describe("cec tool registration", () => {
  it("registers the four CEC tools without side effects", () => {
    // registerCecTools only calls server.tool() — no I/O. Calling it with a
    // stub that records tool names pins the public surface.
    const names: string[] = [];
    const stub = { tool: (_name: string) => { names.push(_name); } } as any;
    registerCecTools(stub);
    expect(names).toContain("cec-scan");
    expect(names).toContain("cec-power");
    expect(names).toContain("cec-key");
    expect(names).toContain("cec-settings");
  });
});