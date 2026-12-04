import { expect, test, type Page } from "@playwright/test";

async function editorText(page: Page) {
  return page.locator(".cm-content").innerText();
}

test("terminal panel runs a local shell and keeps a second session", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".cm-editor")).toBeVisible();
  await page.getByRole("button", { name: "Toggle terminal" }).click();
  await expect(page.getByRole("region", { name: "Terminal" })).toBeVisible();
  const screen = page.locator("[data-active='true'] .terminal-screen");
  await expect(screen).toBeVisible();
  await expect.poll(async () => page.locator(".xterm-rows").innerText(), { timeout: 10_000 }).not.toBe("");

  await screen.click();
  await page.keyboard.type("printf 'ran-%s\\n' pty-ok");
  await page.keyboard.press("Enter");
  await expect(page.locator(".xterm-rows")).toContainText("ran-pty-ok");
  await page.keyboard.type("printf 'bad-%s\\n' pty-err >&2");
  await page.keyboard.press("Enter");
  await expect(page.locator(".xterm-rows")).toContainText("bad-pty-err");

  await page.getByRole("button", { name: "New terminal" }).click();
  await expect(page.getByRole("tab", { name: "Terminal 2" })).toHaveAttribute("aria-selected", "true");
  const second = page.locator("[data-active='true'] .terminal-screen");
  await expect.poll(async () => second.locator(".xterm-rows").innerText(), { timeout: 10_000 }).not.toBe("");
  await second.click();
  await page.keyboard.type("printf 'ran-%s\\n' pty-two");
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-active='true'] .xterm-rows")).toContainText("ran-pty-two");
  await page.getByRole("tab", { name: "Terminal 1" }).click();
  await expect(page.locator("[data-active='true'] .xterm-rows")).toContainText("ran-pty-ok");

  await page.getByRole("button", { name: "Close Terminal 2" }).click();
  await expect(page.getByRole("tab", { name: "Terminal 2" })).toHaveCount(0);
  await page.locator("[data-active='true'] .terminal-screen").click();
  await page.keyboard.press("Control+w");
  await expect(page.locator(".cm-editor")).toBeVisible();
  await expect(page.getByRole("region", { name: "Terminal" })).toBeVisible();

  await page.getByRole("button", { name: "Hide terminal" }).click();
  await expect(page.getByRole("region", { name: "Terminal" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Toggle terminal" })).toHaveAttribute("title", "Terminal (Ctrl+J)");
  await page.getByRole("button", { name: "View" }).click();
  await expect(page.getByRole("menuitem", { name: /Terminal/ })).toContainText("Ctrl+J");
  await page.getByRole("menuitem", { name: /Terminal/ }).click();
  await expect(page.getByRole("region", { name: "Terminal" })).toBeVisible();
  await expect(page.locator(".xterm-rows")).toContainText("ran-pty-ok");

  await page.keyboard.press("Control+Backquote");
  await expect(page.getByRole("region", { name: "Terminal" })).toBeVisible();
  await page.keyboard.press("Control+j");
  await expect(page.getByRole("region", { name: "Terminal" })).toBeHidden();
  const before = await editorText(page);
  await page.locator(".cm-content").click();
  await page.keyboard.type("still-editing");
  const after = await editorText(page);
  expect(after).toContain("still-editing");
  expect(after.length).toBeGreaterThan(before.length);
});
