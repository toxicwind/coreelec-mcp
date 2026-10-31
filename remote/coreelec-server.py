#!/usr/bin/env python3
"""
coreelec-server — HTTP API for CoreELEC/Kodi playback control
Runs as a Kodi addon service. No external dependencies.
"""

import sys, json, threading, signal, os, time
from http.server import HTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs
from urllib.request import urlopen, Request

KODI_RPC = "http://10.0.0.246:8080/jsonrpc"
TMDB_KEY = "34a943bd5a384e3968a43a74300b6a55"

def kodi_call(method, params=None, timeout=60):
    """Call Kodi JSON-RPC"""
    data = json.dumps({
        "jsonrpc": "2.0",
        "id": 1,
        "method": method,
        "params": params or {}
    }).encode()
    req = Request(KODI_RPC, data=data, headers={"Content-Type": "application/json"})
    try:
        resp = urlopen(req, timeout=timeout)
        return json.loads(resp.read())
    except Exception as e:
        return {"error": str(e)}

def search_movie(query):
    """Search TMDB for movies"""
    url = f"https://api.themoviedb.org/3/search/movie?api_key={TMDB_KEY}&query={query.replace(' ', '+')}&page=1"
    try:
        resp = urlopen(url, timeout=10)
        data = json.loads(resp.read())
        results = []
        for item in data.get("results", [])[:20]:
            results.append({
                "tmdb_id": item.get("id"),
                "title": item.get("title"),
                "year": item.get("release_date", "")[:4] if item.get("release_date") else None,
                "poster": f"https://image.tmdb.org/t/p/w500{item.get('poster_path', '')}",
                "overview": item.get("overview", "")[:200]
            })
        return {"results": results, "total": data.get("total_results", 0)}
    except Exception as e:
        return {"error": str(e)}

def get_movie_details(tmdb_id):
    """Get movie details from TMDB"""
    url = f"https://api.themoviedb.org/3/movie/{tmdb_id}?api_key={TMDB_KEY}"
    try:
        resp = urlopen(url, timeout=10)
        return json.loads(resp.read())
    except Exception as e:
        return {"error": str(e)}

def play_by_tmdb(tmdb_id, media_type="movie", autoplay=True):
    """Play media by TMDB ID"""
    autoplay_param = "&autoplay=true" if autoplay else ""
    file_url = f"plugin://plugin.video.redlight/?mode=playback.media&media_type={media_type}&tmdb_id={tmdb_id}&is_external=False{autoplay_param}"
    result = kodi_call("Player.Open", {"item": {"file": file_url}})
    return result

def play_file(file_url, autoplay=True):
    """Play any file URL"""
    if autoplay and "autoplay=" not in file_url:
        sep = "&" if "?" in file_url else "?"
        file_url += f"{sep}autoplay=true"
    result = kodi_call("Player.Open", {"item": {"file": file_url}})
    return result

def set_speed(playerid, speed):
    """Set playback speed"""
    return kodi_call("Player.SetSpeed", {"playerid": playerid, "speed": float(speed)})

def toggle_pause(playerid):
    """Toggle pause"""
    return kodi_call("Player.PlayPause", {"playerid": playerid})

def stop(playerid):
    """Stop playback"""
    return kodi_call("Player.Stop", {"playerid": playerid})

def get_status():
    """Get playback status"""
    players = kodi_call("Player.GetActivePlayers")
    if not players.get("result"):
        return {"playing": False}
    props = kodi_call("Player.GetProperties", {
        "playerid": players["result"][0].get("playerid", 0),
        "properties": ["speed", "percentage", "time", "totaltime", "audiostreams", "currentaudiostream"]
    }, timeout=5)
    return {"playing": True, **props.get("result", {})}

def get_window():
    """Get current window"""
    return kodi_call("GUI.GetProperties", {"properties": ["currentwindow"]})

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        p = urlparse(self.path)
        q = parse_qs(p.query)
        path = p.path

        if path == "/":
            self.send_json({
                "service": "coreelec-server",
                "version": "1.0.0",
                "endpoints": {
                    "/search?q=NAME&type=movie": "Search TMDB",
                    "/play?tmdb_id=ID&type=movie": "Play by TMDB ID",
                    "/play?file=URL": "Play file",
                    "/playback/speed?s=2.0": "Set speed",
                    "/playback/pause": "Toggle pause",
                    "/playback/stop": "Stop",
                    "/status": "Get status",
                    "/window": "Get window",
                    "/health": "Health check",
                }
            })
        elif path == "/search":
            query = q.get("q", [q.get("query", [None])[0]])[0]
            media_type = q.get("type", ["movie"])[0]
            if not query:
                return self.send_json({"error": "q= required"}, 400)
            if media_type == "movie":
                return self.send_json(search_movie(query))
            elif media_type == "tvshow":
                url = f"https://api.themoviedb.org/3/search/tv?api_key={TMDB_KEY}&query={query.replace(' ', '+')}&page=1"
                try:
                    resp = urlopen(url, timeout=10)
                    data = json.loads(resp.read())
                    results = []
                    for item in data.get("results", [])[:20]:
                        results.append({
                            "tmdb_id": item.get("id"),
                            "title": item.get("name"),
                            "year": item.get("first_air_date", "")[:4] if item.get("first_air_date") else None
                        })
                    return self.send_json({"results": results})
                except Exception as e:
                    return self.send_json({"error": str(e)})
            else:
                return self.send_json({"error": "type=movie or tvshow"}, 400)
        elif path == "/play":
            tmdb_id = q.get("tmdb_id", [None])[0]
            file_url = q.get("file", [None])[0]
            media_type = q.get("type", ["movie"])[0]
            autoplay = q.get("autoplay", ["true"])[0].lower() == "true"
            if tmdb_id:
                return self.send_json(play_by_tmdb(tmdb_id, media_type, autoplay))
            elif file_url:
                return self.send_json(play_file(file_url, autoplay))
            else:
                return self.send_json({"error": "tmdb_id= or file= required"}, 400)
        elif path == "/playback/speed":
            speed = float(q.get("s", [q.get("speed", ["1.0"])[0]])[0])
            return self.send_json(set_speed(0, speed))
        elif path == "/playback/pause":
            return self.send_json(toggle_pause(0))
        elif path == "/playback/stop":
            return self.send_json(stop(0))
        elif path == "/status":
            return self.send_json(get_status())
        elif path == "/window":
            return self.send_json(get_window())
        elif path == "/health":
            result = kodi_call("Application.GetProperties", {"properties": ["version"]})
            if result.get("error"):
                return self.send_json({"kodi": "unreachable", "rpc": KODI_RPC}, 503)
            return self.send_json({
                "kodi": "ok",
                "version": result.get("result", {}).get("version"),
                "tmdb": "connected"
            })
        else:
            self.send_json({"error": "not found"}, 404)

    def send_json(self, data, status=200):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", len(body))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, fmt, *args):
        pass

if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8088"))
    server = HTTPServer(("0.0.0.0", port), Handler)
    print(f"coreelec-server v1.0.0 on :{port}")
    print(f"  Kodi JSON-RPC: {KODI_RPC}")
    signal.signal(signal.SIGINT, lambda s, f: server.shutdown())
    print("Running...")
    server.serve_forever()
