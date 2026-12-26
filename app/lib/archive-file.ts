/*
 * GitHub's own short-lived download address for one file in the private print-files archive
 * (lucasdickey/a-ok-print-files). Files there are too large to pass through a function, so the shop's
 * routes check their own link first, then redirect here: Printful's print files
 * (app/api/printful/print-file/route.ts) and buyers' downloads (app/api/download/route.ts).
 *
 * Needs PRINT_FILES_GITHUB_TOKEN: a GitHub token that can read the archive's contents (only).
 */

const DEFAULT_REPO = "lucasdickey/a-ok-print-files";

type Env = Record<string, string | undefined>;

/** The archive the shop reads: PRINT_FILES_REPO when set, else lucasdickey/a-ok-print-files. */
function archiveRepo(env: Env): string {
  return env.PRINT_FILES_REPO?.trim() || DEFAULT_REPO;
}

/** The print-files archive the shop's print files come from: the same one app/api/printful/print-file reads. */
export function printFilesRepo(env: Record<string, string | undefined> = process.env): string {
  const repo = env.PRINT_FILES_REPO?.trim();
  return repo && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) ? repo : "lucasdickey/a-ok-print-files";
}

/**
 * A file's page on the archive's main branch: a print file, or a download under downloads/. The archive
 * is private, so it opens after the owner signs in to GitHub. Never the signed link Printful fetches
 * (app/lib/printful.ts, printFileUrl): that one lets anyone holding it download the file, so it stays
 * out of email.
 */
export function printFilePage(path: string, env?: Record<string, string | undefined>): string {
  return `https://github.com/${printFilesRepo(env)}/blob/main/${path.split("/").map(encodeURIComponent).join("/")}`;
}

const GITHUB_HEADERS = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };

/** GitHub's download address for the file, or why there is none: 404 for no such file, 502 when GitHub fails. */
export type ArchiveFileAnswer = { url: string } | { status: 404 | 502; error: string };

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * Asks GitHub for one archive file's download address. `label` names the file in the logs ("Print file",
 * "Download"), and `commit` asks for it as that commit left it, not the newest. The address carries its
 * own short-lived token, so it must not be cached or logged.
 */
export async function archiveFileUrl(
  path: string,
  token: string,
  label: string,
  options: { repo?: string; fetch?: Fetch; commit?: string } = {}
): Promise<ArchiveFileAnswer> {
  const repo = options.repo?.trim() || archiveRepo(process.env);
  const fetchImpl = options.fetch ?? fetch;
  const ref = options.commit ? `?ref=${encodeURIComponent(options.commit)}` : "";
  const response = await fetchImpl(
    `https://api.github.com/repos/${repo}/contents/${path.split("/").map(encodeURIComponent).join("/")}${ref}`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        ...GITHUB_HEADERS,
        // The object form answers with a download link even for files over 1 MB.
        Accept: "application/vnd.github.object",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    }
  ).catch((error: Error) => {
    console.error(`${label} ${path}: GitHub didn't answer:`, error.message);
    return null;
  });

  if (!response) return { status: 502, error: "Archive unavailable" };
  if (response.status === 404) {
    console.error(`${label} ${path} is not in ${repo}`);
    return { status: 404, error: "Not found" };
  }
  if (!response.ok) {
    console.error(`${label} ${path}: GitHub answered ${response.status}`);
    return { status: 502, error: "Archive unavailable" };
  }

  const file = (await response.json().catch(() => null)) as { type?: string; download_url?: string | null } | null;
  if (file?.type !== "file" || !file.download_url) return { status: 404, error: "Not found" };
  return { url: file.download_url };
}

/** Short, as a paid order waits on it. */
const VERSION_TIMEOUT_MS = 5_000;

/**
 * The commit that last changed one archive file, which names the file's version: it stays the same until
 * the file changes, and archiveFileUrl can give the file as that commit left it. Null when GitHub doesn't
 * say (no key, a refusal, no answer in time, no such file). Never throws. Reads only.
 */
export async function archiveFileVersion(
  path: string,
  env: Env = process.env,
  options: { fetch?: Fetch } = {}
): Promise<string | null> {
  const token = env.PRINT_FILES_GITHUB_TOKEN?.trim();
  if (!token) return null;
  try {
    const response = await (options.fetch ?? fetch)(
      `https://api.github.com/repos/${archiveRepo(env)}/commits?${new URLSearchParams({ path, per_page: "1" })}`,
      {
        headers: { Authorization: `Bearer ${token}`, ...GITHUB_HEADERS },
        cache: "no-store",
        signal: AbortSignal.timeout(VERSION_TIMEOUT_MS),
      }
    );
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
    const commits = (await response.json()) as Array<{ sha?: unknown }> | null;
    const sha = commits?.[0]?.sha;
    if (typeof sha !== "string") throw new Error("GitHub named no commit");
    return sha;
  } catch (error) {
    console.error(`Print file ${path}: its version couldn't be read:`, (error as Error).message);
    return null;
  }
}

/* ------------------------------------------------------------------ is the key still good? */

/**
 * What one read-only look at the archive with PRINT_FILES_GITHUB_TOKEN showed. GitHub sends the key's
 * end date back to whoever uses it (its GitHub-Authentication-Token-Expiration header), so this is the
 * one place the shop can learn it: the date is otherwise only on the owner's GitHub settings page.
 * "refused" is GitHub saying no to the key itself; "no-answer" is GitHub not answering, or busy or down
 * (its status then), which says nothing about the key.
 */
export type ArchiveKeyCheck =
  | { kind: "unset" }
  | { kind: "works"; ends: Date | "never" | "unreadable" }
  | { kind: "refused"; status: number }
  | { kind: "no-answer"; why: "timed-out" | "unreachable" | number };

/** Short, so the build and the paid-order webhook never wait long on it. */
export const ARCHIVE_KEY_TIMEOUT_MS = 5_000;
/** The owner's order email warns once the key ends sooner than this. */
export const ARCHIVE_KEY_WARN_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

/** A refusal of the key, not GitHub being busy: 401, 404, or a 403 that isn't a rate limit. */
function refusesKey(response: Response): boolean {
  if (response.status === 401 || response.status === 404) return true;
  return response.status === 403 && response.headers.get("x-ratelimit-remaining") !== "0" && !response.headers.has("retry-after");
}

/**
 * Asks GitHub for the list of files at the top of the archive (GET /repos/<archive>/contents), which
 * needs the same "read contents" right as the shop's print-file and download routes, and changes
 * nothing anywhere. Never throws, and never waits past the timeout, even on a fetch that ignores its
 * signal. The answer holds nothing GitHub wrote except a status number and a parsed date, and never the
 * key, so it is safe in any log or email.
 */
export async function checkArchiveKey(
  env: Env = process.env,
  options: { fetch?: Fetch; timeoutMs?: number } = {}
): Promise<ArchiveKeyCheck> {
  const token = env.PRINT_FILES_GITHUB_TOKEN?.trim();
  if (!token) return { kind: "unset" };
  const fetchImpl = options.fetch ?? fetch;
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeUp = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      stop.abort();
      reject(new Error("timed out"));
    }, options.timeoutMs ?? ARCHIVE_KEY_TIMEOUT_MS);
  });
  const ask = async (): Promise<ArchiveKeyCheck> => {
    const response = await fetchImpl(`https://api.github.com/repos/${archiveRepo(env)}/contents`, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}`, ...GITHUB_HEADERS },
      cache: "no-store",
      signal: stop.signal,
    });
    // Only the status and two headers matter; don't download the list.
    await response.body?.cancel().catch(() => {});
    if (response.ok) return { kind: "works", ends: keyEndDate(response.headers.get("github-authentication-token-expiration")) };
    return refusesKey(response) ? { kind: "refused", status: response.status } : { kind: "no-answer", why: response.status };
  };
  try {
    return await Promise.race([ask(), timeUp]);
  } catch {
    return { kind: "no-answer", why: stop.signal.aborted ? "timed-out" : "unreachable" };
  } finally {
    clearTimeout(timer);
  }
}

/** The check in the words the build puts in the site's code (printFilesKeyWorks in app/lib/placing-days.ts): "" unless the key surely works. */
export function archiveKeyEnds(check: ArchiveKeyCheck): string {
  if (check.kind !== "works" || check.ends === "unreadable") return "";
  return check.ends === "never" ? "never" : check.ends.toISOString();
}

/** GitHub writes the end date as "2027-01-13 14:02:33 UTC" (or with an offset like "-0800"); no header means no end date. */
function keyEndDate(header: string | null): Date | "never" | "unreadable" {
  if (header === null) return "never";
  const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2}) ?(UTC|Z|[+-]\d{2}:?\d{2})$/.exec(header.trim());
  if (!match) return "unreadable";
  const zone = match[3] === "UTC" || match[3] === "Z" ? "Z" : `${match[3].slice(0, 3)}:${match[3].slice(-2)}`;
  const date = new Date(`${match[1]}T${match[2]}${zone}`);
  return Number.isNaN(date.getTime()) ? "unreadable" : date;
}

/** "13 January 2027 at 14:02 UTC (in 25 days)". */
function endWords(ends: Date, now: Date): string {
  const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(ends);
  const time = ends.toISOString().slice(11, 16);
  const days = Math.floor((ends.getTime() - now.getTime()) / DAY_MS);
  const when = ends <= now ? "already past" : days < 1 ? "in less than a day" : days === 1 ? "in 1 day" : `in ${days} days`;
  return `${day} at ${time} UTC (${when})`;
}

/** Whether Printful fetches print files through this key: always, unless PRINTFUL_FILE_BASE_URL serves them. */
export function printFilesNeedKey(env: Env = process.env): boolean {
  return !env.PRINTFUL_FILE_BASE_URL?.trim();
}

/** What stops when the key does: buyers' downloads, and Printful's print files unless PRINTFUL_FILE_BASE_URL serves them. */
function whatStops(env: Env): string {
  return printFilesNeedKey(env) ? "Printful can't fetch print files and buyers' downloads fail" : "buyers' downloads fail";
}

/** Why GitHub refused the key, in a few words, where its status says. */
function refusalWords(status: number, env: Env): string {
  if (status === 401) return ": the key is wrong, revoked or has ended";
  if (status === 403 || status === 404) return `: the key can't read ${archiveRepo(env)} (check PRINT_FILES_REPO and the key's access)`;
  return "";
}

const KEY = "Print-files key (PRINT_FILES_GITHUB_TOKEN)";

/** One plain line for the build log: whether the key works and when it ends. Never the key. */
export function archiveKeyLine(check: ArchiveKeyCheck, now: Date = new Date(), env: Env = process.env): string {
  switch (check.kind) {
    case "unset":
      return `${KEY}: not set, so nothing was checked.`;
    case "works":
      if (check.ends === "never") return `${KEY}: works, no end date.`;
      if (check.ends === "unreadable") return `${KEY}: works; GitHub's end date for it couldn't be read.`;
      return `${KEY}: works, ends ${endWords(check.ends, now)}.`;
    case "refused":
      return `${KEY}: GitHub refused it (${check.status})${refusalWords(check.status, env)}. Until that's fixed, ${whatStops(env)}.`;
    case "no-answer":
      if (check.why === "timed-out") return `${KEY}: couldn't check, GitHub didn't answer within ${ARCHIVE_KEY_TIMEOUT_MS / 1000} seconds.`;
      if (check.why === "unreachable") return `${KEY}: couldn't check, GitHub couldn't be reached.`;
      return `${KEY}: couldn't check, GitHub was busy or down (${check.why}).`;
  }
}

/**
 * A warning for the owner's order email, or null when there's nothing to warn about: GitHub refused the
 * key just now, or it ends within ARCHIVE_KEY_WARN_DAYS. An unset key is already named by the email's
 * other lines, and a check that got no answer says nothing about the key, so neither warns.
 */
export function archiveKeyOwnerLine(check: ArchiveKeyCheck, now: Date = new Date(), env: Env = process.env): string | null {
  const renew =
    "Renew it on GitHub (Settings, Developer settings, Fine-grained tokens), put the new key in Vercel's PRINT_FILES_GITHUB_TOKEN, then redeploy.";
  if (check.kind === "refused") {
    const fix = check.status === 401 ? renew : `Check PRINT_FILES_REPO in Vercel and that the key is allowed to read ${archiveRepo(env)}.`;
    return `PRINT-FILES KEY REFUSED: GitHub refused the shop's key (${check.status}) as this order came in, so ${whatStops(env)}. ${fix}`;
  }
  if (check.kind === "works" && check.ends instanceof Date && check.ends.getTime() - now.getTime() < ARCHIVE_KEY_WARN_DAYS * DAY_MS) {
    return `PRINT-FILES KEY ENDS ${endWords(check.ends, now)}: after that ${whatStops(env)}. ${renew}`;
  }
  return null;
}
