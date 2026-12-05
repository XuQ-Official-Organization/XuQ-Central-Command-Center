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
  const documentWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(documentWidth, "document scroll width must not exceed the mobile viewport").toBeLessThanOrEqual(390);

  await expect(page.locator("#add-project")).toBeVisible();
  await page.locator("#add-project").click();
  await expect(page.locator("#project-dialog")).toBeVisible();
  await page.locator("#project-dialog .close-dialog").first().click();
  await expect(page.locator("#project-dialog")).toBeHidden();
  const mobileWidthAfterDialog = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(mobileWidthAfterDialog).toBeLessThanOrEqual(390);
  expect(pageErrors).toEqual([]);
});

test("Administration and Approval Center navigation render their owner-only states", async ({ page }) => {
  test.setTimeout(15_000);
  console.log("e2e-nav:start");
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

  const adminButtonCount = await page.locator('.primary-nav [data-view="admin"]').count();
  expect(adminButtonCount).toBe(1);
  console.log("e2e-nav:admin-button-found");
  await page.evaluate(() => document.querySelector('.primary-nav [data-view="admin"]').click());
  console.log("e2e-nav:admin-clicked");
  await expect(page.locator("#admin-section")).toBeVisible();
  console.log("e2e-nav:admin-visible");
  await expect(page.locator("#admin-notice")).toContainText("Role definitions are read-only");
  await expect(page.locator("#admin-members")).toContainText("OWNER");
  console.log("e2e-nav:admin-data-ready");

  console.log("e2e-nav:before-approvals");
  const approvalsButtonCount = await page.locator('.primary-nav [data-view="approvals"]').count();
  expect(approvalsButtonCount).toBe(1);
  await page.evaluate(() => document.querySelector('.primary-nav [data-view="approvals"]').click());
  console.log("e2e-nav:approvals-clicked");
  await expect(page.locator("#approvals-section")).toBeVisible();
  console.log("e2e-nav:approvals-visible");
  await expect(page.locator("#approval-list")).toContainText("No action approval requests");
  console.log("e2e-nav:approvals-ready");
  expect(pageErrors).toEqual([]);
});
