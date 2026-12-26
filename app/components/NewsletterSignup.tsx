"use client";

import { useId, useState, type FormEvent } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  CONSENT_TEXT,
  DOWNLOAD_PAGE_SIGNUP_LINE,
  DOWNLOAD_PAGE_SIGNUPS,
  SIGNUP_DONE_TEXT,
  SIGNUP_DONE_TITLE,
  type SiteSignupSource,
} from "@/app/lib/newsletter";
import { track } from "@/app/lib/analytics";

type State = { kind: "idle" } | { kind: "sending" } | { kind: "done" } | { kind: "error"; message: string };

const ERRORS: Record<string, string> = {
  invalid_email: "That email doesn't parse. Check it and try again.",
  consent_required: "Tick the box first. No box, no email.",
  too_many_requests: "Rate-limited. Try again in an hour.",
};
const FALLBACK_ERROR = "Couldn't save that just now. Try again later.";

/**
 * Mailing-list sign-up. The box starts unticked and must be ticked by the person; the server
 * stores the address with this exact wording, the time and the page (app/api/newsletter).
 * Never a pop-up: it sits in the page where it's placed. Beside a page's downloads it says what people get
 * and how often in one line (DOWNLOAD_PAGE_SIGNUP_LINE), under no headline.
 */
export default function NewsletterSignup({ source, className = "" }: { source: SiteSignupSource; className?: string }) {
  const id = useId();
  const pathname = usePathname();
  const [email, setEmail] = useState("");
  const [consent, setConsent] = useState(false);
  const [trap, setTrap] = useState(""); // hidden field; only bots fill it in
  const [state, setState] = useState<State>({ kind: "idle" });
  const besideDownloads = Object.values(DOWNLOAD_PAGE_SIGNUPS).includes(source);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!consent) {
      setState({ kind: "error", message: ERRORS.consent_required });
      return;
    }
    setState({ kind: "sending" });
    try {
      const response = await fetch("/api/newsletter", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, consent: true, source, page: pathname, hp: trap }),
      });
      if (response.ok) {
        track("newsletter_signed_up", { source });
        setState({ kind: "done" });
        return;
      }
      const { error } = await response.json().catch(() => ({ error: "unknown" }));
      const reason = typeof error === "string" ? error : "unknown";
      track("newsletter_signup_failed", { source, reason });
      setState({ kind: "error", message: ERRORS[reason] ?? FALLBACK_ERROR });
    } catch {
      track("newsletter_signup_failed", { source, reason: "network" });
      setState({ kind: "error", message: FALLBACK_ERROR });
    }
  };

  // Not under "Unsubscribed." on the mailing-list pages themselves.
  if (pathname?.startsWith("/newsletter/")) return null;

  if (state.kind === "done") {
    return (
      <div className={className} role="status">
        <p className="micro">A–OK / Mailing list</p>
        <p className="mt-2 text-lg font-bold">{SIGNUP_DONE_TITLE}</p>
        <p className="mt-1 text-sm">{SIGNUP_DONE_TEXT}</p>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className={className} noValidate>
      <p className="micro">A–OK / Mailing list</p>
      {besideDownloads ? (
        <p className="mt-2 text-sm font-semibold leading-relaxed">{DOWNLOAD_PAGE_SIGNUP_LINE}</p>
      ) : (
        <>
          <p className="mt-2 text-lg font-bold leading-tight">Low frequency. High signal.</p>
          <p className="mt-1 text-sm">New designs when they drop, the odd discount code. No countdown timers.</p>
        </>
      )}

      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <label htmlFor={`${id}-email`} className="sr-only">
          Email address
        </label>
        <input
          id={`${id}-email`}
          type="email"
          name="email"
          autoComplete="email"
          inputMode="email"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="you@example.com"
          className="min-h-[44px] w-full min-w-0 flex-1 border-2 border-dark bg-club-slip px-3 py-2 text-base"
        />
        <button type="submit" disabled={state.kind === "sending"} className="btn btn-primary shrink-0">
          {state.kind === "sending" ? "Saving..." : "Sign up"}
        </button>
      </div>

      {/* Off-screen trap for bots; people never see or reach it. */}
      <div aria-hidden="true" className="absolute left-[-9999px] h-px w-px overflow-hidden">
        {/* Named so browsers' address autofill leaves it alone. */}
        <label htmlFor={`${id}-hp`}>Leave this empty</label>
        <input
          id={`${id}-hp`}
          name="a-ok-hp"
          tabIndex={-1}
          autoComplete="off"
          value={trap}
          onChange={(event) => setTrap(event.target.value)}
        />
      </div>

      <label htmlFor={`${id}-consent`} className="mt-3 flex cursor-pointer items-start gap-2 text-sm">
        <input
          id={`${id}-consent`}
          type="checkbox"
          checked={consent}
          onChange={(event) => setConsent(event.target.checked)}
          className="mt-0.5 h-5 w-5 shrink-0 accent-[#22221E]"
        />
        <span className="min-w-0">{CONSENT_TEXT}</span>
      </label>
      <p className="micro mt-2 text-[10px] normal-case tracking-normal">
        We keep your email, when you signed up and on which page, as a record that you asked. We never sell it.{" "}
        <Link href="/privacy" className="underline underline-offset-2">
          Privacy
        </Link>
      </p>

      <p role="alert" className="mt-2 min-h-[1.25rem] text-sm font-semibold text-primary">
        {state.kind === "error" ? state.message : ""}
      </p>
    </form>
  );
}
