// Run against the read-only preview: node tests/browser/quick-upload.mjs [preview URL].
import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = new URL(process.argv[2] || "http://127.0.0.1:8799");
const browser = await chromium.launch({ executablePath: process.env.PI_HUB_CHROMIUM });
try {
  for (const width of [320, 390, 1024]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: true, serviceWorkers: "block" });
    const page = await context.newPage();
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== base.origin || route.request().method() !== "GET") return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      const json = {
        "/api/me": { role: "owner" }, "/api/quick/jobs": { jobs: [] }, "/api/quick/worker": { state: "none" },
        "/api/needs": { items: [], count: 0 },
      }[url.pathname];
      return json ? route.fulfill({ json }) : route.fulfill({ status: 503, json: {} });
    });
    await page.goto(new URL("/quick", base).href);
    await page.getByText("No model yet", { exact: true }).waitFor();
    const drop = page.locator("label.quick-drop");
    const file = drop.locator("input[type=file]");
    assert.equal(await page.getByRole("button", { name: "Choose a model", exact: true }).count(), 0);
    assert.equal(await file.count(), 1);
    await file.focus();
    assert.notEqual(await drop.evaluate((el) => getComputedStyle(el).outlineStyle), "none", "Picker focus outlines the whole drop zone");
    let chooser = page.waitForEvent("filechooser");
    await page.keyboard.press("Space");
    assert.equal(await (await chooser).element().getAttribute("id"), "quick-file", "Keyboard opens the picker");
    chooser = page.waitForEvent("filechooser");
    await drop.tap();
    assert.equal(await (await chooser).element().getAttribute("id"), "quick-file", "Touch opens the same picker");
    await page.getByText("No slicing worker yet.", { exact: false }).waitFor();
    assert.equal(await file.isEnabled(), true, "An absent worker does not disable uploading");
    await context.close();
  }
  console.log("3 Quick Print flows: a single file picker works by keyboard and touch, with no Mac worker.");
} finally {
  await browser.close();
}
