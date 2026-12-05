import { test, expect } from "@playwright/test";

const installApiMocks = async (page, apiRequests = []) => {
  await page.route("**/api/**", async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    apiRequests.push(pathname);
    let payload = {};
    if (pathname === "/api/projects") {
      payload = { projects: [] };
    } else if (pathname === "/api/operations") {
      payload = {
        application: { status: "healthy", name: "XûQ Central Command Center" },
        database: { status: "healthy" },
        integrity: { status: "healthy", ownership_violations: 0, hierarchy_cycles: 0 },
        portfolio: { workspaces: 0, shortcuts: 0, active: 0, paused: 0, archived: 0 },
        checked_at: "2026-12-06T00:00:00.000Z"
      };
    } else if (pathname === "/api/admin") {
      payload = {
        profile: { organization_display_name: "XûQ", contact_label: "", timezone: "Asia/Manila" },
        preferences: { theme: "system", density: "comfortable", date_format: "YYYY-MM-DD", default_landing_view: "all" },
        notifications: { in_app_tasks: 1, in_app_approvals: 1, in_app_security: 1, in_app_automation: 1 },
        members: [{ subject_id: "owner-test", role: "owner", status: "active" }],
        roles: [{ role: "owner", permission_key: "*" }],
        events: [],
        membership_management_enabled: false
      };
    } else if (pathname === "/api/approvals") {
      payload = { approvals: [] };
    } else if (pathname === "/api/approval-events") {
      payload = { events: [] };
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(payload)
    });
  });
};

test("dashboard loads, project dialog works, and mobile viewport has no horizontal overflow", async ({ page }) => {
  const pageErrors = [];
  const requestFailures = [];
  const scriptResponses = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("requestfailed", (request) => requestFailures.push(request.url() + ": " + request.failure()?.errorText));
  page.on("response", (response) => { if (new URL(response.url()).pathname === "/app.js") scriptResponses.push(response.status()); });
  const apiRequests = [];
  await installApiMocks(page, apiRequests);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page).toHaveTitle("XûQ Central Command Center");
  expect(pageErrors, pageErrors.join("\\n")).toEqual([]);
  expect(scriptResponses, JSON.stringify({ requestFailures, apiRequests })).toContain(200);
  await expect.poll(() => apiRequests.includes("/api/projects")).toBe(true);
  await expect(page.getByRole("heading", { name: "Workspace overview" })).toBeVisible();
  await expect(page.locator("#count-projects")).toHaveText("0");
  const overflowElements = await page.evaluate(() => [...document.querySelectorAll("*")]
    .map((element) => {
      const rect = element.getBoundingClientRect();
      return { tag: element.tagName, id: element.id, className: String(element.className || "").slice(0, 100), left: Math.round(rect.left), right: Math.round(rect.right), width: Math.round(rect.width) };
    })
    .filter((item) => item.width > 0 && (item.left < -1 || item.right > window.innerWidth + 1))
    .slice(0, 20));
  expect(overflowElements, JSON.stringify(overflowElements)).toEqual([]);

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.locator("#add-project").click();
  await expect(page.locator("#project-dialog")).toBeVisible();
  await page.locator("#project-dialog .close-dialog").click();
  await expect(page.locator("#project-dialog")).toBeHidden();
  expect(pageErrors).toEqual([]);
});

test("Administration and Approval Center navigation render their owner-only states", async ({ page }) => {
  const pageErrors = [];
  const requestFailures = [];
  const scriptResponses = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("requestfailed", (request) => requestFailures.push(request.url() + ": " + request.failure()?.errorText));
  page.on("response", (response) => { if (new URL(response.url()).pathname === "/app.js") scriptResponses.push(response.status()); });
  const apiRequests = [];
  await installApiMocks(page, apiRequests);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  expect(pageErrors, pageErrors.join("\\n")).toEqual([]);
  expect(scriptResponses, JSON.stringify({ requestFailures, apiRequests })).toContain(200);
  await expect.poll(() => apiRequests.includes("/api/projects")).toBe(true);

  const adminButton = page.locator('.primary-nav [data-view="admin"]');
  await expect(adminButton).toBeVisible();
  await adminButton.evaluate((element) => element.click());
  await expect(page.locator("#admin-section")).toBeVisible();
  await expect(page.locator("#admin-notice")).toContainText("Role definitions are read-only");
  await expect(page.locator("#admin-members")).toContainText("OWNER");

  await page.locator('.primary-nav [data-view="approvals"]').click();
  await expect(page.locator("#approvals-section")).toBeVisible();
  await expect(page.locator("#approval-list")).toContainText("No action approval requests");
  expect(pageErrors).toEqual([]);
});
