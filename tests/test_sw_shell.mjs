// The service worker (hub/static/sw.js), run here with a stubbed cache: what its install list names, and what its fetch
// handler saves.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const STATIC = new URL("../hub/static/", import.meta.url);
const SOURCE = fs.readFileSync(new URL("sw.js", STATIC), "utf8");
// The one path in the list that is not a file under /static: the hub answers "/" with the shell's index.html (hub/app.py).
const ROUTES = { "/": "index.html" };

// sw.js in a context of its own: its listeners by event name, and every cache call it makes.
function worker({ fetch = null } = {}) {
  const listeners = {}, added = [], put = [];
  const cache = { addAll: async (files) => { added.push(...files); }, put: async (request, response) => { put.push({ request, response }); } };
  const context = vm.createContext({
    URL, Promise, fetch,
    location: { origin: "https://hub.example" },
    caches: { open: async () => cache, keys: async () => [], delete: async () => true, match: async (request) => ({ cached: request.url }) },
    self: { addEventListener: (name, fn) => { listeners[name] = fn; }, skipWaiting: async () => {}, clients: { claim: async () => {} } },
  });
  vm.runInContext(SOURCE, context, { filename: "sw.js" });
  return { listeners, added, put };
}

test("every path the worker installs is a file under hub/static: cache.addAll fails whole on one missing path (PT-08)", async () => {
  const { listeners, added } = worker();
  let done;
  listeners.install({ waitUntil: (p) => { done = p; } });
  await done;
  assert.ok(added.length > 50, `the install list was read (${added.length} paths)`);
  assert.deepEqual(added.filter((p, i) => added.indexOf(p) !== i), [], "no path is listed twice (Chrome refuses addAll with a duplicate request)");
  const missing = added.filter((p) => {
    const rel = p in ROUTES ? ROUTES[p] : p.startsWith("/static/") ? p.slice("/static/".length) : null;
    return rel === null || !fs.statSync(new URL(rel, STATIC), { throwIfNoEntry: false })?.isFile();
  });
  assert.deepEqual(missing, [], "listed in sw.js but not served: the new worker would never install");
});

// One GET through the fetch handler: what the page got back, and what the worker saved.
async function fetched(answer, path = "/static/js/now.js") {
  const { listeners, put } = worker({ fetch: async () => { if (answer instanceof Error) throw answer; return answer; } });
  const request = { method: "GET", url: `https://hub.example${path}` };
  let reply = null;
  listeners.fetch({ request, respondWith: (p) => { reply = p; } });
  const got = reply && await reply;
  await new Promise((r) => setImmediate(r));  // the save is not awaited by the reply
  return { got, put, handled: reply !== null };
}
const response = (status) => { const r = { status, ok: status >= 200 && status < 300, clone: () => ({ ...r, copy: true }) }; return r; };

test("the worker saves a good answer and hands it to the page", async () => {
  const good = response(200);
  const { got, put } = await fetched(good);
  assert.equal(got, good);
  assert.equal(put.length, 1);
  assert.equal(put[0].request.url, "https://hub.example/static/js/now.js");
  assert.equal(put[0].response.copy, true, "a copy is saved: the page reads the original");
});

test("an answer that is not ok is handed to the page but never saved over the good file (PT-12)", async () => {
  for (const status of [502, 503, 500, 404]) {
    const bad = response(status);
    const { got, put } = await fetched(bad);
    assert.equal(got, bad, `${status} still reaches the page`);
    assert.deepEqual(put, [], `a ${status} (the hub restarting during a deploy) replaced the saved file`);
  }
});

test("with no network the saved file answers, and live data is never the worker's", async () => {
  const { got, put } = await fetched(new Error("offline"));
  assert.deepEqual(got, { cached: "https://hub.example/static/js/now.js" });
  assert.deepEqual(put, []);
  assert.equal((await fetched(response(200), "/api/now")).handled, false, "/api/ is left to the network");
});
