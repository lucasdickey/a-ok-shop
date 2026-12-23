"use client";

import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CONSENT_TEXT, RETURN_BUTTON } from "@/app/lib/newsletter";

type State = "ready" | "done" | "back" | "invalid" | "unavailable";
type Action = "unsubscribe" | "resubscribe";

const PRIVACY_EMAIL = (
  <a href="mailto:privacy@a-ok.ai" className="underline underline-offset-4">
    privacy@a-ok.ai
  </a>
);

export default function UnsubscribeForm() {
  // The link carries only an encrypted token, never the address (see app/lib/newsletter-unsubscribe.ts).
  const token = useSearchParams().get("t") ?? "";
  const [state, setState] = useState<State>(token ? "ready" : "invalid");
  // Which button is saving, if any. Both wait, but only the one pressed says so.
  const [saving, setSaving] = useState<Action | null>(null);

  const send = async (action: Action) => {
    setSaving(action);
    try {
      const response = await fetch(`/api/newsletter/${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      setState(response.ok ? (action === "unsubscribe" ? "done" : "back") : response.status === 400 ? "invalid" : "unavailable");
    } catch {
      setState("unavailable");
    } finally {
      setSaving(null);
    }
  };

  // The way back for someone who unsubscribed: this link proves the address is theirs, which the sign-up form can't.
  const wayBack = (question: string) => (
    <div className="mt-8 border-t border-dashed border-dark pt-6">
      <p className="font-bold">{question}</p>
      <p className="mt-1 text-sm">{CONSENT_TEXT}</p>
      <button onClick={() => send("resubscribe")} disabled={saving !== null} className="btn btn-outline mt-4 disabled:opacity-50">
        {RETURN_BUTTON}
      </button>
    </div>
  );

  if (state === "back") {
    return (
      <div className="mt-6" role="status">
        <h1 className="display-heading text-5xl">You&apos;re on the list.</h1>
        <p className="mt-4">Context restored. Every email has an unsubscribe link.</p>
        <Link href="/" className="btn btn-outline mt-6">
          Back to the shop
        </Link>
      </div>
    );
  }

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
        {wayBack("Changed your mind?")}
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
      <button onClick={() => send("unsubscribe")} disabled={saving !== null} className="btn btn-primary mt-6 disabled:opacity-50">
        {saving === "unsubscribe" ? "Unsubscribing..." : "Unsubscribe"}
      </button>
      {state === "unavailable" && saving === null && (
        <p role="alert" className="mt-4 text-sm font-semibold text-primary">
          Couldn&apos;t save that just now. Try again in a minute, or write to {PRIVACY_EMAIL}.
        </p>
      )}
      {wayBack("Unsubscribed before, and want to come back?")}
    </div>
  );
}
