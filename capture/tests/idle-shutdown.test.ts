import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { CAPTURE_IDLE_TIMEOUT_MS, stopWhenIdle } from "../idle-shutdown";
import { createCaptureServer } from "../server";

function latch() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

async function startServer(t: TestContext, server: Server) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const stopped = new Promise<void>(resolve => stopWhenIdle(server, resolve));
  t.after(() => {
    if (!server.listening) return;
    server.close();
    server.closeAllConnections();
  });
  const listening = once(server, "listening");
  server.listen(0, "127.0.0.1");
  await listening;
  return { stopped, origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

test("a cold container that receives no request stops after the idle timeout", { timeout: 5_000 }, async t => {
  const server = createCaptureServer("https://read.example.com");
  const { stopped } = await startServer(t, server);
  t.mock.timers.tick(CAPTURE_IDLE_TIMEOUT_MS - 1);
  assert.equal(server.listening, true);
  t.mock.timers.tick(1);
  await stopped;
  assert.equal(server.listening, false);
});

test("an interrupted capture releases the container to sleep", { timeout: 5_000 }, async t => {
  const entered = latch();
  const disconnected = latch();
  const server = createCaptureServer("https://read.example.com", async (_url, _origin, options) => {
    assert.ok(options?.signal);
    options.signal.addEventListener("abort", () => disconnected.resolve(), { once: true });
    entered.resolve();
    await disconnected.promise;
    throw options.signal.reason;
  });
  const { origin, stopped } = await startServer(t, server);
  const controller = new AbortController();
  const result = assert.rejects(fetch(origin + "/capture", {
    method: "POST",
    body: JSON.stringify({ url: "https://example.com/article" }),
    signal: controller.signal,
  }), { name: "AbortError" });
  await entered.promise;
  t.mock.timers.tick(2 * CAPTURE_IDLE_TIMEOUT_MS);
  assert.equal(server.listening, true);

  controller.abort();
  await result;
  await disconnected.promise;
  t.mock.timers.tick(CAPTURE_IDLE_TIMEOUT_MS - 1);
  assert.equal(server.listening, true);
  t.mock.timers.tick(1);
  await stopped;
});

test("a response stream keeps the container awake until it finishes", { timeout: 5_000 }, async t => {
  const finish = latch();
  const streamClosed = latch();
  const server = createServer(async (request, response) => {
    if (request.url === "/stream") {
      response.once("close", streamClosed.resolve);
      response.write("part one");
      await finish.promise;
      response.end(", part two");
      return;
    }
    response.end("ready");
  });
  const { origin, stopped } = await startServer(t, server);
  const streaming = await fetch(origin + "/stream");
  assert.equal(await (await fetch(origin)).text(), "ready");
  t.mock.timers.tick(2 * CAPTURE_IDLE_TIMEOUT_MS);
  assert.equal(server.listening, true);

  finish.resolve();
  assert.equal(await streaming.text(), "part one, part two");
  await streamClosed.promise;
  t.mock.timers.tick(CAPTURE_IDLE_TIMEOUT_MS);
  await stopped;
});
