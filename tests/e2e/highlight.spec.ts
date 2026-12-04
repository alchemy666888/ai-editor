import { expect, test, type Page } from "@playwright/test";

async function openFallback(page: Page, name: string, text: string) {
  await page.locator('input[type="file"]:not([webkitdirectory])').setInputFiles([{ name, mimeType: "text/plain", buffer: Buffer.from(text) }]);
}

async function tokenColor(page: Page, token: string) {
  return page.locator(".cm-content").evaluate((root, expected) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      if (node.textContent === expected) {
        const parent = node.parentElement;
        return parent ? getComputedStyle(parent).color : "";
      }
      node = walker.nextNode();
    }
    return "";
  }, token);
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    delete window.showOpenFilePicker;
    delete window.showSaveFilePicker;
  });
  await page.goto("/");
  await expect(page.locator(".cm-editor")).toBeVisible();
});

test("file extension selects Python, Markdown, and JSP highlighting", async ({ page }) => {
  await openFallback(page, "plain.txt", "def if #\n");
  await expect(page.locator("footer")).toContainText("Normal text");
  const plain = await tokenColor(page, "def");

  await openFallback(page, "app.py", "def greet():\n    return 1\n");
  await expect(page.locator("footer")).toContainText("Python");
  const python = await tokenColor(page, "def");
  expect(python).not.toBe("");
  expect(python).not.toBe(plain);

  await openFallback(page, "notes.md", "# Title\n");
  await expect(page.locator("footer")).toContainText("Markdown");
  expect(await tokenColor(page, "#")).not.toBe(plain);

  await openFallback(page, "page.jsp", "<p>Hi</p>\n<% if (true) { %>\n<br>\n<% } %>\n");
  await expect(page.locator("footer")).toContainText("JSP");
  const jspIf = await tokenColor(page, "if");
  expect(jspIf).not.toBe("");
  expect(jspIf).not.toBe(plain);
  expect(await tokenColor(page, "p")).not.toBe(plain);
});
