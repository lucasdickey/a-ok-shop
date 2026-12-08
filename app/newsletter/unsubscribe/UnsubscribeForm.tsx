"use client";

import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";

type State = "ready" | "sending" | "done" | "invalid" | "unavailable";

const PRIVACY_EMAIL = (
  <a href="mailto:privacy@a-ok.ai" className="underline underline-offset-4">
    privacy@a-ok.ai
  </a>
);

export default function UnsubscribeForm() {
  // The link carries only an encrypted token, never the address (see app/lib/newsletter-unsubscribe.ts).
  const token = useSearchParams().get("t") ?? "";
  const [state, setState] = useState<State>(token ? "ready" : "invalid");

  const unsubscribe = async () => {
    setState("sending");
    try {
      const response = await fetch("/api/newsletter/unsubscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      setState(response.ok ? "done" : response.status === 400 ? "invalid" : "unavailable");
    } catch {
      setState("unavailable");
    }
  };

  if (state === "done") {
    return (
      <div className="mt-6" role="status">
        <h1 className="display-heading text-5xl">Unsubscribed.</h1>
        <p className="mt-4">
          Context cleared. This address won&apos;t get marketing email from us. Order emails still arrive if you buy
          something.
        </p>
        <Link href="/" className="btn btn-outline mt-6">
          Back to the shop
        </Link>
      </div>
    );
  }

  if (state === "invalid") {
    return (
      <div className="mt-6" role="alert">
        <h1 className="display-heading text-5xl">Link not working.</h1>
        <p className="mt-4">Write to {PRIVACY_EMAIL} from the address you want off the list, and we&apos;ll remove it.</p>
      </div>
    );
  }

  return (
    <div className="mt-6">
      <h1 className="display-heading text-5xl">Unsubscribe</h1>
      <p className="mt-4">Take this address off the A–OK mailing list?</p>
      <button onClick={unsubscribe} disabled={state === "sending"} className="btn btn-primary mt-6 disabled:opacity-50">
        {state === "sending" ? "Unsubscribing..." : "Unsubscribe"}
      </button>
      {state === "unavailable" && (
        <p role="alert" className="mt-4 text-sm font-semibold text-primary">
          Couldn&apos;t save that just now. Try again in a minute, or write to {PRIVACY_EMAIL}.
        </p>
      )}
    </div>
  );
}
