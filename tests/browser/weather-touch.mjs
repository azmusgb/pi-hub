// Weather's two phone tasks: open warning advice, and reach the town field from the setup link.
// Run with: node tests/browser/weather-touch.mjs [read-only preview URL]
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.argv[2] || "http://127.0.0.1:8799");
const weather = {
  place: "Sample town", units: "F", now: { temp: 47, feels: 39, sky: "Cloudy", icon: "cloud", wind: 17, humidity: 77, uv: 1 },
  days: [{ date: "2026-12-06", high: 54, low: 33, sky: "Cloudy", rain: 40 }],
  alerts: [{ event: "Wind advisory", headline: "Gusty winds possible.", advice: "Secure loose outdoor items." }],
};
const settings = {
  homebridge: { connected: false }, digest: { on: false }, quiet: { on: false }, place: "", units: "F",
  calendar_set: false, backups: [], devices: { listed: [] }, shortcut_keys: [], log: [],
};
const browser = await chromium.launch({ executablePath: process.env.PI_HUB_CHROMIUM });
let passed = 0;
try {
  for (const width of [320, 390, 1024]) for (const colorScheme of ["light", "dark"]) {
    const context = await browser.newContext({
      viewport: { width, height: width === 320 ? 568 : 844 }, hasTouch: true, isMobile: true, colorScheme,
      serviceWorkers: "block", reducedMotion: "reduce",
    });
    const page = await context.newPage();
    let sample = { place_set: true, weather };
    await page.route("**/*", async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== base.origin || req.method() !== "GET") return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      const json = { "/api/outside": sample, "/api/me": { role: "owner" }, "/api/settings": settings }[url.pathname];
      return json ? route.fulfill({ json }) : route.fulfill({ status: 503, json: {} });
    });
    await page.goto(new URL("/weather", base).href);
    const summary = page.getByText("What to do", { exact: true });
    const size = await summary.boundingBox();
    assert.ok(size?.width >= 44 && size.height >= 44, `${width} ${colorScheme}: disclosure target ${JSON.stringify(size)}`);
    await summary.focus();
    await page.keyboard.press("Enter");
    assert.equal(await summary.evaluate((el) => document.activeElement === el && el.parentElement.open &&
      getComputedStyle(el).outlineStyle !== "none"), true, "Enter opens advice with a visible focus ring");
    assert.equal(await page.getByText(weather.alerts[0].advice).isVisible(), true);
    await page.keyboard.press("Space");
    assert.equal(await summary.evaluate((el) => el.parentElement.open), false, "Space closes advice");
    await summary.tap();
    assert.equal(await summary.evaluate((el) => el.parentElement.open), true, "Tapping opens advice");
    sample = { place_set: false, weather: null };
    await page.reload();
    await page.getByRole("link", { name: "Set it in Settings" }).tap();
    await page.waitForURL("**/settings#group-outside");
    await page.getByRole("tab", { name: "Weather and calendar", selected: true }).waitFor();
    const field = page.getByRole("textbox", { name: "Town or city" });
    await field.waitFor();
    await page.locator('.page-settings[aria-busy="false"]').waitFor();
    await page.waitForFunction(() => {
      const el = document.getElementById("place-name");
      if (!el) return false;
      const { top, bottom, left, right } = el.getBoundingClientRect();
      // Hit testing catches a fixed bar covering any corner, even when the field is in the viewport.
      const x = (left + right) / 2;
      return [[x, top + 2], [x, bottom - 2]]
        .every(([x, y]) => document.elementFromPoint(x, y) === el);
    }, null, { timeout: 3000 });
    assert.equal(await field.evaluate((el) => document.activeElement === el), false, "Arrival does not pop up the keyboard");
    const title = page.getByRole("heading", { name: "Weather", exact: true });
    assert.equal(await title.evaluate((el) => document.activeElement === el), true, "Focus lands on the Weather setting");
    await page.keyboard.press("Tab");
    assert.equal(await field.evaluate((el) => document.activeElement === el), true, "Tab reaches the town field next");
    if (process.env.WEATHER_SCREENSHOT && width === 390 && colorScheme === "dark") {
      await page.screenshot({ path: process.env.WEATHER_SCREENSHOT });
    }
    passed += 1;
    await context.close();
  }
  console.log(`${passed} weather flows: three widths × two schemes; keyboard, touch and setup link passed.`);
} finally {
  await browser.close();
}
