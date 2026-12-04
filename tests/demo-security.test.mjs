import assert from "node:assert/strict";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { createDemoServer, parseCliArgs } from "../demo/server.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const activeServers = [];
const tempDirs = [];

async function startServer(opts = {}) {
  const sandboxDir = await fs.mkdtemp(path.join(os.tmpdir(), "ultra-sec-"));
  tempDirs.push(sandboxDir);
  const srv = await createDemoServer({ port: 0, host: "127.0.0.1", stateDir: sandboxDir, ...opts });
  activeServers.push(srv);
  return srv;
}

function sendRawTcp(port, rawHttp) {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host: "127.0.0.1", port }, () => sock.write(rawHttp));
    let data = "";
    sock.setEncoding("utf8");
    sock.on("data", (c) => { data += c; });
    sock.on("end", () => resolve(data));
    sock.on("error", reject);
  });
}

async function postJson(url, body, headers = {}) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  return { status: res.status, headers: res.headers, body: await res.json() };
}

afterEach(async () => {
  while (activeServers.length) await activeServers.pop().close();
  while (tempDirs.length) await fs.rm(tempDirs.pop(), { recursive: true, force: true }).catch(() => {});
});

describe("Wave 2 Security, Robustness & Gate-0 Regression", () => {
  it("P0-1: blocks /api/tool by default, enforces allowlist, Host, Origin, and Content-Type", async () => {
    const srv = await startServer();
    const rDisabled = await postJson(`${srv.url}/api/tool`, { name: "ultra_prompt_fill" });
    assert.equal(rDisabled.status, 403);
    assert.equal(rDisabled.body.error.fault_class, "U2_POLICY");

    const rText = await fetch(`${srv.url}/api/prompt-fill`, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({ query: "赛博朋克" }),
    });
    assert.equal(rText.status, 415);

    const rOrigin = await postJson(`${srv.url}/api/prompt-fill`, { query: "赛博朋克" }, { Origin: "https://evil.example" });
    assert.equal(rOrigin.status, 403);

    const rawEvilHost = await sendRawTcp(srv.port, "GET /api/health HTTP/1.1\r\nHost: evil.com\r\nConnection: close\r\n\r\n");
    assert.match(rawEvilHost, /^HTTP\/1\.1 403 /);

    const unsafeSrv = await startServer({ unsafeDevTools: true });
    const outsideDir = await fs.mkdtemp(path.join(os.tmpdir(), "ultra-outside-"));
    tempDirs.push(outsideDir);
    const rDl = await postJson(`${unsafeSrv.url}/api/tool`, {
      name: "ultra_collect_download",
      arguments: { watchDirs: [outsideDir], outputDir: path.join(outsideDir, "out") },
    });
    assert.equal(rDl.status, 403);
    const rFfmpeg = await postJson(`${unsafeSrv.url}/api/tool`, {
      name: "ultra_media_stitch",
      arguments: { action: "extract_frames", outputDir: path.join(outsideDir, "frames"), ffmpegBin: "hostname" },
    });
    assert.equal(rFfmpeg.status, 403);
    const rAllow = await postJson(`${unsafeSrv.url}/api/tool`, {
      name: "ultra_prompt_fill",
      arguments: { query: "赛博朋克" },
    });
    assert.equal(rAllow.status, 200);
  });

  it("P0-2: malformed Host header returns 400 without crashing server", async () => {
    const srv = await startServer();
    const raw = await sendRawTcp(srv.port, "GET / HTTP/1.1\r\nHost: bad:host:99999\r\nConnection: close\r\n\r\n");
    assert.match(raw, /^HTTP\/1\.1 400 /);
    assert.match(raw, /U1_INPUT/);
    const health = await fetch(`${srv.url}/api/health`);
    assert.equal(health.status, 200);
  });

  it("P0-3: auto-heals MCP child crash preserving state.json, and trips circuit after >3 kills in 60s", async () => {
    const srv = await startServer();
    const created = await postJson(`${srv.url}/api/pipeline`, { workflow: "whisk_to_flow", title: "Before Kill" });
    assert.equal(created.status, 200);
    const oldPid = (await (await fetch(`${srv.url}/api/health`)).json()).mcpPid;

    for (let i = 1; i <= 3; i += 1) {
      srv.bridge.killChildForChaos();
      await new Promise((r) => setTimeout(r, 60));
      const h = await (await fetch(`${srv.url}/api/health`)).json();
      assert.equal(h.ok, true);
      assert.equal(h.restartCount, i);
      assert.notEqual(h.mcpPid, oldPid);
    }

    const plCheck = await (await fetch(`${srv.url}/api/pipeline?pipelineId=${created.body.pipeline.id}`)).json();
    assert.equal(plCheck.found, true);

    srv.bridge.killChildForChaos();
    await new Promise((r) => setTimeout(r, 60));
    const tripped = await fetch(`${srv.url}/api/health`);
    assert.equal(tripped.status, 503);
    const trippedBody = await tripped.json();
    assert.equal(trippedBody.mcpReady, false);
    assert.equal(trippedBody.circuitOpen, true);
    assert.equal(trippedBody.error.fault_class, "U3_TRANSPORT");
  });

  it("P0-4: EADDRINUSE cleans up MCP child and temporary sandbox directory", async () => {
    const srv1 = await startServer();
    const beforeDirs = (await fs.readdir(os.tmpdir())).filter((d) => d.startsWith("ultra-hub-demo-"));
    await assert.rejects(() => createDemoServer({ port: srv1.port, host: "127.0.0.1", stateDir: null }), /EADDRINUSE/);
    const afterDirs = (await fs.readdir(os.tmpdir())).filter((d) => d.startsWith("ultra-hub-demo-"));
    assert.deepEqual(afterDirs, beforeDirs);
  });

  it("P1-1 & P1-2 & P1-3 & P2-1: 413 Connection:close, strict 400 validation, CLI args, prompt auto-match", async () => {
    assert.throws(() => parseCliArgs(["--port", "8102abc"], {}), /Invalid port/);
    assert.throws(() => parseCliArgs(["--port"], {}), /Missing value/);
    assert.equal(parseCliArgs(["--host=0.0.0.0", "--state-dir=/tmp/s"], {}).host, "0.0.0.0");

    const srv = await startServer();
    const big = "x".repeat(400 * 1024);
    const r413 = await postJson(`${srv.url}/api/prompt-fill`, JSON.stringify({ query: big }));
    assert.equal(r413.status, 413);
    assert.equal(r413.headers.get("connection"), "close");
    assert.equal((await fetch(`${srv.url}/api/health`)).status, 200);

    for (const badRemaining of ["", null, "abc", -5]) {
      const r = await postJson(`${srv.url}/api/quota`, { kind: "flow_credits", remaining: badRemaining });
      assert.equal(r.status, 400);
      assert.equal(r.body.error.fault_class, "U1_INPUT");
    }
    const rBadPipe = await postJson(`${srv.url}/api/pipeline`, { pipelineId: "x" });
    assert.equal(rBadPipe.status, 400);
    const rNull = await postJson(`${srv.url}/api/pipeline`, "null");
    assert.equal(rNull.status, 400);
    for (const badCount of [-5, 0, 999, "abc"]) {
      const r = await postJson(`${srv.url}/api/stress-lock`, { count: badCount });
      assert.equal(r.status, 400);
    }

    const rCyber = await postJson(`${srv.url}/api/prompt-fill`, { query: "赛博朋克" });
    assert.equal(rCyber.body.matched.category, "cyberpunk_noir");
    const rPoster = await postJson(`${srv.url}/api/prompt-fill`, { query: "海报" });
    assert.equal(rPoster.body.matched.category, "travel_poster");
  });

  it("Gate-0 G-5: all demo/* and tests/demo-*.test.mjs files obey <=300 line limit and zero alert()", async () => {
    for (const dir of ["demo", "tests"]) {
      const entries = await fs.readdir(path.join(REPO_ROOT, dir), { withFileTypes: true });
      for (const ent of entries) {
        if (!ent.isFile()) continue;
        if (dir === "tests" && !ent.name.startsWith("demo-")) continue;
        const text = await fs.readFile(path.join(REPO_ROOT, dir, ent.name), "utf8");
        const lines = text.split(/\r?\n/).length;
        assert.ok(lines <= 300, `${dir}/${ent.name} has ${lines} lines (>300 limit)`);
        if (ent.name.endsWith(".js")) {
          assert.equal(/\balert\s*\(/.test(text), false, `${dir}/${ent.name} must not use alert()`);
        }
      }
    }
  });
});
