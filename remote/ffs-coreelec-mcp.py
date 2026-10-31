#!/usr/bin/env python3
"""
ffs-coreelec-mcp — trio-style (AST + BM25) read-only search for CoreELEC box 246.

Runs ON the box (python3.11, no bun/node — the box is armhf userland). Exposes
an MCP stdio server that thresher spawns via SSH passthrough. Implements the
same three-channel semantics as @geode/triphylite, adapted to the box's tools:
  - BM25:  pure-python lexical walk (no grep flags beyond busybox-safe ones)
  - AST:   python `ast` module (no ast-grep — unavailable on armhf)
  - LSP:   substituted with a python token/import-graph channel (no LSP server
           exists on the box) — reports as "lsp" with a python-symbol probe
Read-only: every tool is a pure query; nothing touches Kodi's UI or writes.

Usage (passthrough from awrawr-pc):
  ssh coreelec 'python3 /storage/ffs-coreelec-mcp/server.py'
"""

import sys
import os
import json
import ast as pyast
import re
from pathlib import Path

ROOT = os.environ.get("FFS_CORELEC_ROOT", "/storage/.kodi")
MAX_OUT = 24_000
SKIP_DIRS = {"node_modules", ".git", "dist", ".cache", "__pycache__", ".thumbnails", "archive"}
INCLUDE_EXT = {".py", ".pyc", ".xml", ".json", ".md", ".txt", ".yml", ".yaml", ".cfg", ".conf", ".sh", ".js", ".ts", ".kts", ".gradle", ".properties", ".csv"}


def write_rpc(res: dict):
    s = json.dumps(res)
    sys.stdout.write(f"Content-Length: {len(s.encode('utf-8'))}\r\n\r\n{s}\n")
    sys.stdout.flush()


def walk_files(root: Path, max_depth: int = 8):
    """Yield files under root (read-only walk, depth-limited)."""
    root = Path(root)
    if not root.exists():
        return
    stack = [(root, 0)]
    while stack:
        cur, depth = stack.pop()
        if depth > max_depth:
            continue
        try:
            for entry in sorted(os.scandir(cur), key=lambda e: e.name):
                if entry.is_dir(follow_symlinks=False):
                    if entry.name not in SKIP_DIRS:
                        stack.append((Path(entry.path), depth + 1))
                elif entry.is_file(follow_symlinks=False):
                    if entry.name.endswith(tuple(INCLUDE_EXT)):
                        yield Path(entry.path)
        except (PermissionError, OSError):
            continue


def search_bm25(root: str, query: str, limit: int = 50) -> list:
    terms = [t for t in query.lower().split() if t]
    if not terms:
        return []
    hits = []
    for fp in walk_files(root, 8):
        try:
            content = fp.read_text(errors="replace")
        except (OSError, UnicodeDecodeError):
            continue
        lines = content.split("\n")
        for i, line in enumerate(lines):
            low = line.lower()
            m = sum(1 for t in terms if t in low)
            if m > 0:
                hits.append({
                    "file": str(fp),
                    "line": i + 1,
                    "snippet": line.strip()[:300],
                    "source": "bm25",
                    "score": m / len(terms),
                })
        if len(hits) > limit * 4:
            break
    hits.sort(key=lambda h: -h["score"])
    return hits[:limit]


def search_ast(root: str, pattern: str, limit: int = 50) -> list:
    """AST via python `ast` — find class/def/assign nodes matching a name substring."""
    try:
        name_re = re.compile(re.escape(pattern), re.IGNORECASE)
    except re.error:
        return []
    hits = []
    for fp in walk_files(root, 8):
        if not fp.name.endswith(".py"):
            continue
        try:
            tree = pyast.parse(fp.read_text(errors="replace"))
        except (OSError, SyntaxError, UnicodeDecodeError):
            continue
        for node in pyast.walk(tree):
            if isinstance(node, (pyast.FunctionDef, pyast.AsyncFunctionDef, pyast.ClassDef)):
                if name_re.search(node.name):
                    hits.append({
                        "file": str(fp),
                        "line": getattr(node, "lineno", 0),
                        "snippet": f"def {node.name}" if isinstance(node, (pyast.FunctionDef, pyast.AsyncFunctionDef)) else f"class {node.name}",
                        "source": "ast",
                        "score": 1.0,
                    })
            elif isinstance(node, pyast.Assign):
                for t in node.targets:
                    if isinstance(t, pyast.Name) and name_re.search(t.id):
                        hits.append({
                            "file": str(fp),
                            "line": getattr(node, "lineno", 0),
                            "snippet": f"{t.id} = ...",
                            "source": "ast",
                            "score": 0.9,
                        })
        if len(hits) > limit:
            break
    return hits[:limit]


def search_symbols(root: str, query: str, limit: int = 50) -> list:
    """Python symbol probe (stands in for LSP): defs/classes/imports mentioning query."""
    terms = [t for t in query.lower().split() if t]
    hits = []
    for fp in walk_files(root, 6):
        if not fp.name.endswith(".py"):
            continue
        try:
            tree = pyast.parse(fp.read_text(errors="replace"))
        except (OSError, SyntaxError, UnicodeDecodeError):
            continue
        for node in pyast.walk(tree):
            name = None
            kind = None
            if isinstance(node, (pyast.FunctionDef, pyast.AsyncFunctionDef)):
                name, kind = node.name, "function"
            elif isinstance(node, pyast.ClassDef):
                name, kind = node.name, "class"
            elif isinstance(node, pyast.Import) or isinstance(node, pyast.ImportFrom):
                names = [a.name for a in node.names]
                name, kind = ",".join(names), "import"
            if name and any(t in name.lower() for t in terms):
                hits.append({
                    "file": str(fp),
                    "line": getattr(node, "lineno", 0),
                    "snippet": f"{kind}: {name}",
                    "source": "lsp",
                    "score": 1.0,
                })
        if len(hits) > limit:
            break
    return hits[:limit]


def search_routes(root: str, mode: str, limit: int = 25) -> list:
    """ROUTE channel — dispatch-table tracing (evolved TS semantics).
    Matches: mode == 'x' / prefix family / 'x.%s' format modes / startswith —
    skipping setting_id declaration noise."""
    needle = (mode or "").strip()
    if not needle:
        return []
    needle_prefix = needle.split(".")[0] + "." if "." in needle else needle
    noise_re = re.compile(r"setting_id|setting_default|setting_type")
    hits = []
    for fp in walk_files(root, 6):
        if fp.suffix not in (".py", ".ts", ".js"):
            continue
        try:
            lines = fp.read_text(errors="replace").split("\n")
        except OSError:
            continue
        for i, line in enumerate(lines):
            line_has = needle in line or (needle_prefix != needle and needle_prefix in line)
            if not line_has or noise_re.search(line):
                continue
            is_dispatch = bool(
                re.search(r"(?:mode|action)\s*(?:==|!=|in|not in)\s*['\"]", line)
                or (re.search(r"(?:mode|action)\s*==\s*['\"]?[^'\"]*%s", line) and line_has)
                or (re.search(r"['\"][^'\"]*['\"]\s+in\s+(?:mode|action|params)", line) and line_has)
                or re.search(r"mode\.(?:startswith|endswith)\s*\(", line)
                or re.match(r"\s*(?:elif|if|case)\s+['\"]", line)
            )
            if is_dispatch:
                hits.append({
                    "file": str(fp), "line": i + 1, "snippet": line.strip()[:160],
                    "source": "route", "score": 1.0,
                })
                if len(hits) >= limit:
                    return hits
    return hits


def fuse(query: str, root: str, limit: int) -> list:
    """RRF fusion across bm25 + ast + symbol channels (like triphylite)."""
    all_hits = []
    for src, fn in (("bm25", search_bm25), ("ast", search_ast), ("lsp", search_symbols)):
        try:
            for h in fn(root, query, max(limit * 3, 30)):
                h["_ch"] = src
                all_hits.append(h)
        except Exception:
            continue
    # simple RRF: rank by (1/(60+rank)) summed across channels per file+line
    keyed = {}
    for h in all_hits:
        k = (h["file"], h["line"], h["snippet"][:80])
        entry = keyed.setdefault(k, {"file": h["file"], "line": h["line"], "snippet": h["snippet"], "channels": []})
        entry["channels"].append(h["source"])
    fused = sorted(keyed.values(), key=lambda e: -len(e["channels"]))[:limit]
    for e in fused:
        e["rrfScore"] = len(e["channels"]) / 3.0
        e.pop("_ch", None)
    return fused


def handle(method: str, params: dict, msg_id):
    if method == "initialize":
        return write_rpc({"jsonrpc": "2.0", "id": msg_id, "result": {
            "protocolVersion": "2024-11-05",
            "capabilities": {"tools": {}},
            "serverInfo": {"name": "ffs-coreelec", "version": "0.1.0"},
        }})
    if method == "notifications/initialized":
        return
    if method == "tools/list":
        return write_rpc({"jsonrpc": "2.0", "id": msg_id, "result": {"tools": [
            {"name": "coreelec_search", "description": "Fused trio search (BM25+AST+symbol) over the CoreELEC box filesystem (default /storage/.kodi). Read-only.", "inputSchema": {"type": "object", "properties": {"query": {"type": "string"}, "root": {"type": "string"}, "limit": {"type": "integer"}}, "required": ["query"]}},
            {"name": "coreelec_grep", "description": "BM25 literal search over the box filesystem.", "inputSchema": {"type": "object", "properties": {"query": {"type": "string"}, "root": {"type": "string"}, "limit": {"type": "integer"}}, "required": ["query"]}},
            {"name": "coreelec_ast", "description": "Python AST symbol search (classes/funcs) over the box filesystem.", "inputSchema": {"type": "object", "properties": {"pattern": {"type": "string"}, "root": {"type": "string"}, "limit": {"type": "integer"}}, "required": ["pattern"]}},
        ]}})
    if method == "tools/call":
        name = params.get("name")
        args = params.get("arguments") or {}
        root = args.get("root") or ROOT
        limit = int(args.get("limit") or 50)
        try:
            if name == "coreelec_search":
                out = fuse(args["query"], root, limit)
            elif name == "coreelec_grep":
                out = search_bm25(root, args["query"], limit)
            elif name == "coreelec_ast":
                out = search_ast(root, args["pattern"], limit)
            elif name == "coreelec_routes":
                out = search_routes(root, args["mode"], limit)
            else:
                return write_rpc({"jsonrpc": "2.0", "id": msg_id, "error": {"code": -32601, "message": f"unknown tool {name}"}})
            text = json.dumps(out, indent=1)
            if len(text) > MAX_OUT:
                text = text[:MAX_OUT] + "\n…[truncated]"
            return write_rpc({"jsonrpc": "2.0", "id": msg_id, "result": {"content": [{"type": "text", "text": text}]}})
        except Exception as e:
            return write_rpc({"jsonrpc": "2.0", "id": msg_id, "error": {"code": -32603, "message": str(e)}})
    return write_rpc({"jsonrpc": "2.0", "id": msg_id, "error": {"code": -32601, "message": f"unknown method {method}"}})


def main():
    buf = ""
    for line in sys.stdin:
        buf += line
        while "\n" in buf:
            raw, buf = buf.split("\n", 1)
            obj = None
            if raw.startswith("Content-Length:"):
                # framed — skip headers, next blank line + body
                continue
            if raw.strip():
                try:
                    obj = json.loads(raw.strip())
                except json.JSONDecodeError:
                    obj = None
            if obj:
                try:
                    handle(obj.get("method"), obj.get("params") or {}, obj.get("id"))
                except Exception as e:
                    write_rpc({"jsonrpc": "2.0", "id": obj.get("id"), "error": {"code": -32603, "message": str(e)}})


if __name__ == "__main__":
    main()