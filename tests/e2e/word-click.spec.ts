import { expect, test, type Page } from "@playwright/test";

async function openFallback(page: Page, name: string, text: string) {
  await page.locator('input[type="file"]:not([webkitdirectory])').setInputFiles([{ name, mimeType: "text/plain", buffer: Buffer.from(text) }]);
}

async function pointAt(page: Page, needle: string, offset: number) {
  return page.locator(".cm-content").evaluate((content, args) => {
    const nodes: { node: Text; start: number }[] = [];
    const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
    let seen = "";
    let current = walker.nextNode();
    while (current) {
      const node = current as Text;
      nodes.push({ node, start: seen.length });
      seen += node.textContent ?? "";
      current = walker.nextNode();
    }
    const index = seen.indexOf(args.needle);
    if (index < 0) throw new Error(`missing ${args.needle}`);
    const at = index + args.offset;
    const hit = nodes.find((item) => at >= item.start && at < item.start + (item.node.textContent?.length ?? 0));
    if (!hit) throw new Error(`no text node at ${at}`);
    const range = document.createRange();
    const local = at - hit.start;
    range.setStart(hit.node, local);
    range.setEnd(hit.node, Math.min(local + 1, hit.node.textContent?.length ?? local));
    const rect = range.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }, { needle, offset });
}

async function selectedText(page: Page) {
  return page.evaluate(() => window.getSelection()?.toString() ?? "");
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    delete window.showOpenFilePicker;
    delete window.showSaveFilePicker;
  });
  await page.goto("/");
  await expect(page.locator(".cm-editor")).toBeVisible();
});

test("double-click selects the identifier and triple-click still selects the line", async ({ page }) => {
  const line = "const user_name = $value;";
  await openFallback(page, "sample.txt", `${line}\nfoo.bar === baz\n`);
  await expect(page.locator("footer")).toContainText("Normal text");

  const name = await pointAt(page, "user_name", 2);
  await page.mouse.dblclick(name.x, name.y);
  expect(await selectedText(page)).toBe("user_name");

  const dollar = await pointAt(page, "$value", 1);
  await page.mouse.dblclick(dollar.x, dollar.y);
  expect(await selectedText(page)).toBe("$value");

  const dotted = await pointAt(page, "foo.bar", 0);
  await page.mouse.dblclick(dotted.x, dotted.y);
  expect(await selectedText(page)).toBe("foo");

  await page.mouse.click(name.x, name.y, { clickCount: 3 });
  expect(await selectedText(page)).toBe(`${line}\n`);
});

test("a double-click that reports no click count selects the word, not the line", async ({ page }) => {
  const line = "const user_name = $value;";
  await openFallback(page, "sample.txt", `${line}\nnext\n`);
  const selected = await page.locator(".cm-content").evaluate((content, source) => {
    const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
    const node = walker.nextNode() as Text | null;
    if (!node?.textContent) throw new Error("missing text");
    const index = node.textContent.indexOf("$value") + 1;
    const range = document.createRange();
    range.setStart(node, index);
    range.setEnd(node, index + 1);
    const rect = range.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const fire = (detail: number) => {
      content.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons: 1, detail }));
      document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons: 0, detail }));
    };
    fire(0);
    const once = window.getSelection()?.toString() ?? "";
    fire(0);
    return { once, twice: window.getSelection()?.toString() ?? "", line: source };
  }, line);
  expect(selected.once).not.toBe(line);
  expect(selected.once).not.toBe(`${line}\n`);
  expect(selected.twice).toBe("$value");
});
