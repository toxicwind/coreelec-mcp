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

function fakeFetch(input: string | URL, init?: RequestInit): Promise<Response> {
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
    // Real redlight TV search route (verified live 2026-10-31): returns
    // build_season_list&tmdb_id items directly once TMDB API key is working.
    if (dir.includes("mode=build_tvshow_list") && dir.includes("action=tmdb_tv_search") && dir.includes("query=Extras")) {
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
      // Detached kick contract: the tool returns started=true immediately and
      // the resolver (Player.Open + picker self-completion) runs in the
      // background so the response never blocks on 20-70s scrapes.
      expect(r.started).toBe(true);
      expect(r.showTitle).toBe("Extras");
      expect(r.openedFile).toContain("autoplay=true");
      await new Promise((resolve) => setTimeout(resolve, 5));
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

describe("playByMovie kicks the resolver detached", () => {
  it("returns started=true with autoplay movie URL and self-completes the picker", async () => {
    const calls: string[] = [];
    let pickerClosed = false;
    const fake = (input: string | URL, init?: RequestInit): Promise<Response> => {
      const body = JSON.parse((init?.body as string) ?? "{}");
      const method = body.method as string;
      const params = body.params ?? {};
      calls.push(method);
      let result: unknown = {};
      if (method === "Player.Open") {
        result = { playing: true };
      } else if (method === "Files.GetDirectory") {
        const dir = params?.directory as string;
        if (dir.includes("mode=build_movie_list") && dir.includes("action=tmdb_movies_search") && dir.includes("query=Idiocracy")) {
          result = {
            files: [{ label: "Idiocracy (2006)", file: "plugin://plugin.video.redlight/?mode=build_episode_list_placeholder&tmdb_id=7512", filetype: "file", type: "movie" }],
          };
        } else {
          result = { files: [] };
        }
      } else if (method === "GUI.GetProperties") {
        result = { currentwindow: { id: pickerClosed ? 10000 : 13007, label: pickerClosed ? "Home" : "sources_results" } };
      } else if (method === "Input.Select") {
        pickerClosed = true;
        result = "OK";
      } else if (method === "Player.GetActivePlayers") {
        result = pickerClosed ? [{ playerid: 1, type: "video" }] : [];
      }
      return Promise.resolve(new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }), { status: 200 }));
    };
    const orig = globalThis.fetch;
    globalThis.fetch = fake as typeof fetch;
    try {
      // THE CONTRACT (live regression 2026-10-30): autoplay=true does not
      // always fire — the picker (13007) opened and hung until Enter. The
      // detached resolver kick must self-complete it via Input.Select and
      // confirm playback — with fast poll timing in tests.
      const r = await kodi.playByMovie("Idiocracy", undefined, { pollSeconds: 5, intervalMs: 1, settleMs: 1 });
      expect(r.started).toBe(true);
      expect(r.movieTitle).toBe("Idiocracy (2006)");
      expect(r.tmdbId).toBe("7512");
      expect(r.file).toContain("mode=playback.media");
      expect(r.file).toContain("media_type=movie");
      expect(r.file).toContain("autoplay=true");
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(calls).toContain("Input.Select");
    } finally {
      globalThis.fetch = orig;
    }
  });
});

describe("playByMovie resolves a real tmdb_id past collection entries (2026-11-07 regression)", () => {
  it("skips a `mode=open_movieset_choice` collection (no tmdb_id) and plays the concrete movie", async () => {
    const opened: string[] = [];
    const fake = (input: string | URL, init?: RequestInit): Promise<Response> => {
      const body = JSON.parse((init?.body as string) ?? "{}");
      const method = body.method as string;
      const params = body.params ?? {};
      let result: unknown = {};
      if (method === "Player.Open") {
        opened.push((params?.item?.file as string) ?? "");
        result = { playing: true };
      } else if (method === "Files.GetDirectory") {
        const dir = params?.directory as string;
        // Real redlight search returns the COLLECTION first (open_movieset_choice,
        // key_id, NO tmdb_id) then the concrete movie with tmdb_id. The old code
        // took movies[0] blind and threw "No tmdb_id in: ...key_id=353325".
        // searchMovie double-encodes: query value pre-encoded, whole path encoded.
        if (dir.includes("query%3DJoe%2520Dirt")) {
          result = {
            files: [
              { label: "Joe Dirt", file: "plugin://plugin.video.eternal/?mode=open_movieset_choice&key_id=353325&name=Joe+Dirt+Collection&is_external=True", filetype: "file", type: "movie" },
              { label: "Joe Dirt (2001)", file: "plugin://plugin.video.eternal/?mode=playback.media&media_type=movie&tmdb_id=10956&is_external=True", filetype: "file", type: "movie" },
            ],
          };
        } else {
          result = { files: [] };
        }
      } else if (method === "XBMC.GetInfoBooleans") {
        result = { "Window.Property(redlight.sources_busy)": false, "Window.Property(redlight.resolve_busy)": false, "Window.Property(redlight.play_opening)": false };
      } else if (method === "GUI.GetProperties") {
        result = { currentwindow: { id: 10000, label: "Home" } };
      } else if (method === "Player.GetActivePlayers") {
        result = [{ playerid: 1, type: "video" }];
      }
      return Promise.resolve(new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }), { status: 200 }));
    };
    const orig = globalThis.fetch;
    globalThis.fetch = fake as typeof fetch;
    try {
      const r = await kodi.playByMovie("Joe Dirt", undefined, { pollSeconds: 4, intervalMs: 1, settleMs: 1 });
      // Must resolve tmdb_id 10956 (the real 2001 movie), NOT the collection.
      expect(r.tmdbId).toBe("10956");
      expect(r.movieTitle).toBe("Joe Dirt (2001)");
      expect(r.file).toContain("tmdb_id=10956");
      await new Promise((resolve) => setTimeout(resolve, 10));
      // Player.Open must carry the concrete movie's playback.media URL.
      expect(opened.length).toBeGreaterThan(0);
      if (opened.length) {
        expect(opened[0]).toContain("tmdb_id=10956");
        expect(opened[0]).toContain("autoplay=true");
      }
    } finally {
      globalThis.fetch = orig;
    }
  });

  it("throws a clear error when search returns ONLY collections (nothing playable)", async () => {
    const fake = (input: string | URL, init?: RequestInit): Promise<Response> => {
      const body = JSON.parse((init?.body as string) ?? "{}");
      const method = body.method as string;
      let result: unknown = {};
      if (method === "Files.GetDirectory") {
        result = {
          files: [
            { label: "Some Collection", file: "plugin://plugin.video.eternal/?mode=open_movieset_choice&key_id=999&name=Some+Collection&is_external=True", filetype: "file", type: "movie" },
          ],
        };
      } else {
        result = { files: [] };
      }
      return Promise.resolve(new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }), { status: 200 }));
    };
    const orig = globalThis.fetch;
    globalThis.fetch = fake as typeof fetch;
    try {
      await expect(kodi.playByMovie("Nope")).rejects.toThrow(/only collections/i);
    } finally {
      globalThis.fetch = orig;
    }
  });
});

describe("playByMovie matches by optional year in the query (2026-11-07)", () => {
  it("plays the exact-title/YYYY entry when a year is given (e.g. 'Joe Dirt (2001)'), not a different film", async () => {
    const opened: string[] = [];
    const fake = (input: string | URL, init?: RequestInit): Promise<Response> => {
      const body = JSON.parse((init?.body as string) ?? "{}");
      const method = body.method as string;
      const params = body.params ?? {};
      let result: unknown = {};
      if (method === "Player.Open") {
        opened.push((params?.item?.file as string) ?? "");
        result = { playing: true };
      } else if (method === "Files.GetDirectory") {
        const dir = params?.directory as string;
        if (dir.includes("query%3DJoe%2520Dirt%25202001")) {
          // Multiple films share "Joe Dirt": a different-year one and the real
          // 2001 film must be picked when the query includes 2001.
          result = {
            files: [
              { label: "Joe Dirt 2", file: "plugin://plugin.video.eternal/?mode=playback.media&media_type=movie&tmdb_id=210296&is_external=True", filetype: "file", type: "movie" },
              { label: "Joe Dirt", file: "plugin://plugin.video.eternal/?mode=playback.media&media_type=movie&tmdb_id=10956&is_external=True", filetype: "file", type: "movie" },
            ],
          };
        } else {
          result = { files: [] };
        }
      } else if (method === "XBMC.GetInfoBooleans") {
        result = { "Window.Property(redlight.sources_busy)": false, "Window.Property(redlight.resolve_busy)": false, "Window.Property(redlight.play_opening)": false };
      } else if (method === "GUI.GetProperties") {
        result = { currentwindow: { id: 10000, label: "Home" } };
      } else if (method === "Player.GetActivePlayers") {
        result = [{ playerid: 1, type: "video" }];
      }
      return Promise.resolve(new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }), { status: 200 }));
    };
    const orig = globalThis.fetch;
    globalThis.fetch = fake as typeof fetch;
    try {
      const r = await kodi.playByMovie("Joe Dirt 2001", undefined, { pollSeconds: 4, intervalMs: 1, settleMs: 1 });
      expect(r.tmdbId).toBe("10956");
      expect(r.file).toContain("tmdb_id=10956");
    } finally {
      globalThis.fetch = orig;
    }
  });
});

describe("pollPlayback completes the sources picker", () => {
  it("sends Input.Select when the picker window (13007) is up and reports playing", async () => {
    const calls: string[] = [];
    let pickerClosed = false;
    const fake = (input: string | URL, init?: RequestInit): Promise<Response> => {
      const body = JSON.parse((init?.body as string) ?? "{}");
      const method = body.method as string;
      calls.push(method);
      let result: unknown = {};
      if (method === "Player.Open") {
        result = { playing: true };
      } else if (method === "GUI.GetProperties") {
        result = { currentwindow: { id: pickerClosed ? 10000 : 13007, label: pickerClosed ? "Home" : "sources_results" } };
      } else if (method === "Input.Select") {
        pickerClosed = true;
        result = "OK";
      } else if (method === "Player.GetActivePlayers") {
        result = pickerClosed ? [{ playerid: 1, type: "video" }] : [];
      }
      return Promise.resolve(new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }), { status: 200 }));
    };
    const orig = globalThis.fetch;
    globalThis.fetch = fake as typeof fetch;
    try {
      // THE CONTRACT (live-verified regression 2026-10-30): autoplay=true does
      // not always fire — the resolver opened the sources picker and hung until
      // Enter. pollPlayback must detect window 13007, complete the selection
      // via Input.Select, and report playback.
      const r = await kodi.play(
        "plugin://plugin.video.redlight/?mode=playback.media&media_type=movie&tmdb_id=894205&is_external=False&autoplay=true",
        undefined,
        { pollSeconds: 5, intervalMs: 1, settleMs: 1 },
      );
      expect(calls).toContain("Input.Select");
      expect(r.playing).toBe(true);
    } finally {
      globalThis.fetch = orig;
    }
  });

  it("does not press Enter when no picker opens", async () => {
    const calls: string[] = [];
    const fake = (input: string | URL, init?: RequestInit): Promise<Response> => {
      const body = JSON.parse((init?.body as string) ?? "{}");
      const method = body.method as string;
      calls.push(method);
      let result: unknown = {};
      if (method === "Player.Open") result = { playing: true };
      else if (method === "GUI.GetProperties") result = { currentwindow: { id: 10000, label: "Home" } };
      else if (method === "Player.GetActivePlayers") result = [{ playerid: 1, type: "video" }];
      return Promise.resolve(new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }), { status: 200 }));
    };
    const orig = globalThis.fetch;
    globalThis.fetch = fake as typeof fetch;
    try {
      const r = await kodi.play("plugin://plugin.video.redlight/?mode=playback.media&media_type=movie&tmdb_id=894205", undefined, { pollSeconds: 5, intervalMs: 1, settleMs: 1 });
      expect(calls).not.toContain("Input.Select");
      expect(r.playing).toBe(true);
    } finally {
      globalThis.fetch = orig;
    }
  });
});

describe("pollPlayback completes redlight's resume prompt", () => {
  it("sends Input.Select when sources_playback.xml shows a focused Resume control", async () => {
    const calls: string[] = [];
    let resumed = false;
    const fake = (input: string | URL, init?: RequestInit): Promise<Response> => {
      const body = JSON.parse((init?.body as string) ?? "{}");
      const method = body.method as string;
      calls.push(method);
      let result: unknown = {};
      if (method === "Player.Open") {
        result = { playing: true };
      } else if (method === "XBMC.GetInfoBooleans") {
        // Resume window is up until we confirm, then playback starts.
        result = { "Window.IsActive(sources_playback.xml)": !resumed, "Window.IsActive(sources_results.xml)": false, "Window.IsVisible(sources_results.xml)": false };
      } else if (method === "GUI.GetProperties") {
        result = { currentwindow: { id: 13003, label: "sources_playback" }, currentcontrol: { label: resumed ? "" : "Resume 34%" } };
      } else if (method === "Input.Select") {
        resumed = true;
        result = "OK";
      } else if (method === "Player.GetActivePlayers") {
        result = resumed ? [{ playerid: 1, type: "video" }] : [];
      }
      return Promise.resolve(new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }), { status: 200 }));
    };
    const orig = globalThis.fetch;
    globalThis.fetch = fake as typeof fetch;
    try {
      // THE CONTRACT (live regression 2026-10-31): a resume point made play-next
      // open redlight's SourcesPlayback resume prompt ("Resume 34%") instead of
      // starting playback; pollPlayback only completed the sources_results picker,
      // so playback stalled until a manual Enter. It must auto-confirm Resume.
      const r = await kodi.play(
        "plugin://plugin.video.redlight/?mode=playback.media&media_type=episode&tmdb_id=97&season=4&episode=19&playcount=0&episode_id=4530&media=media&autoplay=true",
        undefined,
        { pollSeconds: 5, intervalMs: 1, settleMs: 1 },
      );
      expect(calls).toContain("Input.Select");
      expect(calls).toContain("XBMC.GetInfoBooleans");
      expect(r.playing).toBe(true);
    } finally {
      globalThis.fetch = orig;
    }
  });
});

describe("fireIdempotentPlay respects the scrape lock (the 'Source search already running' loop)", () => {
  it("does NOT call Player.Open when redlight.sources_busy is held — completes the existing flow instead", async () => {
    const calls: string[] = [];
    let busy = true;
    const fake = (input: string | URL, init?: RequestInit): Promise<Response> => {
      const body = JSON.parse((init?.body as string) ?? "{}");
      const method = body.method as string;
      calls.push(method);
      let result: unknown = {};
      if (method === "Player.Open") {
        result = { playing: true };
      } else if (method === "XBMC.GetInfoBooleans") {
        // Busy lock held (+ resolve/play_opening clear). The scrape is in flight.
        result = { "Window.Property(redlight.sources_busy)": busy, "Window.Property(redlight.resolve_busy)": false, "Window.Property(redlight.play_opening)": false };
      } else if (method === "Player.GetActivePlayers") {
        // A prior scrape eventually starts playback (it was already running).
        result = [{ playerid: 1, type: "video" }];
      }
      return Promise.resolve(new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }), { status: 200 }));
    };
    const orig = globalThis.fetch;
    globalThis.fetch = fake as typeof fetch;
    try {
      // THE CONTRACT (live regression 2026-10-31): while a scrape holds
      // sources_busy, get_sources() toasts "Source search already running."
      // and aborts a second Player.Open — so re-firing just loops forever.
      // fireIdempotentPlay must NOT re-fire; it waits for the in-flight flow.
      const r = await kodi.play(
        "plugin://plugin.video.redlight/?mode=playback.media&media_type=episode&tmdb_id=97&season=4&episode=19&playcount=0&episode_id=4530&media=media&autoplay=true",
        undefined,
        { pollSeconds: 5, intervalMs: 1, settleMs: 1 },
      );
      expect(calls).not.toContain("Player.Open");
      expect(r.playing).toBe(true);
    } finally {
      globalThis.fetch = orig;
    }
  });

  it("DOES fire Player.Open when the box is idle (busy lock clear)", async () => {
    const calls: string[] = [];
    const fake = (input: string | URL, init?: RequestInit): Promise<Response> => {
      const body = JSON.parse((init?.body as string) ?? "{}");
      const method = body.method as string;
      calls.push(method);
      let result: unknown = {};
      if (method === "Player.Open") {
        result = { playing: true };
      } else if (method === "XBMC.GetInfoBooleans") {
        result = { "Window.Property(redlight.sources_busy)": false, "Window.Property(redlight.resolve_busy)": false, "Window.Property(redlight.play_opening)": false };
      } else if (method === "Player.GetActivePlayers") {
        result = [{ playerid: 1, type: "video" }];
      }
      return Promise.resolve(new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }), { status: 200 }));
    };
    const orig = globalThis.fetch;
    globalThis.fetch = fake as typeof fetch;
    try {
      const r = await kodi.play(
        "plugin://plugin.video.redlight/?mode=playback.media&media_type=episode&tmdb_id=97&season=4&episode=19&playcount=0&episode_id=4530&media=media&autoplay=true",
        undefined,
        { pollSeconds: 5, intervalMs: 1, settleMs: 1 },
      );
      expect(calls).toContain("Player.Open");
      expect(r.playing).toBe(true);
    } finally {
      globalThis.fetch = orig;
    }
  });
});