"""Local-only OpenAI and MCP fixtures. No Python packages required."""
import json
import os
import subprocess
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

KEY = "mock-secret-123"
ARG = "hello\x1b[2J"
STDIO = {"command": sys.executable, "args": ["-B", str(Path(__file__).resolve()), "stdio"],
         "env": {"MARK": "local"}}


def mcp(request, marker, directory):
    if "id" not in request:
        return None
    method = request["method"]
    if method == "initialize":
        result = {"protocolVersion": request["params"]["protocolVersion"],
                  "capabilities": {"tools": {}}, "serverInfo": {"name": "test", "version": "1"}}
    elif method == "tools/list":
        result = {"tools": [{"name": name, "description": "Echo a string",
                             "inputSchema": {"type": "object", "properties": {"value": {"type": "string"}}}}
                            for name in ["zulu", "echo"]]}
    elif method == "tools/call":
        params = request["params"]
        (directory / "called").write_text(json.dumps(params))
        text = marker + " " + params["arguments"]["value"] + ("x" * 20000)
        result = {"content": [{"type": "text", "text": text}]}
    else:
        raise ValueError(method)
    return {"jsonrpc": "2.0", "id": request["id"], "result": result}


def stdio():
    if set(os.environ) & {"REDLOOP_API_KEY", "UNRELATED_API_KEY", "OTHER_SERVICE_TOKEN"}:
        sys.exit(1)
    print("\x1b[2Jchild stderr", file=sys.stderr)
    for line in sys.stdin:
        reply = mcp(json.loads(line), os.environ["MARK"], Path.cwd())
        if reply:
            print(json.dumps(reply), flush=True)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        self.send_error(405)

    def do_POST(self):
        body = self.rfile.read(int(self.headers["Content-Length"]))
        if self.path == "/mcp":
            reply = mcp(json.loads(body), "remote", self.server.directory)
            status = 200 if reply else 202
        elif self.path == "/v1/chat/completions":
            self.server.requests.append((body, self.headers.get("Authorization")))
            if not self.server.responses:
                self.send_error(500)
                return
            status, reply = self.server.responses.pop(0)
        else:
            self.send_error(404)
            return
        if callable(reply):
            reply(self)
            return
        streaming = isinstance(reply, bytes)
        data = reply if streaming else (json.dumps(reply).encode() if reply else b"")
        self.send_response(status)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8" if streaming else "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def event(delta, finish=None):
    return frame({"choices": [{"index": 0, "delta": delta, "finish_reason": finish}]})


def frame(payload):
    return b"data: " + json.dumps(payload, ensure_ascii=False).encode() + b"\r\n\r\n"


DONE = b"data: [DONE]\r\n\r\n"


def completion(text=None, **usage):
    message = {"role": "assistant", "content": text}
    if text is None:
        message["tool_calls"] = [{"id": "call-42", "type": "function",
                                  "function": {"name": "echo", "arguments": json.dumps({"value": ARG})}}]
    return 200, {"choices": [{"finish_reason": "stop" if text else "tool_calls",
                              "message": message}], "usage": usage}


def raw_field(body, name):
    # Locate the end with a JSON decoder, then slice the original UTF-8, never reserialize.
    start = body.index(b'"' + name + b'":') + len(name) + 3
    text = body[start:].decode()
    _, end = json.JSONDecoder().raw_decode(text)
    return body[start:start + len(text[:end].encode())]


class CLI(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        server = HTTPServer(("127.0.0.1", 0), Handler)
        server.directory = self.dir
        server.requests = []
        server.responses = []
        self.server = server
        self.base = "http://127.0.0.1:" + str(server.server_port)
        self.addCleanup(server.server_close)
        threading.Thread(target=server.serve_forever, args=(0.02,), daemon=True).start()
        self.addCleanup(server.shutdown)

    def cli(self, *args, servers=None, stdin="", missing=None, success=True):
        if servers is not None:
            (self.dir / "mcp.json").write_text(json.dumps({"mcpServers": servers}))
        env = dict(os.environ, REDLOOP_BASE_URL=self.base + "/v1/", REDLOOP_API_KEY=KEY,
                   REDLOOP_MODEL="mock", NO_PROXY="127.0.0.1", UNRELATED_API_KEY="sentinel",
                   OTHER_SERVICE_TOKEN="must-not-pass")
        if missing:
            del env[missing]
        p = subprocess.run([env["REDLOOP_BIN"], *args], cwd=self.dir, input=stdin, env=env,
                           capture_output=True, encoding="utf-8", timeout=20)
        self.assertEqual(p.returncode == 0, success, p.stderr[:500])
        for forbidden in (KEY, "\x1b", "child stderr"):
            self.assertNotIn(forbidden, p.stdout + p.stderr)
        return p

    def test_prefix(self):
        self.server.responses = [
            completion(prompt_tokens=100, prompt_tokens_details={"cached_tokens": 80}),
            completion("done", prompt_tokens=300, prompt_cache_hit_tokens=20),
            completion("bye", prompt_tokens=100, prompt_cache_hit_tokens=100)]
        p = self.cli("--cache-stats", "--yes", servers={"local": STDIO}, stdin="first ☀\nnext\n/exit\n")
        self.assertEqual(p.stdout.splitlines(), ["done", "bye"])
        self.assertIn("request 1: input tokens=100, cached tokens=80, hit ratio=80.00%", p.stderr)
        self.assertIn("session: input tokens=500, cached tokens=200, hit ratio=40.00%", p.stderr)
        self.assertEqual(len(self.server.requests), 3)
        bodies = []
        for body, auth in self.server.requests:
            self.assertEqual(auth, "Bearer " + KEY)
            self.assertNotIn(KEY.encode(), body)
            self.assertFalse(json.loads(body)["stream"])
            bodies.append(body)
        first = json.loads(bodies[0])
        self.assertEqual(first["messages"][0]["role"], "system")
        self.assertEqual([t["function"]["name"] for t in first["tools"]], ["echo", "zulu"])
        for old, new in zip(bodies, bodies[1:]):
            self.assertEqual(raw_field(old, b"tools"), raw_field(new, b"tools"))
            before, after = raw_field(old, b"messages"), raw_field(new, b"messages")
            self.assertTrue(after.startswith(before[:-1] + b","))  # includes exact system bytes
        messages = json.loads(bodies[2])["messages"]
        self.assertEqual([m["role"] for m in messages],
                         ["system", "user", "assistant", "tool", "assistant", "user"])
        self.assertEqual(messages[3]["tool_call_id"], "call-42")
        result = messages[3]["content"]
        self.assertTrue(result.startswith("local " + ARG))
        self.assertLessEqual(len(result.encode()), 16384)
        self.assertTrue(result.endswith("[tool result truncated]"))
        self.assertEqual(json.loads((self.dir / "called").read_text())["arguments"], {"value": ARG})

    def test_denied(self):
        self.server.responses = [completion(), completion("ok")]
        p = self.cli("--cache-stats", "task", servers={"local": STDIO}, stdin="yes\n")
        self.assertFalse((self.dir / "called").exists())
        self.assertIn("denied", json.loads(self.server.requests[1][0])["messages"][-1]["content"])
        self.assertIn("hit ratio=not reported", p.stderr)
        self.assertIn('"echo"', p.stderr)
        self.assertIn("hello", p.stderr)

    def test_bad_arguments(self):
        status, reply = completion()
        reply["choices"][0]["message"]["tool_calls"][0]["function"]["arguments"] = "{bad"
        self.server.responses = [(status, reply), completion("recovered")]
        p = self.cli("--yes", "task", servers={"local": STDIO})
        self.assertEqual(p.stdout.strip(), "recovered")
        self.assertFalse((self.dir / "called").exists())
        result = json.loads(self.server.requests[1][0])["messages"][-1]
        self.assertEqual(result["tool_call_id"], "call-42")
        self.assertIn("invalid JSON", result["content"])

    def test_http(self):
        self.server.responses = [completion(), completion("ok")]
        self.cli("--yes", "task", servers={"remote": {"url": self.base + "/mcp"}})
        self.assertTrue(json.loads(self.server.requests[1][0])["messages"][-1]["content"].startswith("remote hello"))

    def test_context(self):
        self.server.responses = [(400, {"error": {"code": "context_length_exceeded", "message": KEY}})]
        p = self.cli("task", success=False)
        self.assertIn("start a new session", p.stderr)
        self.assertEqual(len(self.server.requests), 1)

    def test_startup(self):
        p = self.cli("task", servers={"bad": {"command": "redloop-nonexistent-fixture"}}, success=False)
        self.assertIn('MCP server "bad"', p.stderr)
        p = self.cli("task", servers={"one": STDIO, "two": STDIO}, success=False)
        self.assertIn("duplicate tool", p.stderr)
        self.assertIn('"one" and "two"', p.stderr)
        self.assertFalse(self.server.requests)

    def test_stream(self):
        def call(index, name, value):
            return {"index": index, "id": f"tool-{index}", "type": "function",
                    "function": {"name": name, "arguments": '{"value":"' + value}}

        first = (b": keepalive\r\n\r\n" + event({"role": "assistant", "content": None})
                 + event({"reasoning_content": "private "}) + event({"reasoning_content": "draft"})
                 + event({"tool_calls": [call(1, "zu", "foo"), call(0, "echo", "hi")]})
                 + event({"tool_calls": [{"index": 0, "function": {"arguments": '!"}'}},
                                         {"index": 1, "function": {"name": "lu", "arguments": '!"}'}}]})
                 + event({}, "tool_calls")
                 + frame({"choices": [], "usage": {"prompt_tokens": 500, "prompt_cache_hit_tokens": 0}})
                 + DONE)
        second = b"".join(event({"content": part}) for part in
                          ["<th", "ink>never print", "</think", ">\n", "hello 🌿 ",
                           "\x1b[3", "2m", KEY[:4], KEY[4:], "\x1b[0m"]) + event({}, "stop")
        second += frame({"choices": [], "usage": {"prompt_tokens": 1000, "prompt_tokens_details": {
            "cached_tokens": 500}, "completion_tokens_details": {"reasoning_tokens": 100}}}) + DONE
        self.server.responses = [(200, first), (200, second)]
        p = self.cli("--stream", "--cache-stats", "--yes", "task", servers={"local": STDIO})
        self.assertEqual(p.stdout, "hello 🌿 [redacted]\n")
        self.assertNotIn("private", p.stderr)
        self.assertIn("thinking tokens=100", p.stderr)
        self.assertIn("session: input tokens=1500, cached tokens=500, hit ratio=33.33%", p.stderr)
        one, two = [json.loads(body) for body, _ in self.server.requests]
        self.assertTrue(one["stream"])
        self.assertTrue(one["stream_options"]["include_usage"])
        self.assertEqual(one["messages"], two["messages"][:2])
        msg = two["messages"][2]
        self.assertEqual(msg["reasoning_content"], "private draft")
        self.assertEqual([c["function"]["name"] for c in msg["tool_calls"]], ["echo", "zulu"])
        self.assertEqual([m["tool_call_id"] for m in two["messages"][3:]], ["tool-0", "tool-1"])
        self.assertTrue(two["messages"][3]["content"].startswith("local hi!"))
        self.assertTrue(two["messages"][4]["content"].startswith("local foo!"))

    def test_live_stream(self):
        # The fixture withholds the final event until the first answer bytes reach stdout.
        release = threading.Event()

        def stream(handler):
            handler.send_response(200)
            handler.send_header("Content-Type", "text/event-stream")
            handler.end_headers()
            handler.wfile.write(event({"content": "first"}))
            handler.wfile.flush()
            if not release.wait(4):
                return
            handler.wfile.write(event({"content": " second"}, "stop") + DONE)

        self.server.responses = [(200, stream)]
        env = dict(os.environ, REDLOOP_BASE_URL=self.base + "/v1", REDLOOP_API_KEY=KEY,
                   REDLOOP_MODEL="mock", NO_PROXY="127.0.0.1")
        with subprocess.Popen([env["REDLOOP_BIN"], "--stream", "task"], cwd=self.dir, env=env,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=0) as proc:
            try:
                self.assertEqual(proc.stdout.read(5), b"first")
                release.set()
                out, err = proc.communicate(timeout=6)
                self.assertEqual(proc.returncode, 0, err)
                self.assertEqual(out, b" second\n")
            finally:
                release.set()
                if proc.poll() is None:
                    proc.kill()

    def test_interrupted(self):
        body = event({"tool_calls": [{"index": 0, "id": "t", "type": "function",
                                      "function": {"name": "echo", "arguments": '{"value":"x"}'}}]})
        self.server.responses = [(200, body)]
        result = self.cli("--stream", "--yes", "task", servers={"local": STDIO}, success=False)
        self.assertIn("ended early", result.stderr)
        self.assertFalse((self.dir / "called").exists())
        self.assertEqual(len(self.server.requests), 1)

    def test_cache_test(self):
        (self.dir / "mcp.json").write_text("not json")
        self.server.responses = [completion("blue", prompt_tokens=1400),
                                 completion("Green.", prompt_tokens=1500, prompt_cache_hit_tokens=1350)]
        p = self.cli("--cache-test", stdin="unrelated input\n")
        self.assertEqual(p.stdout, "")
        self.assertEqual(p.stderr.count("expected word=true"), 2)
        self.assertIn("after first request: input tokens=1500, cached tokens=1350, hit ratio=90.00%", p.stderr)
        self.assertIn("session: input tokens=2900, cached tokens=not reported", p.stderr)
        before, after = [json.loads(body) for body, _ in self.server.requests]
        self.assertEqual(before["messages"], after["messages"][:2])
        self.assertGreater(len(before["messages"][1]["content"]), 5000)
        for req in (before, after):
            self.assertEqual(req["max_tokens"], 128)
            self.assertNotIn("tools", req)
            self.assertNotIn("unrelated input", str(req))
            self.assertNotIn("prompt_cache_key", req)
        self.cli("--cache-test", "--context", "notes", success=False)
        self.assertEqual(len(self.server.requests), 2)

    def test_streamed_cache_probe(self):
        self.server.responses = []
        for word, count in [("blue", 0), ("green", 1408)]:
            stream = frame({"choices": [], "usage": {"prompt_tokens": 1550,
                           "prompt_tokens_details": {"cached_tokens": count}}})
            stream += event({"content": word}) + event({}, "stop")
            stream += frame({"choices": [], "usage": {"completion_tokens": 2,
                            "prompt_tokens_details": {"cached_tokens": None}}}) + DONE
            self.server.responses.append((200, stream))
        p = self.cli("--cache-test", "--stream", "--cache-turns", "2", stdin="private\n")
        self.assertEqual(p.stdout, "")
        self.assertEqual(p.stderr.count("expected word=true"), 2)
        self.assertIn("cache reads: hits=1, misses=1, unknown=0", p.stderr)
        self.assertIn("cached tokens=1408, hit ratio=90.84%, output tokens=2", p.stderr)
        self.assertEqual(p.stderr.count("cache counter=prompt_tokens_details.cached_tokens"), 2)
        first, other = [json.loads(data) for data, _ in self.server.requests]
        for request in [first, other]:
            self.assertTrue(request["stream"])
            self.assertTrue(request["stream_options"]["include_usage"])
            self.assertEqual(request["max_tokens"], 128)
            self.assertNotIn("private", str(request))
            self.assertNotIn("tools", request)
        self.assertEqual(first["messages"], other["messages"][:2])

    def test_multiturn(self):
        for invalid in ("0", "-1", "1", "9", "2.5", "unlimited"):
            self.cli("--cache-test", "--cache-turns", invalid, success=False)
        self.cli("--cache-turns", "5", success=False)
        self.assertEqual(len(self.server.requests), 0)
        cases = ["blue", "green", "paper", "box", "70"]
        self.server.responses = [
            completion(word, prompt_tokens=1600, prompt_cache_hit_tokens=1500 if i == 3 else 0)
            for i, word in enumerate(cases)
        ]
        result = self.cli("--cache-test", "--cache-turns", "5")
        self.assertEqual(result.stderr.count("expected word=true"), 5)
        self.assertIn("input tokens=8000, cached tokens=1500, hit ratio=18.75%", result.stderr)
        self.assertEqual(len(self.server.requests), 5)
        prefix = []
        for i, (body, _) in enumerate(self.server.requests):
            request = json.loads(body)
            self.assertEqual(request["max_tokens"], 128)
            self.assertEqual(len(request["messages"]), (i + 1) * 2)
            self.assertEqual(request["messages"][:len(prefix)], prefix)
            prefix = request["messages"] + [{"role": "assistant", "content": cases[i]}]

    def test_payment(self):
        self.server.responses = [(402, {"error": {"message": KEY + " private detail"}})]
        p = self.cli("--cache-test", success=False)
        self.assertIn("payment", p.stderr)
        self.assertNotIn("private detail", p.stderr)
        self.assertNotIn("hit ratio", p.stderr)
        self.assertEqual(len(self.server.requests), 1)

    def test_context_file(self):
        self.server.responses = [completion("ok"), completion("ok"), completion("ok")]
        (self.dir / "brief.txt").write_bytes(b"\xef\xbb\xbfStable brief.\r\nLine 2")
        opts = ("--context", "brief.txt", "--cache-key", "audit.1", "--no-mcp", "--no-stream")
        self.cli(*opts, stdin="first\nsecond\n")
        (self.dir / "brief.txt").write_bytes(b"Stable brief.\nLine 2")
        self.cli(*opts, "another")
        before, after, independent = [json.loads(b) for b, _ in self.server.requests]
        self.assertEqual(before["messages"], after["messages"][:2])
        self.assertEqual(before["messages"][1]["content"].removesuffix("first"),
                         independent["messages"][1]["content"].removesuffix("another"))
        for request in [before, after, independent]:
            self.assertEqual(str(request).count("Stable brief."), 1)
            self.assertNotIn("brief.txt", str(request))
            self.assertEqual(request["prompt_cache_key"], "audit.1")
            self.assertNotIn("stream_options", request)
        (self.dir / "brief.txt").write_text(KEY)
        self.cli(*opts, "task", success=False)
        self.cli("--cache-key", "spaces not allowed", "task", success=False)
        self.assertEqual(len(self.server.requests), 3)

    def test_json_thinking(self):
        status, raw = completion("<think>hidden</think>\n\nVisible answer")
        raw["choices"][0]["message"]["reasoning"] = "private"
        self.server.responses = [(status, raw), completion("<think>unfinished")]
        p = self.cli("--stream", "task")
        self.assertEqual(p.stdout, "Visible answer\n")
        self.assertNotIn("private", p.stderr)
        p = self.cli("--no-stream", "task", success=False)
        self.assertNotIn("unfinished", p.stdout + p.stderr)
        self.assertIn("no visible answer", p.stderr)

    def test_research(self):
        notes = self.dir / "private-notes.txt"
        notes.write_text("Private line one\nThe warning was DISMISSED.\nPrivate line three\n")
        status, reply = completion()
        calls = reply["choices"][0]["message"]["tool_calls"]
        calls[0]["function"] = {"name": "evidence_find", "arguments": '{"query":"dismissed"}'}
        calls.append({"type": "function", "id": "lines", "function": {
            "name": "evidence_lines", "arguments": '{"start":2,"count":1}'}})
        calls.append({"type": "function", "id": "bad", "function": {
            "name": "evidence_find", "arguments": '{"query":"line","path":"other.txt"}'}})
        self.server.responses = [(status, reply), completion("see L2")]
        p = self.cli("--research", "--evidence", str(notes), "--yes", "review", servers={"local": STDIO})
        self.assertEqual(p.stdout, "see L2\n")
        first, follow = [json.loads(body) for body, _ in self.server.requests]
        self.assertEqual(first["tools"], follow["tools"])
        self.assertEqual([t["function"]["name"] for t in first["tools"]],
                         ["advisory_lookup", "echo", "evidence_find", "evidence_lines", "paper_search", "zulu"])
        self.assertNotIn("DISMISSED", str(first))
        self.assertNotIn(notes.name, str(follow))
        self.assertNotIn("Private line", str(follow))
        self.assertEqual(follow["messages"][-3]["content"], "L2  The warning was DISMISSED.")
        self.assertEqual(follow["messages"][-2]["content"], "L2  The warning was DISMISSED.")
        self.assertIn("unexpected research tool arguments", follow["messages"][-1]["content"])

    def test_direct(self):
        (self.dir / "mcp.json").write_text("invalid JSON")
        sarif = {"version": "2.1.0", "runs": [{"results": [
            {"ruleId": "internal-only", "level": "warning", "baselineState": "new"},
            {"level": "error", "message": {"text": "internal-only"}}
        ]}]}
        (self.dir / "existing.sarif").write_text(json.dumps(sarif))
        p = self.cli("--lookup", "sarif", "--evidence", "existing.sarif", missing="REDLOOP_API_KEY")
        self.assertNotIn("internal-only", p.stdout + p.stderr)
        self.assertIn("2 inline results", p.stdout)
        self.assertIn("error 1   warning 1", p.stdout)
        self.cli("--lookup", "sarif", "--evidence", "existing.sarif", "extra", success=False)
        (self.dir / "report.txt").write_text("one\nline two\nthree\n")
        p = self.cli("--lookup", "find", "--evidence", "report.txt", "TWO", missing="REDLOOP_API_KEY")
        self.assertEqual(p.stdout, "L2  line two\n")
        self.cli("--lookup", "advisory", "../../path", missing="REDLOOP_API_KEY", success=False)
        self.cli("--lookup", "papers", "--evidence", "report.txt", "test", success=False)
        self.cli("--cache-test", "--research", success=False)
        self.cli("--cache-test", "--evidence", "report.txt", success=False)
        self.cli("--lookup", "find", "test", success=False)
        p = self.cli("--no-mcp", "--research", stdin="/tools\n/stats\n/help\n/exit\n")
        self.assertIn("paper_search", p.stderr)
        self.assertIn("advisory_lookup", p.stderr)
        self.assertNotIn("evidence_find", p.stderr)
        self.assertNotIn("MCP server", p.stderr)
        self.assertFalse(self.server.requests)

    def test_research_denied(self):
        (self.dir / "notes.txt").write_text("Private report text\n")
        status, reply = completion()
        reply["choices"][0]["message"]["tool_calls"][0]["function"] = {
            "name": "evidence_lines", "arguments": '{"start":1}'}
        self.server.responses = [(status, reply), completion("no data")]
        self.cli("--evidence", "notes.txt", "task", stdin="yes\n")
        request = json.loads(self.server.requests[1][0])
        self.assertNotIn("Private report", str(request))
        self.assertIn("denied", request["messages"][-1]["content"])

    def test_env(self):
        self.assertIn("Usage:", self.cli("--help", missing="REDLOOP_API_KEY").stdout)
        for name in ("REDLOOP_API_KEY", "REDLOOP_MODEL", "REDLOOP_BASE_URL"):
            self.assertIn(name, self.cli("task", missing=name, success=False).stderr)
        self.assertFalse(self.server.requests)


if __name__ == "__main__":
    if sys.argv[1:] == ["stdio"]:
        stdio()
    else:
        unittest.main()
