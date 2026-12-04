import type { GitHost } from "./git-types";

export interface ClassifiedRemote {
  host: GitHost;
  label: string;
  hostname: string | null;
}

export function remoteHostname(raw: string): string | null {
  const url = raw.trim();
  if (!url || url.includes("\0") || url.includes("\n")) return null;
  if (url.includes("://")) {
    try {
      const hostname = new URL(url).hostname;
      return hostname || null;
    } catch {
      return null;
    }
  }
  const scp = /^(?:[^@/\s]+@)?([^:/\s]+):([^\\].*)$/.exec(url);
  if (!scp) return null;
  if (/^[A-Za-z]$/.test(scp[1])) return null;
  return scp[1];
}

export function classifyGitRemote(url: string): ClassifiedRemote {
  const hostname = remoteHostname(url);
  if (!hostname) return { host: "other", label: "Git remote", hostname: null };
  const host = hostname.toLowerCase();
  if (host === "github.com" || host === "www.github.com" || host.endsWith(".github.com") || host.startsWith("github.") || host.includes(".github.")) {
    return { host: "github", label: "GitHub", hostname: host };
  }
  if (host === "gitlab.com" || host.endsWith(".gitlab.com") || host.includes("gitlab")) {
    return { host: "gitlab", label: "GitLab", hostname: host };
  }
  return { host: "other", label: host, hostname: host };
}

export function redactGitText(text: string) {
  return text
    .replace(/:\/\/([^/\s:@]+):([^/\s@]+)@/g, "://$1:***@")
    .replace(/\b(ghp_|github_pat_|glpat-)[A-Za-z0-9_]+/g, "$1***");
}

export function clipGitText(text: string, limit = 8000) {
  const clean = redactGitText(text).trim();
  if (clean.length <= limit) return clean;
  return `${clean.slice(0, limit)}\n…`;
}
