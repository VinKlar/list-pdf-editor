#!/usr/bin/env python3
"""Small cross-platform development server for the PDF editor."""

from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import os
import threading
import time
from urllib.parse import parse_qs, urlparse


HOST = "127.0.0.1"
PORT = int(os.environ.get("PDF_EDITOR_PORT", "8080"))
CLIENT_TIMEOUT = 12
EMPTY_GRACE = 5
clients = {}
clients_lock = threading.Lock()
had_clients = False
empty_since = None


class EditorHandler(SimpleHTTPRequestHandler):
    def do_POST(self):
        global had_clients, empty_since
        parsed = urlparse(self.path)
        client_id = parse_qs(parsed.query).get("id", [""])[0]
        if parsed.path == "/__heartbeat" and client_id:
            with clients_lock:
                clients[client_id] = time.monotonic()
                had_clients = True
                empty_since = None
            self.send_response(204)
            self.end_headers()
            return
        if parsed.path == "/__disconnect" and client_id:
            with clients_lock:
                clients.pop(client_id, None)
                if not clients:
                    empty_since = time.monotonic()
            self.send_response(204)
            self.end_headers()
            return
        self.send_error(404)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        super().end_headers()


def stop_when_unused(server):
    global empty_since
    while True:
        time.sleep(2)
        now = time.monotonic()
        with clients_lock:
            stale = [client_id for client_id, seen in clients.items() if now - seen > CLIENT_TIMEOUT]
            for client_id in stale:
                clients.pop(client_id, None)
            if had_clients and not clients:
                empty_since = empty_since or now
                if now - empty_since >= EMPTY_GRACE:
                    server.shutdown()
                    return


if __name__ == "__main__":
    project_dir = Path(__file__).resolve().parent
    os.chdir(project_dir)
    print(f"PDF editor: http://{HOST}:{PORT}")
    try:
        server = ThreadingHTTPServer((HOST, PORT), EditorHandler)
        threading.Thread(target=stop_when_unused, args=(server,), daemon=True).start()
        server.serve_forever()
    except OSError as error:
        if getattr(error, "errno", None) in {48, 98, 10048}:
            print(f"Port {PORT} is already in use. The editor may already be running.")
        else:
            raise
