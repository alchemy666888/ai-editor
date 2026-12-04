import { expect, test, type Page } from "@playwright/test";

async function installFolders(page: Page) {
  await page.evaluate(() => {
    function makeFile(name: string, text: string) {
      const data = new TextEncoder().encode(text);
      return {
        kind: "file" as const,
        name,
        getFile: async () => new File([data], name, { type: "text/plain" }),
        createWritable: async () => ({ write: async () => undefined, close: async () => undefined }),
      };
    }
    function makeDir(name: string, entries: unknown[]) {
      return {
        kind: "directory" as const,
        name,
        values: async function* values() {
          for (const entry of entries) yield entry;
        },
        queryPermission: async () => "granted" as PermissionState,
        requestPermission: async () => "granted" as PermissionState,
      };
    }
    const alpha = makeDir("Alpha", [
      makeFile("readme.txt", "alpha readme"),
      makeDir("src", [makeFile("app.ts", "alpha app"), makeFile("util.ts", "alpha util")]),
      makeDir("node_modules", [makeFile("index.js", "skip me")]),
    ]);
    const beta = makeDir("Beta", [
      makeDir("notes", [makeFile("beta.txt", "beta note")]),
      makeDir("src", [makeFile("app.ts", "beta app")]),
    ]);
    let calls = 0;
    window.showDirectoryPicker = async () => {
      calls += 1;
      return (calls === 1 ? alpha : beta) as unknown as Awaited<ReturnType<NonNullable<typeof window.showDirectoryPicker>>>;
    };
  });
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    delete window.showOpenFilePicker;
    delete window.showSaveFilePicker;
  });
  await page.goto("/");
  await expect(page.locator(".cm-editor")).toBeVisible();
});

test("multiple local folders open by plain name, path, and regular expression", async ({ page }) => {
  await installFolders(page);
  await page.getByRole("button", { name: "Open folder", exact: true }).click();
  await expect(page.getByText(/Indexed 3 files in Alpha/)).toBeVisible();
  await page.getByRole("button", { name: "Open folder", exact: true }).click();
  await expect(page.getByText(/Indexed 2 files in Beta/)).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Workspaces" }).getByText("Alpha", { exact: true })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Workspaces" }).getByText("Beta", { exact: true })).toBeVisible();

  await page.keyboard.press("Control+p");
  const query = page.getByRole("dialog", { name: "Go to file" }).getByLabel("File name or path");
  await query.fill("beta.txt");
  await page.keyboard.press("Enter");
  await expect.poll(() => page.locator(".cm-content").innerText()).toBe("beta note");

  const matches = page.getByRole("listbox", { name: "Matching files" }).getByRole("option");
  await page.keyboard.press("Control+p");
  await page.getByLabel("File name or path").fill("src/app.ts");
  await expect(matches).toHaveCount(2);
  await matches.filter({ hasText: "Beta/src/app.ts" }).click();
  await expect.poll(() => page.locator(".cm-content").innerText()).toBe("beta app");

  await page.keyboard.press("Control+p");
  await page.getByLabel("Regular expression").check();
  await page.getByLabel("File name or path").fill("^notes/beta\\.txt$");
  await expect(matches).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect.poll(() => page.locator(".cm-content").innerText()).toBe("beta note");

  await page.locator(".cm-content").press("End");
  await page.locator(".cm-content").pressSequentially(" edited");
  await page.keyboard.press("Control+p");
  await page.getByLabel("File name or path").fill("beta.txt");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Switched to Beta/notes/beta.txt.")).toBeVisible();
  await expect.poll(() => page.locator(".cm-content").innerText()).toBe("beta note edited");

  await page.keyboard.press("Control+p");
  await page.getByLabel("Regular expression").check();
  await page.getByLabel("File name or path").fill("(");
  await expect(page.getByRole("dialog", { name: "Go to file" }).getByRole("alert")).toContainText("Invalid regular expression");
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Remove Alpha" }).click();
  await page.keyboard.press("Control+p");
  await page.getByLabel("File name or path").fill("app.ts");
  await expect(matches).toHaveCount(1);
  await expect(matches).toContainText("Beta/src/app.ts");
});

test("quick open fits a narrow viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installFolders(page);
  await page.getByRole("button", { name: "Add folder" }).click();
  await expect(page.getByText(/Indexed 3 files in Alpha/)).toBeVisible();
  await expect(page.locator(".cm-editor")).toBeVisible();
  await page.getByRole("button", { name: "Search files" }).click();
  const dialog = page.getByRole("dialog", { name: "Go to file" });
  await expect(dialog).toBeVisible();
  const fitted = await dialog.boundingBox();
  expect(fitted && fitted.x).toBeGreaterThanOrEqual(0);
  expect(fitted && fitted.x + fitted.width).toBeLessThanOrEqual(390);
  await expect(dialog.getByLabel("Workspace filter")).toHaveValue(/.+/);
  await dialog.getByLabel("File name or path").fill("util.ts");
  await page.keyboard.press("Enter");
  await expect.poll(() => page.locator(".cm-content").innerText()).toBe("alpha util");
  const editor = await page.locator(".cm-editor").boundingBox();
  expect(editor && editor.height).toBeGreaterThan(80);
});

test("Go to File returns focus when the file is already active", async ({ page }) => {
  await installFolders(page);
  await page.getByRole("button", { name: "Open folder", exact: true }).click();
  await expect(page.getByText(/Indexed 3 files in Alpha/)).toBeVisible();
  await page.keyboard.press("Control+p");
  await page.getByLabel("File name or path").fill("readme.txt");
  await page.keyboard.press("Enter");
  await expect.poll(() => page.locator(".cm-content").innerText()).toBe("alpha readme");
  await page.keyboard.press("Control+p");
  await page.getByLabel("File name or path").fill("readme.txt");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Switched to Alpha/readme.txt.")).toBeVisible();
  await page.keyboard.press("End");
  await page.keyboard.type(" focused");
  await expect.poll(() => page.locator(".cm-content").innerText()).toBe("alpha readme focused");
});

test("find in files shows matching lines for a workspace, a folder, or every workspace", async ({ page }) => {
  await installFolders(page);
  await page.getByRole("button", { name: "Open folder", exact: true }).click();
  await expect(page.getByText(/Indexed 3 files in Alpha/)).toBeVisible();
  await page.getByRole("button", { name: "Open folder", exact: true }).click();
  await expect(page.getByText(/Indexed 2 files in Beta/)).toBeVisible();

  const sidebar = page.getByRole("complementary", { name: "Workspaces" });
  await sidebar.locator(".workspace-card").filter({ hasText: "Alpha" }).getByRole("button", { name: "Find in files" }).click();
  const dialog = page.getByRole("dialog", { name: "Find in files" });
  await expect(dialog.getByLabel("Workspace filter").locator("option:checked")).toHaveText("Alpha");
  const matches = dialog.getByRole("listbox", { name: "Matching lines" }).getByRole("option");
  await dialog.getByLabel("Text to find").fill("app");
  await expect(matches).toHaveCount(1);
  await expect(matches).toContainText("Alpha/src/app.ts:1");
  await expect(dialog).not.toContainText("skip me");

  await dialog.getByLabel("Workspace filter").selectOption({ label: "All workspaces" });
  await dialog.getByLabel("Folder").fill("src");
  await expect(matches).toHaveCount(2);
  await expect(matches.nth(0)).toContainText("Alpha/src/app.ts:1");
  await expect(matches.nth(1)).toContainText("Beta/src/app.ts:1");

  await dialog.getByLabel("Folder").fill("");
  await dialog.getByLabel("Text to find").fill("alpha");
  await expect(matches).toHaveCount(3);
  await expect(matches.nth(0)).toContainText("Alpha/readme.txt:1");
  await expect(matches.nth(0)).toContainText("alpha readme");

  await dialog.getByLabel("Regular expression").check();
  await dialog.getByLabel("Text to find").fill("^beta");
  await expect(matches).toHaveCount(2);
  await matches.filter({ hasText: "Beta/notes/beta.txt" }).click();
  await expect.poll(() => page.locator(".cm-content").innerText()).toBe("beta note");
  await expect(page.getByText("Sel 4", { exact: true })).toBeVisible();
  await expect(page.getByText("Line 1 in Beta/notes/beta.txt.")).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.keyboard.press("Control+Shift+F");
  await expect(dialog).toBeVisible();
  const box = await dialog.boundingBox();
  expect(box && box.x).toBeGreaterThanOrEqual(0);
  expect(box && box.x + box.width).toBeLessThanOrEqual(390);
  await dialog.getByLabel("Regular expression").check();
  await dialog.getByLabel("Text to find").fill("(");
  await expect(dialog.getByRole("alert")).toContainText("Invalid regular expression");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("Save As detaches the tab from the original workspace path", async ({ page }) => {
  await installFolders(page);
  await page.evaluate(() => {
    window.showSaveFilePicker = async () => ({
      name: "copy.txt",
      getFile: async () => new File(["unused"], "copy.txt"),
      createWritable: async () => ({ write: async () => undefined, close: async () => undefined }),
    });
  });
  await page.getByRole("button", { name: "Open folder", exact: true }).click();
  await expect(page.getByText(/Indexed 3 files in Alpha/)).toBeVisible();
  await page.keyboard.press("Control+p");
  await page.getByLabel("File name or path").fill("readme.txt");
  await page.keyboard.press("Enter");
  await page.locator(".cm-content").press("End");
  await page.locator(".cm-content").pressSequentially(" changed");
  await page.keyboard.press("Control+Shift+S");
  await expect(page.getByText("Saved directly to copy.txt.", { exact: true })).toBeVisible();
  await page.keyboard.press("Control+p");
  await page.getByLabel("File name or path").fill("readme.txt");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Opened Alpha/readme.txt.", { exact: true })).toBeVisible();
  await expect.poll(() => page.locator(".cm-content").innerText()).toBe("alpha readme");
  await page.getByRole("tab", { name: /copy.txt/ }).click();
  await expect.poll(() => page.locator(".cm-content").innerText()).toBe("alpha readme changed");
});

test("Go to file opens wider and keeps a dragged width", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.keyboard.press("Control+p");
  const dialog = page.getByRole("dialog", { name: "Go to file" });
  await expect(dialog).toBeVisible();
  const before = await dialog.boundingBox();
  expect(before && before.width).toBeGreaterThan(880);
  expect(before && before.width).toBeLessThanOrEqual(960.5);
  expect(before && before.x).toBeGreaterThanOrEqual(16);
  expect(before && before.x + before.width).toBeLessThanOrEqual(1424);

  const handle = dialog.getByRole("separator", { name: "Resize width" });
  const grip = await handle.boundingBox();
  expect(grip).toBeTruthy();
  const startX = grip!.x + grip!.width / 2;
  const startY = grip!.y + grip!.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + 160, startY, { steps: 8 });
  await page.mouse.up();

  const widened = await dialog.boundingBox();
  expect(widened && widened.width).toBeGreaterThan((before?.width ?? 0) + 120);
  expect(widened && widened.width).toBeLessThan((before?.width ?? 0) + 200);

  await dialog.getByLabel("File name or path").fill("readme");
  await expect(dialog.getByText("Open a local folder to search its files.")).toBeVisible();
  const whileSearching = await dialog.boundingBox();
  expect(whileSearching && Math.abs(whileSearching.width - (widened?.width ?? 0))).toBeLessThan(2);

  const gripAtMax = await handle.boundingBox();
  expect(gripAtMax).toBeTruthy();
  await page.mouse.move(gripAtMax!.x + gripAtMax!.width / 2, gripAtMax!.y + 40);
  await page.mouse.down();
  await page.mouse.move(2400, gripAtMax!.y + 40, { steps: 6 });
  await page.mouse.up();
  const clamped = await dialog.boundingBox();
  expect(clamped && clamped.x).toBeGreaterThanOrEqual(16);
  expect(clamped && clamped.x + clamped.width).toBeLessThanOrEqual(1424);
  expect(clamped && clamped.width).toBeGreaterThan(1200);
  expect(clamped && clamped.width).toBeLessThanOrEqual(1400.5);

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});
