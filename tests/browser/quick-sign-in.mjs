// Quick Print recovery uses fixture-only reads. Run with a local, read-only preview.
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.argv[2] || "http://127.0.0.1:8799");
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname), "use a loopback preview");
const browser = await chromium.launch({ executablePath: process.env.PI_HUB_CHROMIUM });
const job = { id: "fixture-job", name: "Sample model.stl", state: "draft", model_bytes: 2048, settings: {} };
const heading = (page) => page.getByRole("heading", { name: "Sign in to use Quick Print" });
const wait = { timeout: 4000 };
let status, writes = 0;
const poke = async (page) => {
  await Promise.all([
    page.waitForResponse((r) => new URL(r.url()).pathname === "/api/quick/jobs" && r.status() === status),
    page.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))),
  ]);
  await page.locator('.page-workshop[aria-busy="false"]').waitFor(wait);
};
async function fixture() {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: "reduce", serviceWorkers: "block",
  });
  const page = await context.newPage();
  await page.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== base.origin) return route.abort();
    if (req.method() !== "GET") { writes++; return route.abort(); }
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (url.pathname === "/api/me") return route.fulfill({ json: { role: status === 200 ? "owner" : "none" } });
    if (url.pathname === "/api/quick/jobs") return route.fulfill({
      status, json: status === 200 ? { jobs: [job] } : { detail: status === 401 ? "Sign in as the owner first." : "Unavailable" },
    });
    if (url.pathname === "/api/quick/worker") return route.fulfill({ json: { state: "none" } });
    if (url.pathname === "/api/needs") return route.fulfill({ json: { needs: [] } });
    return route.fulfill({ status: 503, json: {} });
  });
  await page.goto(new URL("/quick", base).href);
  return { context, page };
}
try {
  status = 401;
  let { context, page } = await fixture();
  await heading(page).waitFor(wait);
  const link = page.getByRole("link", { name: "Open Settings to sign in" });
  const size = await link.boundingBox();
  assert.ok(size?.width >= 44 && size.height >= 44, `sign-in link is easy to tap: ${JSON.stringify(size)}`);
  assert.match(await page.locator("#updated").textContent(), /sign in to check/i);
  assert.match(await page.locator("#page-sources").textContent(), /sign-in required/i);
  assert.equal(await page.getByText(/didn't answer|didn’t answer|not answering/i).count(), 0);
  await link.focus();
  await poke(page);
  assert.equal(await link.evaluate((el) => document.activeElement === el), true, "background refresh must not take focus away");
  await link.press("Enter");
  await page.waitForURL("**/settings#group-people");
  await page.getByLabel("Owner password").waitFor(wait);
  await context.close();

  status = 200;
  ({ context, page } = await fixture());
  await page.getByText(job.name, { exact: true }).first().waitFor(wait);
  status = 401;
  await poke(page);
  await heading(page).waitFor(wait);
  assert.equal(await page.getByText(job.name, { exact: true }).first().isVisible(), true);
  assert.match(await page.locator(".page-notice").textContent(), /earlier information is still shown/i);
  status = 200;
  await poke(page);
  await heading(page).waitFor({ state: "hidden", ...wait });
  assert.match(await page.locator("#updated").textContent(), /page checked just now/i);
  await context.close();

  status = 503;
  ({ context, page } = await fixture());
  await page.getByRole("button", { name: "Retry now" }).waitFor(wait);
  assert.match(await page.locator(".page-notice").textContent(), /didn’t answer/i);
  assert.match(await page.locator("#updated").textContent(), /page unavailable/i);
  assert.equal(await heading(page).count(), 0);
  assert.equal(writes, 0, "passive refresh and following Settings must not send writes");
  await context.close();
  console.log("Quick Print sign-in: signed-out recovery, focused link during refresh, earlier readings and recovery, genuine outage passed.");
} finally {
  await browser.close();
}
