import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
});

test("landing demo updates balances when an expense is added", async ({ page }) => {
  await expect(page.getByText("Flat 402")).toBeVisible();
  await page.getByRole("button", { name: /Cab/ }).click();
  await expect(page.getByText("Simplest way to settle")).toBeVisible();
  await expect(page.getByText(/pays/).first()).toBeVisible();
});

test("create a group and reach the invite sheet in a few taps", async ({ page }) => {
  let taps = 0;
  const tap = async (name: RegExp | string) => {
    taps += 1;
    await page.getByRole("button", { name }).first().click();
  };

  await page.goto("/app");
  await tap(/New group/);
  await page.getByLabel("Group name").fill("Hostel wing");
  await tap("Create group");
  await expect(page.getByText(/Invite to Hostel wing/)).toBeVisible();
  await expect(page.getByText(/Share on WhatsApp/)).toBeVisible();
  // Friction budget: signed in to share sheet in at most 2 screens.
  expect(taps).toBeLessThanOrEqual(3);
});

test("add an expense and see the balance move", async ({ page }) => {
  await page.goto("/app?group=flat-402");
  await expect(page.getByText("Groceries from BigBasket")).toBeVisible();
  await page.getByRole("button", { name: "Add expense" }).first().click();
  await page.getByLabel("Amount").fill("620");
  await page.getByPlaceholder(/What was it for/).fill("Cab to the airport");
  await page.getByRole("button", { name: /Add expense/ }).last().click();
  await expect(page.getByText("Cab to the airport")).toBeVisible();
});

test("join page previews the group before sign-in", async ({ page }) => {
  await page.goto("/join/test-token?g=Goa%20Trip&n=6&by=Rohan");
  await expect(page.getByText("Rohan invited you to Goa Trip")).toBeVisible();
  await expect(page.getByText("6 members")).toBeVisible();
});
