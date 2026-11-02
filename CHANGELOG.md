# Changelog

Auto-backfilled from git history 2026-11-02 (real commits only).

## 2026-10-31
- docs(readme): refresh coreelec-mcp overview, architecture, tool list (f487af3)
- fix(media): stop the 'Source search already running' loop — detect redlight scrape lock (sources_busy/resolve_ (6619b56)
- docs(readme): add 1-call tools (play-next/prev, synopsis, seek) and Redlight deeplink spec (5f2383e)
- feat(media): add play-next, play-previous, synopsis, seek tools; fix redlight TV search route to build_tvshow_ (b0aca91)
- fix(kodi): parse season/episode/tmdb_id from redlight plugin URLs — playByShow/playByTmdb were finding nothing (4fc8a99)
- feat(semsearch): semantic Trakt description search — qdrant :25133 + arctic-embed-l router :25250 (014423c)

## 2026-10-30
- chore(remote): fold forward peer on-box python MCP files (coreelec-media/server) (24eecf2)
- feat(trakt): first-class Trakt + box-local watch-history endpoints (4 tools) (8daeba3)
- docs(coreelec-mcp): maximal README (mermaid, tool tables, quick start) + bun-scaffold bunfig (75ad616)
- fix(kodi): detached resolver-play with picker self-completion — kairos budget (939f27c)
- coreelec-mcp v0.2: movie tools, diagnostics, modular tool registry (3a4947e)
