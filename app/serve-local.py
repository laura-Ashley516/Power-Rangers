# Serve the planner from this checkout with browser caching disabled.

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


class PlannerHandler(SimpleHTTPRequestHandler):
    def send_head(self):
        if "If-Modified-Since" in self.headers:
            del self.headers["If-Modified-Since"]
        return super().send_head()

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


if __name__ == "__main__":
    app_dir = Path(__file__).resolve().parent
    handler = partial(PlannerHandler, directory=str(app_dir))
    address = ("127.0.0.1", 8001)
    with ThreadingHTTPServer(address, handler) as server:
        print("Planner: http://127.0.0.1:8001/?nosw", flush=True)
        server.serve_forever()
