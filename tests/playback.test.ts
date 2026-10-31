/**
 * coreelec-mcp TDD — playback resolution contract.
 *
 * Redlight's `mode=playback.media` route is a *resolver*, not a direct play:
 * without `autoplay=true` it opens the sources picker (window 13007,
 * sources_results.xml) and waits for a user pick. The MCP must resolve
 * episode → playback URL with `autoplay=true` so the box auto-selects the
 * best cached source and starts Player.Open immediately.
 *
 * Test: a fake box that returns the redlight route chain — searchShow →
 * seasons → episodes → Player.Open — and assert the URL that Player.Open
 * receives carries `autoplay=true`.
 */

import { describe, it, expect } from "bun:test";
import * as kodi from "../src/kodi.ts";

// Fake box: JSON-RPC over http://10.0.0.246:8080/jsonrpc
const REAL = "http://10.0.0.246:8080/jsonrpc";

// Captured Player.Open payloads
const opened: { file: string }[] = [];

function fakeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = typeof input === "string" ? input : input.toString();
  const body = JSON.parse((init?.body as string) ?? "{}");
  const method = body.method as string;
  const params = body.params ?? {};

  let result: unknown = {};

  if (method === "Player.Open") {
    const file = params?.item?.file as string;
    opened.push({ file });
    result = { playing: true };
  } else if (method === "Player.GetActivePlayers") {
    result = [{ playerid: 0, type: "video" }];
  } else if (method === "Files.GetDirectory") {
    const dir = params?.directory as string;
    if (dir.includes("mode=build_tvshow_list") && dir.includes("query=Extras")) {
      result = {
        files: [
          {
            label: "Extras",
            file: "plugin://plugin.video.redlight/?mode=build_season_list&tmdb_id=2693",
            filetype: "directory",
            type: "directory",
          },
        ],
      };
    } else if (dir.includes("mode=build_season_list") && dir.includes("tmdb_id=2693")) {
      result = { files: [{ label: "Season 1", file: "plugin://plugin.video.redlight/?mode=build_episode_list&tmdb_id=2693&season=1", filetype: "directory", type: "directory" }] };
    } else if (dir.includes("mode=build_episode_list") && dir.includes("tmdb_id=2693") && dir.includes("season=1")) {
      result = {
        files: [
          { label: "1x01. Ben Stiller", episode: 1, file: "plugin://plugin.video.redlight/?mode=playback.media&media_type=episode&tmdb_id=2693&season=1&episode=1&playcount=0&episode_id=212166&media=media", filetype: "file", type: "episode" },
          { label: "1x06. Patrick Stewart", episode: 6, file: "plugin://plugin.video.redlight/?mode=playback.media&media_type=episode&tmdb_id=2693&season=1&episode=6&playcount=0&episode_id=212171&media=media", filetype: "file", type: "episode" },
        ],
      };
    }
  }

  return Promise.resolve(new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }), { status: 200 }));
}

describe("playByShow resolves to autoplay Player.Open", () => {
  it("opens the episode URL with autoplay=true", async () => {
    opened.length = 0;
    const orig = globalThis.fetch;
    globalThis.fetch = fakeFetch as typeof fetch;
    try {
      const r = await kodi.playByShow("Extras", 1, 6);
      expect(r.success).toBe(true);
      expect(r.showTitle).toBe("Extras");
      expect(opened.length).toBe(1);
      const url = opened[0].file;
      expect(url).toContain("mode=playback.media");
      expect(url).toContain("tmdb_id=2693");
      expect(url).toContain("season=1");
      expect(url).toContain("episode=6");
      // THE CONTRACT: autoplay=true so redlight auto-selects the best cached
      // source instead of showing the picker window.
      expect(url).toContain("autoplay=true");
    } finally {
      globalThis.fetch = orig;
    }
  });

  it("does NOT open without autoplay (regression: picker window instead of play)", async () => {
    opened.length = 0;
    const orig = globalThis.fetch;
    globalThis.fetch = fakeFetch as typeof fetch;
    try {
      // Simulate the OLD behaviour: Player.Open with the bare episode URL.
      // This must NOT be what playByShow does.
      await kodi.play("plugin://plugin.video.redlight/?mode=playback.media&media_type=episode&tmdb_id=2693&season=1&episode=6&playcount=0&episode_id=212171&media=media");
      expect(opened[0].file).not.toContain("autoplay=true");
    } finally {
      globalThis.fetch = orig;
    }
  });
});