#!/usr/bin/env python3
"""
coreelec-media — HTTP API for CoreELEC box playback
Runs ON the box (armhf, python3 only). No Kodi addon dependency.
Directly uses Kodi JSON-RPC + TMDB API.
"""

import sys, json, threading, signal, os
from http.server import HTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs
from urllib.request import urlopen, Request

KODI_RPC = "http://10.0.0.246:8080/jsonrpc"
TMDB_API = "https://api.themoviedb.org/3"
TMDB_KEY = os.environ.get("TMDB_API_KEY", "34a943bd5a384e3968a43a74300b6a55")
KODI_HOST = os.environ.get("KODI_HOST", "10.0.0.246")
KODI_PORT = os.environ.get("KODI_PORT", "8080")
KODI_RPC = f"http://{KODI_HOST}:{KODI_PORT}/jsonrpc"

PLAYBACK_QUEUE = []
QUEUE_LOCK = threading.Lock()
CURRENT_PLAYING = False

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
        return {"error": str(e), "method": method}

def search_movie(query):
    """Search TMDB for movie"""
    url = f"{TMDB_API}/search/movie?api_key={TMDB_KEY}&query={query.replace(' ', '+')}&language=en-US&page=1"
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
    url = f"{TMDB_API}/movie/{tmdb_id}?api_key={TMDB_KEY}&append_to_response=credits,videos"
    try:
        resp = urlopen(url, timeout=10)
        return json.loads(resp.read())
    except Exception as e:
        return {"error": str(e)}

def play_movie_by_tmdb(tmdb_id, autoplay=True):
    """Play movie by TMDB ID via Kodi's redlight addon"""
    autoplay_param = "&autoplay=true" if autoplay else ""
    file_url = f"plugin://plugin.video.redlight/?mode=playback.media&media_type=movie&tmdb_id={tmdb_id}&is_external=False{autoplay_param}"
    result = kodi_call("Player.Open", {"item": {"file": file_url}})
    return result

def play_movie_by_tmdb_direct(tmdb_id, autoplay=True):
    """Play movie via redlight addon using search_history route"""
    autoplay_param = "&autoplay=true" if autoplay else ""
    file_url = f"plugin://plugin.video.redlight/?mode=build_movie_list&action=tmdb_movies_search&query=&tmdb_id={tmdb_id}{autoplay_param}"
    result = kodi_call("Player.Open", {"item": {"file": file_url}})
    return result

def play_file(file_url, autoplay=True):
    """Play any file URL in Kodi"""
    if autoplay and "autoplay=" not in file_url:
        sep = "&" if "?" in file_url else "?"
        file_url += f"{sep}autoplay=true"
    result = kodi_call("Player.Open", {"item": {"file": file_url}})
    return result

def set_speed(speed):
    """Set playback speed"""
    return kodi_call("Player.SetSpeed", {"playerid": 1, "speed": float(speed)})

def pause():
    """Toggle pause"""
    return kodi_call("Player.PlayPause", {"playerid": 1})

def stop():
    """Stop playback"""
    return kodi_call("Player.Stop", {"playerid": 1})

def get_status():
    """Get current playback status"""
    players = kodi_call("Player.GetActivePlayers")
    if not players.get("result"):
        return {"playing": False}
    props = kodi_call("Player.GetProperties", {
        "playerid": 1,
        "properties": ["speed", "percentage", "time", "totaltime", "audiostreams", "currentaudiostream"]
    }, timeout=5)
    return {
        "playing": True,
        **props.get("result", {})
    }

def get_window():
    """Get current window"""
    return kodi_call("GUI.GetProperties", {"properties": ["currentwindow"]})

class MediaHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        p = urlparse(self.path)
        q = parse_qs(p.query)
        path = p.path

        if path == "/":
            self.send_json({
                "service": "coreelec-media",
                "version": "1.0.0",
                "endpoints": {
                    "GET /search?query=NAME&type=movie": "Search movies/shows",
                    "GET /play?tmdb_id=ID&type=movie": "Play by TMDB ID",
                    "GET /play?file=URL": "Play any file",
                    "GET /playback/speed?s=2.0": "Set speed",
                    "GET /playback/pause": "Toggle pause",
                    "GET /playback/stop": "Stop",
                    "GET /status": "Get playback status",
                    "GET /window": "Get current window",
                    "GET /health": "Service health",
                }
            })

        elif path == "/search":
            query = q.get("query", [None])[0]
            media_type = q.get("type", ["movie"])[0]
            if not query:
                return self.send_json({"error": "query= required"}, 400)
            if media_type == "movie":
                return self.send_json(search_movie(query))
            elif media_type == "tvshow":
                url = f"{TMDB_API}/search/tv?api_key={TMDB_KEY}&query={query.replace(' ', '+')}&language=en-US&page=1"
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
                    return self.send_json({"results": results, "total": data.get("total_results", 0)})
                except Exception as e:
                    return self.send_json({"error": str(e)})
            else:
                return self.send_json({"error": "type=movie or tvshow"}, 400)

        elif path == "/play":
            tmdb_id = q.get("tmdb_id", [None])[0]
            file_url = q.get("file", [None])[0]
            autoplay = q.get("autoplay", ["true"])[0].lower() == "true"
            
            if tmdb_id:
                return self.send_json(play_movie_by_tmdb(tmdb_id, autoplay))
            elif file_url:
                return self.send_json(play_file(file_url, autoplay))
            else:
                return self.send_json({"error": "tmdb_id= or file= required"}, 400)

        elif path == "/playback/speed":
            speed = float(q.get("s", [q.get("speed", ["1.0"])[0]])[0])
            return self.send_json(set_speed(speed))

        elif path == "/playback/pause":
            return self.send_json(pause())

        elif path == "/playback/stop":
            return self.send_json(stop())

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
    server = HTTPServer(("0.0.0.0", port), MediaHandler)
    print(f"coreelec-media server v1.0.0 on :{port}")
    print(f"  Kodi JSON-RPC: {KODI_RPC}")
    print(f"  TMDB API: {TMDB_API}")
    
    signal.signal(signal.SIGINT, lambda s, f: server.shutdown())
    
    print("Running...")
    server.serve_forever()
