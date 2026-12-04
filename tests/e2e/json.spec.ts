import { expect, test, type Page } from "@playwright/test";

async function openFallback(page: Page, files: { name: string; text: string }[]) {
  await page.locator('input[type="file"]:not([webkitdirectory])').setInputFiles(files.map((file) => ({ name: file.name, mimeType: "text/plain", buffer: Buffer.from(file.text) })));
}

async function editorLines(page: Page) {
  return page.locator(".cm-line").allTextContents();
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    delete window.showOpenFilePicker;
    delete window.showSaveFilePicker;
  });
  await page.goto("/");
  await expect(page.locator(".cm-editor")).toBeVisible();
});

test("invalid JSON reports the parser position and leaves the buffer unchanged", async ({ page }) => {
  const source = "{\n  \"ok\": true,\n}";
  await openFallback(page, [{ name: "broken.json", text: source }]);
  await page.getByRole("button", { name: "JSON", exact: true }).click();
  await page.getByRole("menuitem", { name: /Validate JSON/ }).click();
  await expect(page.locator(".statusbar .message")).toHaveText(
    "Invalid JSON at line 3, column 1: Expected double-quoted property name in JSON",
  );
  await expect(page.getByText("Ln 3, Col 1", { exact: true })).toBeVisible();
  expect(await editorLines(page)).toEqual(["{", "  \"ok\": true,", "}"]);
  await expect(page.locator(".tab.selected .dirty-dot")).toHaveText("");

  await page.getByRole("button", { name: "JSON", exact: true }).click();
  await page.getByRole("menuitem", { name: /Format JSON/ }).click();
  await expect(page.locator(".statusbar .message")).toHaveText(
    "Invalid JSON at line 3, column 1: Expected double-quoted property name in JSON",
  );
  expect(await editorLines(page)).toEqual(["{", "  \"ok\": true,", "}"]);
});

test("format pretty-prints a JSON file and a selection in any buffer", async ({ page }) => {
  await openFallback(page, [{ name: "data.json", text: "{\"b\":1,\"a\":2}\n" }]);
  await page.locator(".cm-content").press("Alt+Shift+J");
  await expect(page.locator(".statusbar .message")).toHaveText("Valid JSON.");
  await page.locator(".cm-content").press("Alt+Shift+F");
  await expect(page.locator(".statusbar .message")).toHaveText("Formatted JSON.");
  expect(await editorLines(page)).toEqual(["{", "  \"b\": 1,", "  \"a\": 2", "}", ""]);
  await expect(page.locator(".tab.selected .dirty-dot")).toHaveText("●");
  await page.locator(".cm-content").press("Control+z");
  expect(await editorLines(page)).toEqual(["{\"b\":1,\"a\":2}", ""]);

  await openFallback(page, [{ name: "notes.txt", text: "note {\"b\":1,\"a\":2} end" }]);
  await expect(page.locator(".statusbar")).toContainText("Normal text");
  await page.locator(".cm-content").click();
  await page.keyboard.press("Home");
  for (let step = 0; step < 5; step += 1) await page.keyboard.press("ArrowRight");
  for (let step = 0; step < 13; step += 1) await page.keyboard.press("Shift+ArrowRight");
  await expect(page.getByText("Sel 13", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "JSON", exact: true }).click();
  await page.getByRole("menuitem", { name: /Format JSON/ }).click();
  await expect(page.locator(".statusbar .message")).toHaveText("Formatted the JSON selection.");
  expect(await editorLines(page)).toEqual(["note {", "  \"b\": 1,", "  \"a\": 2", "} end"]);

  await openFallback(page, [{ name: "list.txt", text: "[1,2,]" }]);
  await expect(page.locator(".statusbar")).toContainText("Normal text");
  await page.locator(".cm-content").press("Alt+Shift+F");
  await expect(page.locator(".statusbar .message")).toHaveText("Invalid JSON: Unexpected token ']', \"[1,2,]\" is not valid JSON");
  expect(await editorLines(page)).toEqual(["[1,2,]"]);
  await expect(page.locator(".tab.selected .dirty-dot")).toHaveText("");
});
