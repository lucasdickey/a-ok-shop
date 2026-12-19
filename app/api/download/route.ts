import { NextRequest, NextResponse } from "next/server";
import { archiveFileUrl } from "@/app/lib/archive-file";
import { checkDownloadLink, downloadLinkSecret, orderPagePath } from "@/app/lib/downloads";
import { DOWNLOAD_HELP_EMAIL } from "@/app/lib/shipping";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/*
 * A buyer's download link (app/lib/downloads.ts): checks the link's signature and time, then sends the
 * browser on to GitHub's own short-lived download address for the one file it names (app/lib/archive-file.ts).
 * The file stays private: without a valid link this is a "not found". An expired link goes back to the
 * buyer's order page, which makes a new one. A person clicks this, so every refusal is a short page in
 * plain words, never raw data.
 */

function page(status: number, heading: string, body: string): NextResponse {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${heading} | A-OK</title></head><body style="font-family: Arial, sans-serif; max-width: 34rem; margin: 4rem auto; padding: 0 1.25rem; color: #22221e; line-height: 1.5;"><h1 style="font-size: 1.5rem;">${heading}</h1><p>${body}</p><p><a href="/">A-OK</a></p></body></html>`;
  return new NextResponse(html, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}

const help = `email <a href="mailto:${DOWNLOAD_HELP_EMAIL}">${DOWNLOAD_HELP_EMAIL}</a> with your order ID`;

export async function GET(request: NextRequest) {
  const secret = downloadLinkSecret();
  if (!secret) {
    console.error("Download refused: PRINT_FILES_GITHUB_TOKEN isn't set, so no download link can be checked");
    return page(503, "Downloads aren't working right now", `Sorry about that. Please ${help}, and we'll sort it out.`);
  }

  const link = checkDownloadLink(request.nextUrl.searchParams, secret);
  if (link.status === "invalid") {
    return page(404, "This download link isn't valid", "Open the link in your order email to get a fresh one.");
  }
  if (link.status === "expired") {
    // The order page checks the order again and makes a new link.
    return NextResponse.redirect(new URL(orderPagePath(link.order), request.nextUrl.origin), {
      status: 302,
      headers: { "Cache-Control": "no-store" },
    });
  }

  const answer = await archiveFileUrl(link.path, secret, "Download");
  if ("error" in answer) {
    console.error(`Download for order ${link.order.slice(-12)} failed: ${answer.error}`);
    return page(502, "The download isn't available right now", `Please try again in a few minutes from your order page. If it still won't work, ${help}.`);
  }
  // GitHub's address carries its own short-lived token, so it must not be cached or logged.
  return NextResponse.redirect(answer.url, {
    status: 302,
    headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
}
