/*
 * GitHub's own short-lived download address for one file in the private print-files archive
 * (lucasdickey/a-ok-print-files). Files there are too large to pass through a function, so the shop's
 * routes check their own link first, then redirect here: Printful's print files
 * (app/api/printful/print-file/route.ts) and buyers' downloads (app/api/download/route.ts).
 *
 * Needs PRINT_FILES_GITHUB_TOKEN: a GitHub token that can read the archive's contents (only).
 */

const DEFAULT_REPO = "lucasdickey/a-ok-print-files";

/** GitHub's download address for the file, or why there is none: 404 for no such file, 502 when GitHub fails. */
export type ArchiveFileAnswer = { url: string } | { status: 404 | 502; error: string };

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * Asks GitHub for one archive file's download address. `label` names the file in the logs ("Print file",
 * "Download"). The address carries its own short-lived token, so it must not be cached or logged.
 */
export async function archiveFileUrl(
  path: string,
  token: string,
  label: string,
  options: { repo?: string; fetch?: Fetch } = {}
): Promise<ArchiveFileAnswer> {
  const repo = options.repo?.trim() || process.env.PRINT_FILES_REPO?.trim() || DEFAULT_REPO;
  const fetchImpl = options.fetch ?? fetch;
  const response = await fetchImpl(
    `https://api.github.com/repos/${repo}/contents/${path.split("/").map(encodeURIComponent).join("/")}`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        // The object form answers with a download link even for files over 1 MB.
        Accept: "application/vnd.github.object",
        "X-GitHub-Api-Version": "2022-11-28",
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
