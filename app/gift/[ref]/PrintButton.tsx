"use client";

/** Opens the browser's print dialog for the gift note page, or another page that passes its own label. */
export default function PrintButton({ label = "Print this note" }: { label?: string }) {
  return (
    <button type="button" onClick={() => window.print()} className="btn btn-primary justify-between gap-6">
      {label} <span aria-hidden="true">↗</span>
    </button>
  );
}
