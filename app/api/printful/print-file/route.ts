import { NextRequest, NextResponse } from "next/server";
import { isPrintFilePath, isPrintFileVersion, printFileCommit, verifyPrintFilePath } from "@/app/lib/printful";
import { archiveFileUrl } from "@/app/lib/archive-file";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/*
 * Where Printful fetches a print file for an order the shop sent it (app/lib/printful.ts).
 * Print files live in the private print-files archive on GitHub and are too large to pass through
 * a function, so this checks the link's signature and redirects to GitHub's own short-lived
 * download link for that one file (app/lib/archive-file.ts). Nothing is public: without a valid
 * signature, it's a 404.
 *
 * A link names its file's version (`v`), and gives that version however often the file has changed
 * since. One without it, from before links named versions, gives the newest file.
 *
 * Needs PRINT_FILES_GITHUB_TOKEN: a GitHub token that can read the archive's contents (only).
 */

export async function GET(request: NextRequest) {
  const token = process.env.PRINT_FILES_GITHUB_TOKEN?.trim();
  const path = request.nextUrl.searchParams.get("path") ?? "";
  const signature = request.nextUrl.searchParams.get("sig") ?? "";
  const version = request.nextUrl.searchParams.get("v") ?? undefined;
  if (
    !token ||
    !isPrintFilePath(path) ||
    (version !== undefined && !isPrintFileVersion(version)) ||
    !verifyPrintFilePath(path, signature, token, version)
  ) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const answer = await archiveFileUrl(path, token, "Print file", { commit: printFileCommit(version) });
  if ("error" in answer) return NextResponse.json({ error: answer.error }, { status: answer.status });
  // The download link carries its own short-lived token, so it must not be cached or logged.
  return NextResponse.redirect(answer.url, {
    status: 302,
    headers: { "Cache-Control": "no-store" },
  });
}
