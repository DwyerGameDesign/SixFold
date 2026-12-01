# Local preview server for site/ that never lets the browser cache files.
import os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer


class NoCache(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


ThreadingHTTPServer(("127.0.0.1", 8124), partial(NoCache, directory=os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "site"))).serve_forever()
