import { expect, test, type Page } from "@playwright/test";

async function openFallback(page: Page, files: { name: string; text: string }[]) {
  await page.locator('input[type="file"]:not([webkitdirectory])').setInputFiles(files.map((file) => ({ name: file.name, mimeType: "text/plain", buffer: Buffer.from(file.text) })));
}

async function editorText(page: Page) {
  return page.locator(".cm-content").innerText();
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    delete window.showOpenFilePicker;
    delete window.showSaveFilePicker;
  });
  await page.goto("/");
  await expect(page.locator(".cm-editor")).toBeVisible();
});

test("read-only mode blocks edits on every open file and lasts for the tab session", async ({ page }) => {
  await openFallback(page, [{ name: "a.txt", text: "alpha" }]);
  const toggle = page.getByRole("button", { name: "Read-only off", exact: true });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await page.locator(".cm-content").press("End");
  await page.locator(".cm-content").pressSequentially("!");
  expect(await editorText(page)).toBe("alpha!");

  await toggle.click();
  await expect(page.getByRole("button", { name: "Read-only on", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Turn off" })).toBeVisible();
  await expect(page.locator(".titlebar")).toContainText("Read-only");
  await expect(page.locator(".statusbar .message")).toHaveText("Read-only mode is on. Open files cannot be changed.");
  expect(await page.evaluate(() => sessionStorage.getItem("notepad-web-read-only"))).toBe("on");

  await page.locator(".cm-content").pressSequentially("no");
  await page.locator(".cm-content").press("Backspace");
  await page.locator(".cm-content").press("Delete");
  await page.locator(".cm-content").evaluate((node) => {
    const data = new DataTransfer();
    data.setData("text/plain", "PASTED");
    node.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }));
  });
  await page.locator(".cm-content").press("Alt+Shift+F");
  await page.locator(".cm-content").press("Control+z");
  expect(await editorText(page)).toBe("alpha!");
  await expect(page.locator(".statusbar .message")).toHaveText("Read-only mode is on. Open files cannot be changed.");
  await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();

  await page.getByRole("button", { name: "Find and replace" }).click();
  await expect(page.getByRole("button", { name: "Replace", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Replace All" })).toBeDisabled();
  await page.getByRole("button", { name: "Close search panel" }).click();
  await page.locator(".cm-content").press("Home");
  await page.locator(".cm-content").press("Shift+ArrowRight");
  await expect(page.getByText("Sel 1", { exact: true })).toBeVisible();
  expect(await editorText(page)).toBe("alpha!");

  await openFallback(page, [{ name: "b.txt", text: "beta" }]);
  await page.locator(".cm-content").pressSequentially("no");
  expect(await editorText(page)).toBe("beta");
  await page.getByRole("tab", { name: /a.txt/ }).click();
  expect(await editorText(page)).toBe("alpha!");

  await page.waitForTimeout(400);
  await page.reload();
  await expect(page.locator(".cm-editor")).toBeVisible();
  await expect(page.getByRole("button", { name: "Read-only on", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("tab", { name: /a.txt/ }).click();
  await expect.poll(() => editorText(page)).toBe("alpha!");
  await page.locator(".cm-content").pressSequentially("no");
  expect(await editorText(page)).toBe("alpha!");
  await page.getByRole("tab", { name: /b.txt/ }).click();
  expect(await editorText(page)).toBe("beta");

  await page.getByRole("button", { name: "Turn off" }).click();
  await expect(page.getByRole("button", { name: "Read-only off", exact: true })).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".statusbar .message")).toHaveText("Read-only mode off. Editing is enabled.");
  await page.locator(".cm-content").press("End");
  await page.locator(".cm-content").pressSequentially("!");
  expect(await editorText(page)).toBe("beta!");
  expect(await page.evaluate(() => sessionStorage.getItem("notepad-web-read-only"))).toBe("off");
});
