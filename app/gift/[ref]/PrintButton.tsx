"use client";

/** Opens the browser's print dialog for the gift note page. */
export default function PrintButton() {
  return (
    <button type="button" onClick={() => window.print()} className="btn btn-primary justify-between gap-6">
      Print this note <span aria-hidden="true">↗</span>
    </button>
  );
}
