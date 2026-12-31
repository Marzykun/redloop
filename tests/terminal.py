"""Manual TTY smoke test with a local streaming server. No paid calls."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time

from mock import DONE, HTTPServer, Handler, KEY, completion, event, frame


def stream(handler):
    handler.send_response(200)
    handler.send_header("Content-Type", "text/event-stream")
    handler.end_headers()
    for delay, piece in [
        (0.22, event({"role": "assistant", "reasoning_content": "hidden sample"})),
        (0.55, event({"content": "One "})), (0.10, event({"content": "line at a time."})),
        (0.04, event({}, "stop")),
        (0, frame({"choices": [], "usage": {"prompt_tokens": 1250, "prompt_cache_hit_tokens": 1024,
                                            "completion_tokens_details": {"reasoning_tokens": 28}}}) + DONE)
    ]:
        time.sleep(delay)
        handler.wfile.write(piece)
        handler.wfile.flush()


if __name__ == "__main__":
    exe = Path(sys.argv[1]).resolve()
    flags = sys.argv[2:]
    interactive = "--interactive" in flags
    if interactive:
        flags.remove("--interactive")
    else:
        flags.append("demo")
    with tempfile.TemporaryDirectory() as folder, HTTPServer(("127.0.0.1", 0), Handler) as server:
        server.requests = []
        server.responses = []
        if interactive:
            print("Type first, then second. Deny sharing with n. Then type /exit.", flush=True)
            Path(folder, "report.txt").write_text("Before\nPrivate sample line\nAfter\n")
            flags.extend(["--evidence", "report.txt"])
            status, response = completion()
            response["choices"][0]["message"]["tool_calls"][0]["function"] = {
                "name": "evidence_lines", "arguments": '{"start":2,"count":1}'}
            server.responses = [(503, {"error": {"message": "offline"}}), (status, response)]
        server.responses += [(200, stream)] * 4
        env = dict(os.environ, REDLOOP_BASE_URL=f"http://127.0.0.1:{server.server_port}/v1",
                   REDLOOP_MODEL="local-fixture", REDLOOP_API_KEY=KEY, NO_PROXY="127.0.0.1")
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            code = subprocess.call([str(exe), "--cache-stats", "--no-mcp", *flags], cwd=folder, env=env)
        finally:
            server.shutdown()
        if interactive:
            assert len(server.requests) == 3
            messages = json.loads(server.requests[-1][0])["messages"]
            assert [m["content"] for m in messages if m["role"] == "user"] == ["second"]
            assert "denied" in messages[-1]["content"] and "Private sample line" not in str(messages)
            print("Verified recovery and denial.")
        sys.exit(code)
