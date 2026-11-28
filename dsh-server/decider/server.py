#!/usr/bin/env python3
"""Local Decisions API for pplx-decider-flash-v1.3.

Serves the same request/response shape as the hosted Decisions API:
POST /v1/decisions {"state": ..., "questions": {...}, "images": [...]} -> {"answers": {...}, "usage": {...}}

Usage:
  python decider/server.py --model-dir var/models/pplx-decider-flash-v1.3 --port 8080
"""

from __future__ import annotations

import argparse
import json
import sys
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, "")

_decider = None


def load_decider(model_dir: Path, device: str, mode: str):
    global _decider
    if _decider is not None:
        return _decider
    sys.path.insert(0, str(model_dir / "source" / "src"))
    from pplx_decider import Decider

    _decider = Decider.from_pretrained(model_dir, device=device, mode=mode)
    return _decider


class Handler(BaseHTTPRequestHandler):
    server_version = "skai-decider/0.1"
    protocol_version = "HTTP/1.1"

    def _json(self, code: int, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("content-type", "application/json; charset=utf-8")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, fmt: str, *args) -> None:  # keep stdout clean, log to stderr
        sys.stderr.write("decider %s - %s\n" % (self.address_string(), fmt % args))

    def do_GET(self) -> None:  # noqa: N802
        if self.path == "/health":
            self._json(200, {
                "status": "ok",
                "model": "pplx-decider-flash-v1.3",
                "device": self.server.device,
                "loaded": _decider is not None,
            })
            return
        self._json(404, {"error": "not_found"})

    def do_POST(self) -> None:  # noqa: N802
        if self.path not in ("/v1/decisions", "/v1/decisions/batch"):
            self._json(404, {"error": "not_found"})
            return
        try:
            length = int(self.headers.get("content-length") or 0)
            request = json.loads(self.rfile.read(length) or b"{}")
        except Exception:
            self._json(400, {"error": "bad_json"})
            return
        try:
            decider = load_decider(self.server.model_dir, self.server.device, self.server.mode)
            # Middleware posts the hosted-Decisions shape ({model, state, questions}); the model
            # name is irrelevant here because this server already runs exactly that checkpoint.
            if isinstance(request, dict):
                request.pop("model", None)
            if self.path.endswith("/batch"):
                response = decider.decide(request if isinstance(request, list) else [request])
            else:
                response = decider.decide(request)
            self._json(200, response)
        except Exception as exc:  # report a typed error instead of a stack trace to the caller
            sys.stderr.write(traceback.format_exc())
            self._json(400, {"error": type(exc).__name__, "message": str(exc)})


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model-dir", type=Path, required=True)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8080)
    parser.add_argument("--device", default="cpu")
    parser.add_argument("--mode", default="separate", choices=("separate", "isolated"))
    parser.add_argument("--warm", action="store_true", help="load the checkpoint before serving")
    args = parser.parse_args()

    server = ThreadingHTTPServer((args.host, args.port), Handler)
    server.model_dir = args.model_dir
    server.device = args.device
    server.mode = args.mode
    if args.warm:
        load_decider(args.model_dir, args.device, args.mode)
    sys.stderr.write(f"decider listening on http://{args.host}:{args.port} (device={args.device})\n")
    server.serve_forever()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
