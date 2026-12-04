import { expect, test, type Page } from "@playwright/test";

async function openFallback(page: Page, files: { name: string; text: string }[]) {
  await page.locator('input[type="file"]:not([webkitdirectory])').setInputFiles(files.map((file) => ({ name: file.name, mimeType: "text/plain", buffer: Buffer.from(file.text) })));
}

async function editorText(page: Page) {
  return page.locator(".cm-content").innerText();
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

async function altDrag(page: Page, from: { line: number; ch: number }, to: { line: number; ch: number }) {
  await page.locator(".cm-content").evaluate((content, range) => {
    const lines = Array.from(content.querySelectorAll(".cm-line"));
    const point = (lineIndex: number, ch: number) => {
      const line = lines[lineIndex];
      const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      let seen = 0;
      let node: Text | null = null;
      let offset = 0;
      while (walker.nextNode()) {
        const text = walker.currentNode as Text;
        if (ch <= seen + text.length) {
          node = text;
          offset = ch - seen;
          break;
        }
        seen += text.length;
      }
      if (!node) throw new Error(`No character ${ch} on line ${lineIndex}`);
      const caret = document.createRange();
      caret.setStart(node, Math.min(offset, node.length));
      caret.setEnd(node, Math.min(offset + 1, node.length));
      const rect = caret.getBoundingClientRect();
      return { x: rect.left + 1, y: rect.top + rect.height / 2 };
    };
    const start = point(range.from.line, range.from.ch);
    const end = point(range.to.line, range.to.ch);
    const event = (type: string, x: number, y: number, buttons: number) => new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: y,
      button: 0,
      buttons,
      altKey: true,
    });
    content.dispatchEvent(event("mousedown", start.x, start.y, 1));
    document.dispatchEvent(event("mousemove", end.x, end.y, 1));
    document.dispatchEvent(event("mouseup", end.x, end.y, 0));
  }, { from, to });
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    delete window.showOpenFilePicker;
    delete window.showSaveFilePicker;
  });
  await page.goto("/");
  await expect(page.locator(".cm-editor")).toBeVisible();
});

test("Alt-drag column typing and delete edit every line in the block", async ({ page }) => {
  await openFallback(page, [{ name: "block.txt", text: "aaaa\nbbbb\ncccc" }]);
  await page.locator(".cm-content").click();
  await altDrag(page, { line: 0, ch: 1 }, { line: 2, ch: 2 });
  await expect(page.locator("footer")).toContainText("Sel 3");
  await page.locator(".cm-content").pressSequentially("Z");
  expect(await editorText(page)).toBe("aZaa\nbZbb\ncZcc");
  await altDrag(page, { line: 0, ch: 1 }, { line: 2, ch: 2 });
  await page.keyboard.press("Delete");
  expect(await editorText(page)).toBe("aaa\nbbb\nccc");
  await altDrag(page, { line: 0, ch: 0 }, { line: 2, ch: 1 });
  await page.keyboard.press("Backspace");
  expect(await editorText(page)).toBe("aa\nbb\ncc");
});

test("Shift+Alt+arrow column editing keeps syntax highlighting", async ({ page }) => {
  await openFallback(page, [{ name: "sample.js", text: "const a = 1\nconst b = 2" }]);
  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+Home");
  const keyword = await tokenColor(page, "const");
  const number = await tokenColor(page, "1");
  expect(keyword).not.toBe("");
  expect(number).not.toBe("");
  expect(keyword).not.toBe(number);
  await page.keyboard.down("Shift");
  await page.keyboard.down("Alt");
  for (let step = 0; step < 5; step++) await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.up("Alt");
  await page.keyboard.up("Shift");
  await expect(page.locator("footer")).toContainText("Sel 10");
  await page.locator(".cm-content").pressSequentially("let");
  expect(await editorText(page)).toBe("let a = 1\nlet b = 2");
  expect(await tokenColor(page, "let")).toBe(keyword);
  expect(await tokenColor(page, "1")).toBe(number);
});
