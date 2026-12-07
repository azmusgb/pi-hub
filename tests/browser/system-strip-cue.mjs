// Run against the read-only preview: node tests/browser/system-strip-cue.mjs [preview URL].
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.argv[2] || "http://127.0.0.1:8799");
const browser = await chromium.launch({ executablePath: process.env.PI_HUB_CHROMIUM });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, serviceWorkers: "block" });
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== base.origin || route.request().method() !== "GET") return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (url.pathname === "/api/me") return route.fulfill({ json: { role: "owner" } });
    return route.fulfill({ status: 503, json: {} });
  });
  await page.goto(new URL("/system", base).href);
  const strip = page.getByRole("navigation", { name: "System pages" });
  const hint = page.getByText("Scroll for more System pages.", { exact: true });
  await hint.waitFor({ state: "visible" });
  const settings = strip.getByRole("link", { name: "Settings", exact: true });
  const map = strip.getByRole("link", { name: "Site map", exact: true });
  assert.equal(await settings.evaluate((el) => el.getBoundingClientRect().right > el.parentElement.getBoundingClientRect().right), true);
  await strip.locator('[aria-current="page"]').focus();
  await page.waitForFunction(() => {
    const nav = document.querySelector(".system-strip");
    return nav?.dataset.more === "end";
  });
  await settings.focus();
  assert.equal(await settings.evaluate((el) => document.activeElement === el &&
    el.getBoundingClientRect().right <= el.parentElement.getBoundingClientRect().right + 1), true, "Keyboard focus brings Settings into the strip");
  await map.focus();
  assert.equal(await map.evaluate((el) => document.activeElement === el &&
    el.getBoundingClientRect().right <= el.parentElement.getBoundingClientRect().right + 1), true, "Site map is keyboard reachable");
  await page.keyboard.press("Enter");
  await page.waitForURL("**/map");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForFunction(() => document.querySelector(".system-strip")?.dataset.more === "");
  assert.equal(await hint.isVisible(), false, "No cue when all pages are visible");
  console.log("System strip: the phone cue appears only on overflow; Settings and Site map are keyboard reachable.");
} finally {
  await browser.close();
}
