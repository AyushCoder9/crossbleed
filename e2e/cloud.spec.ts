import { expect, test } from "@playwright/test";

test("a team's project stays private until somebody is invited", async ({ browser, page }) => {
  await page.goto("/app");
  await page.getByRole("button", { name: "Start as a guest" }).click();
  await page.getByLabel("Name your team").fill("Asha's team");
  await page.getByRole("button", { name: "Create it" }).click();
  await page.getByRole("button", { name: "Add the sample project" }).click();
  await page.getByRole("link", { name: /Till \(sample\)/ }).click();
  await expect(page.locator("tbody tr")).toHaveCount(8);
  const project = page.url();
  await page.goto(`${project}?tab=openings`);
  await expect(page.locator("tbody tr")).toHaveCount(4);
  await page.goto(`${project}?tab=evidence`);
  await page.getByRole("button", { name: "Sign a new pack" }).click();
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: /Signed/ }).click()]);
  await page.goto("/verify");
  await page.locator("#pick").setInputFiles(await file.path());
  await page.getByRole("button", { name: "Check the signature" }).click();
  await expect(page.getByText("Genuine.")).toBeVisible();

  const stranger = await (await browser.newContext()).newPage();
  await stranger.goto(project);
  await expect(stranger).toHaveURL(/sign-in/);
  await stranger.getByRole("button", { name: "Start as a guest" }).click();
  await stranger.waitForURL(/\/app/);
  expect((await stranger.goto(project))?.status()).toBe(404);

  await page.goto("/app");
  await page.getByRole("link", { name: "Team settings" }).click();
  await page.getByRole("button", { name: "Make a link" }).click();
  await stranger.goto(await page.locator("p code").first().innerText());
  await stranger.getByRole("button", { name: "Join the team" }).click();
  await stranger.waitForURL(/\/app$/);
  expect((await stranger.goto(project))?.status()).toBe(200);
  expect(
    await stranger.evaluate(
      (id) => fetch(`/api/v1/projects/${id}`, { method: "DELETE" }).then((r) => r.status),
      project.split("/").pop(),
    ),
  ).toBe(403);
});
test("requests from other sites are refused", async ({ request }) => {
  expect(
    (await request.post("/api/v1/orgs", { headers: { origin: "https://evil.example" }, data: { name: "x" } })).status(),
  ).toBe(403);
});
