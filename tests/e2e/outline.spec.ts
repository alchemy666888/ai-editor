import { expect, test, type Page } from "@playwright/test";

async function openFallback(page: Page, files: { name: string; text: string }[]) {
  await page.locator('input[type="file"]:not([webkitdirectory])').setInputFiles(files.map((file) => ({ name: file.name, mimeType: "text/plain", buffer: Buffer.from(file.text) })));
}

const python = "class Animal:\n    def speak(self):\n        return \"hi\"\n\ndef helper():\n    pass\n";
const markdown = "# Title\n\n## Section\n";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    delete window.showOpenFilePicker;
    delete window.showSaveFilePicker;
  });
  await page.goto("/");
  await expect(page.locator(".cm-editor")).toBeVisible();
});

test("outline follows the active file and jumps to a symbol", async ({ page }) => {
  await openFallback(page, [{ name: "sample.py", text: python }]);
  const pythonOutline = page.getByRole("tree", { name: "Outline of sample.py" });
  await expect(pythonOutline.getByRole("treeitem", { name: "Animal", exact: true })).toBeVisible();
  await expect(pythonOutline.getByRole("treeitem", { name: "speak", exact: true })).toBeVisible();
  await expect(pythonOutline.getByRole("treeitem", { name: "helper", exact: true })).toBeVisible();
  await pythonOutline.getByRole("button", { name: "speak", exact: true }).click();
  await expect(page.locator("footer")).toContainText("Ln 2, Col 1");

  await page.locator(".cm-content").click();
  await page.locator(".cm-content").press("Control+End");
  await page.locator(".cm-content").press("Enter");
  await page.locator(".cm-content").pressSequentially("def extra():");
  await expect(pythonOutline.getByRole("treeitem", { name: "extra", exact: true })).toBeVisible();

  await openFallback(page, [{ name: "notes.md", text: markdown }]);
  const markdownOutline = page.getByRole("tree", { name: "Outline of notes.md" });
  await expect(markdownOutline.getByRole("treeitem", { name: "Title", exact: true })).toBeVisible();
  await expect(markdownOutline.getByRole("treeitem", { name: "Section", exact: true })).toBeVisible();
  await expect(markdownOutline.getByRole("treeitem", { name: "helper", exact: true })).toHaveCount(0);

  await page.getByRole("tab", { name: /sample.py/ }).click();
  await expect(page.getByRole("tree", { name: "Outline of sample.py" })).toBeVisible();
  await expect(page.getByRole("treeitem", { name: "extra", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "View", exact: true }).click();
  await page.getByRole("menuitem", { name: /Document outline/ }).click();
  await expect(page.getByRole("tree", { name: /Outline of/ })).toHaveCount(0);
  await page.getByRole("button", { name: "View", exact: true }).click();
  await page.getByRole("menuitem", { name: /Document outline/ }).click();
  await expect(page.getByRole("tree", { name: "Outline of sample.py" })).toBeVisible();
});
