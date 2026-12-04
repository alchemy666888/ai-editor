import { expect, test, type Page } from "@playwright/test";

async function openFallback(page: Page, files: { name: string; text: string }[]) {
  await page.locator('input[type="file"]:not([webkitdirectory])').setInputFiles(files.map((file) => ({ name: file.name, mimeType: "text/plain", buffer: Buffer.from(file.text) })));
}

async function editorText(page: Page) {
  return page.locator(".cm-content").innerText();
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    // Exercise the explicit file-input/download path unless a test installs a picker mock.
    delete window.showOpenFilePicker;
    delete window.showSaveFilePicker;
  });
  await page.goto("/");
  await expect(page.locator(".cm-editor")).toBeVisible();
});

test("search parity: failed search preserves the prior selection and wrap returns to zero", async ({ page }) => {
  await openFallback(page, [{ name: "search.txt", text: "alpha ALPHA alpha" }]);
  await page.getByRole("button", { name: "Find and replace" }).click();
  await page.getByLabel("Find", { exact: true }).fill("alpha");
  await page.getByText("Match case").click();
  await page.getByText("Wrap around").click();
  const next = page.getByRole("button", { name: "Find Next" });
  await next.click();
  await expect(page.getByText("Selected [0, 5).", { exact: true })).toBeVisible();
  await next.click();
  await expect(page.getByText("Selected [12, 17).", { exact: true })).toBeVisible();
  await next.click();
  await expect(page.getByText(/No further match.*prior selection is unchanged/)).toBeVisible();
  await expect(page.getByText("Sel 5", { exact: true })).toBeVisible();
  await page.getByText("Wrap around").click();
  await next.click();
  await expect(page.getByText("Selected [0, 5).", { exact: true })).toBeVisible();
});

test("same-name tabs keep independent text, undo history, and dirty state", async ({ page }) => {
  await openFallback(page, [{ name: "same.txt", text: "first" }, { name: "same.txt", text: "second" }]);
  const tabs = page.getByRole("tab", { name: /same.txt/ });
  await expect(tabs).toHaveCount(2);
  await tabs.nth(0).click();
  await page.locator(".cm-content").press("End");
  await page.locator(".cm-content").pressSequentially(" one");
  await tabs.nth(1).click();
  await page.locator(".cm-content").press("End");
  await page.locator(".cm-content").pressSequentially(" two");
  await page.getByRole("button", { name: "Undo" }).click();
  expect(await editorText(page)).toBe("second");
  await tabs.nth(0).click();
  expect(await editorText(page)).toBe("first one");
  await expect(tabs.nth(0).locator(".dirty-dot")).toHaveText("●");
  await expect(tabs.nth(1).locator(".dirty-dot")).toHaveText("");
});

test("Replace All is one undo step and invalid/zero-length regex stays responsive", async ({ page }) => {
  await openFallback(page, [{ name: "replace.txt", text: "cat scatter cat" }]);
  await page.getByRole("button", { name: "Find and replace" }).click();
  await page.getByLabel("Find", { exact: true }).fill("cat");
  await page.getByLabel("Replace", { exact: true }).fill("dog");
  await page.getByText("Whole word").click();
  await page.getByRole("button", { name: "Replace All" }).click();
  expect(await editorText(page)).toBe("dog scatter dog");
  await page.getByRole("button", { name: "Undo" }).click();
  expect(await editorText(page)).toBe("cat scatter cat");
  await page.getByText("Regular expression").click();
  await page.getByLabel("Find", { exact: true }).fill("(");
  await page.getByRole("button", { name: "Find Next" }).click();
  await expect(page.getByText(/Invalid search expression/)).toBeVisible();
  await page.getByLabel("Find", { exact: true }).fill("(?=c)");
  await page.getByLabel("Replace", { exact: true }).fill("_");
  await page.getByRole("button", { name: "Replace All" }).click();
  await expect(page.getByText(/Replaced 2 matches/)).toBeVisible();
  expect(await editorText(page)).toBe("_cat scatter _cat");
});

test("recovery survives reload and a canceled Save As remains dirty", async ({ page }) => {
  await openFallback(page, [{ name: "draft.txt", text: "draft" }]);
  await page.locator(".cm-content").press("End");
  await page.locator(".cm-content").pressSequentially(" recovered");
  await page.waitForTimeout(250);
  await page.reload();
  await expect(page.locator(".cm-editor")).toBeVisible();
  await expect.poll(() => editorText(page)).toBe("draft recovered");
  await expect(page.locator(".tab.selected .dirty-dot")).toHaveText("●");
  await page.evaluate(() => {
    window.showSaveFilePicker = async () => { throw new DOMException("Canceled", "AbortError"); };
  });
  await page.getByRole("button", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: /Save As/ }).click();
  await expect(page.getByText(/Save As canceled.*recoverable/)).toBeVisible();
  await expect(page.locator(".tab.selected .dirty-dot")).toHaveText("●");
});

test("editor shortcuts replace the browser ones and auto-save writes a saved file", async ({ page }) => {
  await page.evaluate(() => {
    const state = { written: "", name: "notes.txt" };
    (window as unknown as { __shortcutTest: typeof state }).__shortcutTest = state;
    const handle = {
      name: state.name,
      getFile: async () => new File([new TextEncoder().encode("one two")], state.name, { type: "text/plain" }),
      createWritable: async () => ({
        write: async (data: Uint8Array) => { state.written = new TextDecoder().decode(data); },
        close: async () => undefined,
        abort: async () => undefined,
      }),
    };
    window.showOpenFilePicker = async () => [handle];
  });
  await page.getByRole("button", { name: "Open files" }).click();
  await page.locator(".cm-content").press("Control+f");
  const find = page.getByLabel("Find", { exact: true });
  await expect(find).toBeFocused();
  await find.fill("one");
  await page.locator(".cm-content").press("F3");
  await expect(page.getByText("Selected [0, 3).", { exact: true })).toBeVisible();
  await page.locator(".cm-content").press("Control+p");
  await expect(page.getByRole("dialog", { name: "Go to file" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.locator(".cm-content").press("Control+g");
  await expect(page.getByLabel("Go to line")).toBeFocused();
  await page.keyboard.press("Escape");
  await page.locator(".cm-content").press("End");
  await page.locator(".cm-content").pressSequentially("!");
  await expect(page.getByText("Auto-saved notes.txt.", { exact: true })).toBeVisible({ timeout: 4000 });
  expect(await page.evaluate(() => (window as unknown as { __shortcutTest: { written: string } }).__shortcutTest.written)).toBe("one two!");
  await expect(page.locator(".tab.selected .dirty-dot")).toHaveText("");

  await page.locator(".cm-content").press("End");
  await page.locator(".cm-content").pressSequentially("?");
  await page.locator(".cm-content").press("Control+s");
  await expect(page.getByText("Saved directly to notes.txt.", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __shortcutTest: { written: string } }).__shortcutTest.written)).toBe("one two!?");

  await page.getByRole("button", { name: "Auto Save", exact: true }).click();
  await page.locator(".cm-content").pressSequentially("x");
  await page.waitForTimeout(1300);
  await expect(page.locator(".tab.selected .dirty-dot")).toHaveText("●");
  await expect(page.getByText("Auto Save off. Use Ctrl+S to write the current file.")).toBeVisible();

  await page.locator(".cm-content").press("F5");
  await expect(page.getByText(/Reload is turned off in this tab/)).toBeVisible();
  await expect(page.locator(".cm-editor")).toBeVisible();
  expect(await editorText(page)).toContain("one two!?x");
});

test("ctrl+d keeps every occurrence and a discarded file is not auto-saved", async ({ page }) => {
  await openFallback(page, [{ name: "cats.txt", text: "cat cat" }]);
  await page.locator(".cm-content").click();
  await page.locator(".cm-content").press("Control+d");
  await page.locator(".cm-content").press("Control+d");
  await page.locator(".cm-content").pressSequentially("dog");
  expect(await editorText(page)).toBe("dog dog");

  await page.evaluate(() => {
    const state = { opened: 0, writes: [] as string[], release: () => {} };
    (window as unknown as { __gate: typeof state }).__gate = state;
    const handle = {
      name: "notes.txt",
      getFile: async () => new File([new TextEncoder().encode("base")], "notes.txt", { type: "text/plain" }),
      createWritable: async () => {
        state.opened += 1;
        const generation = state.opened;
        return {
          write: async (data: Uint8Array) => {
            state.writes.push(new TextDecoder().decode(data));
            if (generation === 1) await new Promise<void>((resolve) => { state.release = resolve; });
          },
          close: async () => undefined,
          abort: async () => undefined,
        };
      },
    };
    window.showOpenFilePicker = async () => [handle];
  });
  await page.getByRole("button", { name: "Open files" }).click();
  await page.locator(".cm-content").press("End");
  await page.locator(".cm-content").pressSequentially("X");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __gate: { writes: string[] } }).__gate.writes.length)).toBe(1);
  await page.locator(".cm-content").pressSequentially("Y");
  await page.waitForTimeout(1300);
  await page.getByRole("button", { name: "Close notes.txt" }).click();
  await page.getByRole("button", { name: "Discard" }).click();
  await page.evaluate(() => (window as unknown as { __gate: { release: () => void } }).__gate.release());
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => {
    const gate = (window as unknown as { __gate: { opened: number; writes: string[] } }).__gate;
    return { opened: gate.opened, writes: gate.writes };
  })).toEqual({ opened: 1, writes: ["baseX"] });
});

test("turning Auto Save off drops a write queued behind a slow save", async ({ page }) => {
  await page.evaluate(() => {
    const state = { opened: 0, writes: [] as string[], release: () => {} };
    (window as unknown as { __gate: typeof state }).__gate = state;
    const handle = {
      name: "notes.txt",
      getFile: async () => new File([new TextEncoder().encode("base")], "notes.txt", { type: "text/plain" }),
      createWritable: async () => {
        state.opened += 1;
        const generation = state.opened;
        return {
          write: async (data: Uint8Array) => {
            state.writes.push(new TextDecoder().decode(data));
            if (generation === 1) await new Promise<void>((resolve) => { state.release = resolve; });
          },
          close: async () => undefined,
          abort: async () => undefined,
        };
      },
    };
    window.showOpenFilePicker = async () => [handle];
  });
  await page.getByRole("button", { name: "Open files" }).click();
  await page.locator(".cm-content").press("End");
  await page.locator(".cm-content").pressSequentially("X");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __gate: { writes: string[] } }).__gate.writes.length)).toBe(1);
  await page.locator(".cm-content").pressSequentially("Y");
  await page.waitForTimeout(1300);
  await page.getByRole("button", { name: "Auto Save", exact: true }).click();
  await page.evaluate(() => (window as unknown as { __gate: { release: () => void } }).__gate.release());
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => {
    const gate = (window as unknown as { __gate: { opened: number; writes: string[] } }).__gate;
    return { opened: gate.opened, writes: gate.writes };
  })).toEqual({ opened: 1, writes: ["baseX"] });
  await expect(page.locator(".tab.selected .dirty-dot")).toHaveText("●");
});

test("direct save preserves BOM/CRLF bytes, rejected writes stay dirty, and fallback exports", async ({ page }) => {
  await page.evaluate(() => {
    const source = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode("café\r\n雪\r\n")]);
    const state = { written: [] as number[], reject: false, downloaded: "" };
    (window as unknown as { __fileTest: typeof state }).__fileTest = state;
    const handle = {
      name: "fidelity.txt",
      getFile: async () => new File([source], "fidelity.txt", { type: "text/plain" }),
      createWritable: async () => ({
        write: async (data: Uint8Array) => {
          if (state.reject) throw new DOMException("Permission denied", "NotAllowedError");
          state.written = Array.from(data);
        },
        close: async () => undefined,
        abort: async () => undefined,
      }),
    };
    window.showOpenFilePicker = async () => [handle];
    const originalClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      state.downloaded = this.download;
      if (!this.download) originalClick.call(this);
    };
  });
  await page.getByRole("button", { name: "Open files" }).click();
  await page.locator(".cm-content").press("Home");
  await page.locator(".cm-content").press("Shift+End");
  await page.locator(".cm-content").pressSequentially("CAFÉ");
  await page.getByRole("button", { name: "Save document" }).click();
  await expect(page.getByText("Saved directly to fidelity.txt.", { exact: true })).toBeVisible();
  const expected = [0xef, 0xbb, 0xbf, ...Array.from(new TextEncoder().encode("CAFÉ\r\n雪\r\n"))];
  expect(await page.evaluate(() => (window as unknown as { __fileTest: { written: number[] } }).__fileTest.written)).toEqual(expected);

  await page.locator(".cm-content").press("End");
  await page.locator(".cm-content").pressSequentially("x");
  await page.evaluate(() => { (window as unknown as { __fileTest: { reject: boolean } }).__fileTest.reject = true; });
  await page.getByRole("button", { name: "Save document" }).click();
  await expect(page.getByText(/Save failed; edits are still safe/)).toBeVisible();
  await expect(page.locator(".tab.selected .dirty-dot")).toHaveText("●");

  await page.evaluate(() => {
    delete window.showSaveFilePicker;
    const testState = (window as unknown as { __fileTest: { reject: boolean } }).__fileTest;
    testState.reject = false;
  });
  await openFallback(page, [{ name: "fallback.txt", text: "download me" }]);
  await page.getByRole("button", { name: "Save document" }).click();
  await expect(page.locator("footer").getByText(/Exported a new copy of fallback.txt/)).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __fileTest: { downloaded: string } }).__fileTest.downloaded)).toBe("fallback.txt");
});
