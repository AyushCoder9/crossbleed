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
  await page
    .getByRole("link", { name: /of another company/ })
    .first()
    .click();
  await expect(page.getByRole("heading", { name: "This path is closed" })).toBeVisible();
  await page.goto(`${project}?tab=history`);
  await expect(page.getByText("No path between companies")).toBeVisible();
  await page.locator("#moment").press("ArrowLeft");
  await page.locator("#moment").press("ArrowLeft");
  await expect(page.getByText("Opened here:").first()).toBeVisible();
  await page.goto(`${project}?tab=strength`);
  await expect(page.locator(".bignum")).toContainText("removed rules noticed");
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
test("a guest adds a passkey, signs out, and comes back with it", async ({ page }) => {
  // Chrome's own software security key, so the real passkey code runs on both sides
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  await page.goto("/app");
  await page.getByRole("button", { name: "Start as a guest" }).click();
  await page.getByLabel("Name your team").fill("Passkey team");
  await page.getByRole("button", { name: "Create it" }).click();
  await expect(page.getByText("Passkey team").first()).toBeVisible();
  await page.getByRole("button", { name: "Add a passkey" }).click();
  await expect(page.getByText("Passkey saved.")).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL((u) => u.pathname === "/");
  await page.goto("/app");
  await expect(page).toHaveURL(/sign-in/);
  await page.getByRole("button", { name: "Use my passkey" }).click();
  await page.waitForURL(/\/app$/);
  await expect(page.getByText("Passkey team").first()).toBeVisible();
});
test("GitHub's messages are refused without a signature", async ({ request }) => {
  expect((await request.post("/api/github/webhook", { data: {} })).status()).toBe(401);
});
