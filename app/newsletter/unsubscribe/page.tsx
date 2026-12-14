import { Suspense } from "react";
import UnsubscribeForm from "./UnsubscribeForm";

export const metadata = {
  title: "Unsubscribe | A-OK",
  robots: { index: false, follow: false },
};

// Linked from every marketing email (unsubscribeUrl() in app/lib/newsletter-unsubscribe.ts).
export default function UnsubscribePage() {
  return (
    <div className="px-5 py-12 sm:px-8 lg:py-16">
      <div className="receipt-slip mx-auto max-w-xl px-6 py-8 sm:px-8">
        <p className="micro border-b border-dashed border-dark pb-4">A–OK / Mailing list</p>
        <Suspense fallback={<p className="micro mt-6">Loading...</p>}>
          <UnsubscribeForm />
        </Suspense>
      </div>
    </div>
  );
}
