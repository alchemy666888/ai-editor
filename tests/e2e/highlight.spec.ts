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

test("double-click still selects the word and paints it over the active line", async ({ page }) => {
  await openFallback(page, "sample.json", '{\n  "no_of_tx_check_tx": "already_paid"\n}\n');
  await expect(page.locator("footer")).toContainText("JSON");
  const point = await page.locator(".cm-content").evaluate((root) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      const text = node.textContent ?? "";
      const index = text.indexOf("no_of_tx_check_tx");
      if (index >= 0) {
        const range = document.createRange();
        range.setStart(node, index + 2);
        range.setEnd(node, index + 6);
        const rect = range.getBoundingClientRect();
        return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      }
      node = walker.nextNode();
    }
    return null;
  });
  if (!point) throw new Error("missing JSON key");
  await page.mouse.dblclick(point.x, point.y);

  await expect(page.getByText("Sel 17", { exact: true })).toBeVisible();
  const paint = await page.evaluate(() => {
    const selection = document.querySelector(".cm-selectionBackground");
    const line = document.querySelector(".cm-activeLine");
    const layer = document.querySelector(".cm-selectionLayer");
    const string = [...document.querySelectorAll(".cm-content span")].find((element) => element.textContent === '"already_paid"');
    if (!selection || !line || !layer || !string) return null;
    const wash = getComputedStyle(line, "::before");
    return {
      selected: document.getSelection()?.toString() ?? "",
      selectionBg: getComputedStyle(selection).backgroundColor,
      lineBg: getComputedStyle(line).backgroundColor,
      wash: wash.backgroundColor,
      washZ: Number(wash.zIndex),
      layerZ: Number((layer as HTMLElement).style.zIndex),
      stringColor: getComputedStyle(string).color,
    };
  });
  expect(paint?.selected).toBe("no_of_tx_check_tx");
  expect(paint?.selectionBg).toBe("rgb(142, 183, 255)");
  expect(paint?.lineBg).toBe("rgba(0, 0, 0, 0)");
  expect(paint?.wash).toBe("rgb(255, 247, 223)");
  expect(paint!.washZ).toBeLessThan(paint!.layerZ);
  expect(paint?.stringColor).toBe("rgb(170, 17, 17)");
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
