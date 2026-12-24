import { gzipSync } from "node:zlib";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

const problems = (page: Page) => {
  const out: string[] = [];
  page.on("pageerror", (e) => out.push(e.message));
  page.on("console", (m) => m.type() === "error" && out.push(m.text()));
  return out;
};
const accessible = async (page: Page) => {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  expect(
    r.violations.map(
      (v) =>
        `${v.id}: ${v.nodes
          .slice(0, 3)
          .map((n) => `${n.target} ${JSON.stringify(n.any[0]?.data ?? "")}`)
          .join(" ")}`,
    ),
  ).toEqual([]);
};

for (const path of ["/", "/docs", "/verify", "/sign-in", "/demo"])
  test(`${path} loads, fits the screen and is accessible in both themes`, async ({ page }) => {
    const errors = problems(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(path);
    await page.waitForTimeout(1500);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await accessible(page);
    await page.getByRole("button", { name: "Lamp" }).first().click();
    await page.waitForTimeout(1500);
    await accessible(page);
    expect(errors).toEqual([]);
  });

test("without a graphics chip the words stay readable in both themes", async ({ page }) => {
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  await page.goto("/");
  await expect(page.locator(".stage.still")).toBeAttached();
  await accessible(page);
  await page.getByRole("button", { name: "Lamp" }).first().click();
  await accessible(page);
});

test("the demo catches a leak, accepts the fix, and the network stays blocked", async ({ page }) => {
  const errors = problems(page);
  await page.goto("/demo");
  await page.getByRole("button", { name: "Start the demo" }).click();
  await page.getByRole("button", { name: "Now break the app" }).click({ timeout: 60_000 });
  await page.getByRole("button", { name: "Let Crossbleed check it" }).click();
  await expect(page.locator(".verdict")).toContainText("8 new paths", { timeout: 30_000 });
  await page.getByRole("button", { name: "Repeat it" }).first().click();
  await expect(page.getByText("Still open.")).toBeVisible({ timeout: 20_000 });
  await page.getByText("The correct app").click();
  await page.getByRole("button", { name: "Run the check" }).click();
  await expect(page.locator(".verdict")).toContainText("No path between shops", { timeout: 30_000 });
  await page.getByLabel("Code", { exact: true }).fill(`await fetch("/api/v1/orgs"); return {};`);
  expect(errors).toEqual([]);
  await page.getByRole("tab", { name: "Look around" }).click();
  await page.locator("#page").selectOption({ label: "One receipt (GET /receipts/:id)" });
  await expect(page.locator(".sheet .day")).toContainText(/fetch|network|Load failed|not allowed/i);
});
test("a fix has to shut strangers out and let owners in", async ({ page }) => {
  await page.goto("/demo");
  await page.getByRole("button", { name: "Start the demo" }).click();
  await page.getByRole("tab", { name: "Fix it" }).click({ timeout: 60_000 });
  await page.getByText("Let only owners open it").click();
  await expect(page.locator(".verdict")).toContainText("new path", { timeout: 30_000 });
  await page.getByText("Check the shop after loading").click();
  await expect(page.locator(".verdict")).toContainText("owners are locked out", { timeout: 30_000 });
  await page.getByText("Put the shop in the query").click();
  await expect(page.locator(".verdict")).toContainText("No path between shops", { timeout: 30_000 });
});
test("code that never ends is stopped and the demo recovers", async ({ page }) => {
  await page.goto("/demo");
  await page.getByRole("button", { name: "Start the demo" }).click();
  await page.getByRole("tab", { name: "Break it" }).click({ timeout: 60_000 });
  await page.getByLabel("Code", { exact: true }).fill("for (;;) {}");
  await page.getByRole("button", { name: "Run the check" }).click();
  await expect(page.getByText(/did not finish in time/).first()).toBeVisible({ timeout: 40_000 });
  await page.getByText("The correct app").click();
  await page.getByRole("button", { name: "Run the check" }).click();
  await expect(page.locator(".verdict")).toContainText("No path between shops", { timeout: 40_000 });
});
test("a browser that cannot run the demo gets a recorded run", async ({ page }) => {
  await page.route("**/bench/*.bin", (r) => r.abort());
  await page.goto("/demo");
  await page.getByRole("button", { name: "Start the demo" }).click();
  await page.getByRole("button", { name: "Look at a recorded run instead" }).click();
  await expect(page.locator(".verdict")).toContainText("8 new paths");
  await page.getByLabel("The change to the app").selectOption({ label: "Harmless tidy-up" });
  await expect(page.locator(".verdict")).toContainText("No path between shops");
});
test("the home page stays light and does not jump", async ({ page }, info) => {
  test.skip(info.project.name === "safari", "layout shift is only measured by Chrome");
  await page.addInitScript(() => {
    Object.assign(window, { shift: 0 });
    new PerformanceObserver((l) => {
      for (const e of l.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[])
        if (!e.hadRecentInput) (window as unknown as { shift: number }).shift += e.value;
    }).observe({ type: "layout-shift", buffered: true });
  });
  const files: Promise<{ kind: string; size: number }>[] = [];
  page.on("response", (r) => {
    const kind = r.request().resourceType();
    if (["script", "stylesheet", "font"].includes(kind))
      files.push(r.body().then((b) => ({ kind, size: kind === "font" ? b.length : gzipSync(b).length })));
  });
  await page.goto("/");
  await expect(page.locator("h1").first()).toBeVisible();
  await page.waitForTimeout(4000);
  const all = await Promise.all(files);
  const size = (kind: string) => all.filter((f) => f.kind === kind).reduce((n, f) => n + f.size, 0);
  console.log(`scripts ${size("script")}, styles ${size("stylesheet")}, fonts ${size("font")}`);
  expect(size("script")).toBeLessThan(460_000);
  expect(size("stylesheet")).toBeLessThan(30_000);
  expect(size("font")).toBeLessThan(200_000);
  expect(await page.evaluate(() => (window as unknown as { shift: number }).shift)).toBeLessThan(0.05);
});
