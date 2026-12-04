import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    delete window.showOpenFilePicker;
    delete window.showSaveFilePicker;
  });
  await page.goto("/");
  await expect(page.locator(".cm-editor")).toBeVisible();
});

test("keyboard shortcuts can point Ctrl+B at Build and keep that choice", async ({ page }) => {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("menuitem", { name: /Keyboard Shortcuts/ }).click();
  const dialog = page.getByRole("dialog", { name: "Keyboard Shortcuts" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("For example, set Ctrl+B to Build.")).toBeVisible();

  const ctrlB = dialog.locator('[data-shortcut-id="suppress-b"]');
  await ctrlB.locator("select").selectOption("build");
  await expect(dialog.getByRole("status")).toHaveText("Ctrl+B runs Build.");

  await dialog.getByRole("button", { name: "Add shortcut" }).click();
  await expect(dialog.getByRole("status")).toHaveText("Press a shortcut for Build.");
  await page.keyboard.press("F8");
  await expect(dialog.getByRole("status")).toHaveText("F8 runs Build.");
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();

  await page.getByRole("button", { name: "File", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: /Save As/ })).toContainText("Ctrl+Shift+S");
  await page.keyboard.press("Escape");

  await page.locator(".cm-content").press("Control+b");
  await expect(page.locator(".statusbar .message")).toHaveText("Build command ran.");
  await page.locator(".cm-content").press("F5");
  await expect(page.locator(".statusbar .message")).toHaveText(/Reload is turned off in this tab/);
  await page.locator(".cm-content").press("F8");
  await expect(page.locator(".statusbar .message")).toHaveText("Build command ran.");
  await page.locator(".cm-content").press("Control+f");
  await expect(page.getByLabel("Find", { exact: true })).toBeFocused();
  await page.keyboard.press("Escape");

  await page.reload();
  await expect(page.locator(".cm-editor")).toBeVisible();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("menuitem", { name: /Keyboard Shortcuts/ }).click();
  const reopened = page.getByRole("dialog", { name: "Keyboard Shortcuts" });
  await expect(reopened.locator('[data-shortcut-id="suppress-b"] select')).toHaveValue("build");
  await expect(reopened.locator(".shortcut-key", { hasText: "F8" })).toBeVisible();
  await reopened.getByRole("button", { name: "Close", exact: true }).click();
  await page.locator(".cm-content").press("F5");
  await expect(page.locator(".statusbar .message")).toHaveText(/Reload is turned off in this tab/);
  await page.locator(".cm-content").press("Control+b");
  await expect(page.locator(".statusbar .message")).toHaveText("Build command ran.");
  await page.locator(".cm-content").press("F5");
  await expect(page.locator(".statusbar .message")).toHaveText(/Reload is turned off in this tab/);
  await page.locator(".cm-content").press("F8");
  await expect(page.locator(".statusbar .message")).toHaveText("Build command ran.");
});
