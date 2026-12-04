import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

function git(cwd: string, args: string[]) {
  execFileSync("git", args, { cwd, encoding: "utf8" });
}

function initRepo(remote?: string) {
  const dir = mkdtempSync(path.join(tmpdir(), "notepad-git-e2e-"));
  git(dir, ["init", "-b", "main"]);
  git(dir, ["config", "user.name", "Notepad Test"]);
  git(dir, ["config", "user.email", "notepad@example.com"]);
  git(dir, ["config", "commit.gpgsign", "false"]);
  writeFileSync(path.join(dir, "notes.txt"), "hello\n");
  git(dir, ["add", "notes.txt"]);
  git(dir, ["commit", "-m", "initial"]);
  writeFileSync(path.join(dir, "notes.txt"), "hello\nworld\n");
  if (remote) git(dir, ["remote", "add", "origin", remote]);
  return dir;
}

function conflictRepo() {
  const dir = mkdtempSync(path.join(tmpdir(), "notepad-git-e2e-"));
  git(dir, ["init", "-b", "main"]);
  git(dir, ["config", "user.name", "Notepad Test"]);
  git(dir, ["config", "user.email", "notepad@example.com"]);
  git(dir, ["config", "commit.gpgsign", "false"]);
  writeFileSync(path.join(dir, "notes.txt"), "base\n");
  git(dir, ["add", "notes.txt"]);
  git(dir, ["commit", "-m", "base"]);
  git(dir, ["checkout", "-b", "other"]);
  writeFileSync(path.join(dir, "notes.txt"), "theirs\n");
  git(dir, ["commit", "-am", "theirs"]);
  git(dir, ["checkout", "main"]);
  writeFileSync(path.join(dir, "notes.txt"), "ours\n");
  git(dir, ["commit", "-am", "ours"]);
  try {
    git(dir, ["merge", "other"]);
  } catch (error) {
    if ((error as { status?: number }).status !== 1) throw error;
  }
  return dir;
}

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
    const alpha = makeDir("Alpha", [makeFile("readme.txt", "alpha")]);
    window.showDirectoryPicker = async () => alpha as unknown as Awaited<ReturnType<NonNullable<typeof window.showDirectoryPicker>>>;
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

test("git panel shows status, commits, and labels GitHub and GitLab remotes", async ({ page }) => {
  const dir = initRepo("https://github.com/example/notes.git");
  try {
    await installFolders(page);
    await page.getByRole("button", { name: "Open folder", exact: true }).click();
    await expect(page.getByText(/Indexed 1 file in Alpha/)).toBeVisible();
    await page.getByRole("button", { name: "Git for Alpha" }).click();
    const dialog = page.getByRole("dialog", { name: "Git" });
    await dialog.getByLabel("Directory on this machine").fill("/no/such/notepad/workspace");
    await dialog.getByRole("button", { name: "Show status" }).click();
    await expect(dialog.getByRole("alert")).toContainText("does not exist");

    await dialog.getByLabel("Directory on this machine").fill(dir);
    await dialog.getByRole("button", { name: "Show status" }).click();
    await expect(dialog.getByText("notes.txt")).toBeVisible({ timeout: 30_000 });
    await expect(dialog.getByText("main", { exact: true })).toBeVisible();
    await expect(dialog.getByText("GitHub", { exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Pull" })).toBeEnabled();
    await expect(dialog.getByRole("button", { name: "Push" })).toBeEnabled();

    git(dir, ["remote", "set-url", "origin", "https://gitlab.com/example/notes.git"]);
    await dialog.getByRole("button", { name: "Refresh" }).click();
    await expect(dialog.getByText("GitLab", { exact: true })).toBeVisible();

    await dialog.getByLabel("Commit message").fill("Update notes");
    await dialog.getByRole("button", { name: "Commit" }).click();
    await expect(dialog.getByText("Clean working tree.")).toBeVisible();
    expect(execFileSync("git", ["log", "-1", "--format=%s"], { cwd: dir, encoding: "utf8" }).trim()).toBe("Update notes");
    expect(readFileSync(path.join(dir, "notes.txt"), "utf8")).toBe("hello\nworld\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("git panel resolves a merge conflict and continues", async ({ page }) => {
  const dir = conflictRepo();
  try {
    await installFolders(page);
    await page.getByRole("button", { name: "Open folder", exact: true }).click();
    await expect(page.getByText(/Indexed 1 file in Alpha/)).toBeVisible();
    await page.getByRole("button", { name: "Git for Alpha" }).click();
    const dialog = page.getByRole("dialog", { name: "Git" });
    await dialog.getByLabel("Directory on this machine").fill(dir);
    await dialog.getByRole("button", { name: "Show status" }).click();
    await expect(dialog.getByText("both modified")).toBeVisible({ timeout: 30_000 });
    await expect(dialog.getByText("merge in progress")).toBeVisible();
    await dialog.getByRole("button", { name: "notes.txt" }).click();
    await expect(dialog.getByLabel("Resolved text for notes.txt")).toBeVisible();
    await dialog.getByRole("button", { name: "Keep ours" }).click();
    await expect(dialog.getByText("both modified")).toHaveCount(0);
    await dialog.getByRole("button", { name: "Continue" }).click();
    await expect(dialog.getByText("Clean working tree.")).toBeVisible();
    expect(readFileSync(path.join(dir, "notes.txt"), "utf8")).toBe("ours\n");
    expect(execFileSync("git", ["status", "--porcelain"], { cwd: dir, encoding: "utf8" })).toBe("");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("toolbar and Git menu open the panel for the workspace", async ({ page }) => {
  await page.getByRole("toolbar", { name: "Toolbar" }).getByRole("button", { name: "Git", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Git" });
  await expect(dialog.getByText("Open a local folder first.")).toBeVisible();
  await dialog.getByRole("button", { name: "Close Git panel" }).click();
  await expect(dialog).toHaveCount(0);

  await page.getByRole("navigation", { name: "Application menu" }).getByRole("button", { name: "Git", exact: true }).click();
  await page.getByRole("menuitem", { name: "Open Git panel" }).click();
  await expect(page.getByRole("dialog", { name: "Git" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Git" })).toHaveCount(0);

  await installFolders(page);
  await page.getByRole("button", { name: "Open folder", exact: true }).click();
  await expect(page.getByText(/Indexed 1 file in Alpha/)).toBeVisible();
  await page.getByRole("toolbar", { name: "Toolbar" }).getByRole("button", { name: "Git", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Git" }).getByLabel("Directory on this machine")).toBeVisible();
});
