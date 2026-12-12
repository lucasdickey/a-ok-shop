import { NextRequest, NextResponse } from "next/server";
import { isPrintFilePath, verifyPrintFilePath } from "@/app/lib/printful";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/*
 * Where Printful fetches a print file for an order the shop sent it (app/lib/printful.ts).
 * Print files live in the private print-files archive on GitHub and are too large to pass through
 * a function, so this checks the link's signature and redirects to GitHub's own short-lived
 * download link for that one file. Nothing is public: without a valid signature, it's a 404.
 *
 * Needs PRINT_FILES_GITHUB_TOKEN: a GitHub token that can read the archive's contents (only).
 */

const DEFAULT_REPO = "lucasdickey/a-ok-print-files";

export async function GET(request: NextRequest) {
  const token = process.env.PRINT_FILES_GITHUB_TOKEN?.trim();
  const path = request.nextUrl.searchParams.get("path") ?? "";
  const signature = request.nextUrl.searchParams.get("sig") ?? "";
  if (!token || !isPrintFilePath(path) || !verifyPrintFilePath(path, signature, token)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const repo = process.env.PRINT_FILES_REPO?.trim() || DEFAULT_REPO;
  const response = await fetch(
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
    console.error(`Print file ${path}: GitHub didn't answer:`, error.message);
    return null;
  });

  if (!response) return NextResponse.json({ error: "Archive unavailable" }, { status: 502 });
  if (response.status === 404) {
    console.error(`Print file ${path} is not in ${repo}`);
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  if (!response.ok) {
    console.error(`Print file ${path}: GitHub answered ${response.status}`);
    return NextResponse.json({ error: "Archive unavailable" }, { status: 502 });
  }

  const file = (await response.json().catch(() => null)) as { type?: string; download_url?: string | null } | null;
  if (file?.type !== "file" || !file.download_url) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  // The download link carries its own short-lived token, so it must not be cached or logged.
  return NextResponse.redirect(file.download_url, {
    status: 302,
    headers: { "Cache-Control": "no-store" },
  });
}
