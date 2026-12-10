import Link from "next/link";
import { faqJsonLd, type ProductQuestion } from "@/app/lib/product-questions";

/*
 * Under a product: short answers to what decides a purchase (app/lib/product-questions.ts), each
 * folded under its question so the section stays short on a phone. Drawn on the server, with the
 * same words as FAQPage markup for search engines.
 */
export default function ProductQuestions({ questions }: { questions: readonly ProductQuestion[] }) {
  if (questions.length === 0) return null;
  return (
    <section aria-labelledby="product-questions-title" className="mt-10 max-w-3xl border-t-2 border-dashed border-dark pt-6">
      <script
        type="application/ld+json"
        // Escape "<" so no answer can close the script tag.
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqJsonLd(questions)).replace(/</g, "\\u003c") }}
      />
      <h2 id="product-questions-title" className="micro font-normal">
        Questions
      </h2>
      <div className="mt-3 border-2 border-dark bg-club-slip">
        {questions.map((q, i) => (
          <details key={q.id} className={`group ${i > 0 ? "border-t-2 border-dashed border-dark" : ""}`}>
            <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-3 px-3 py-2 text-sm font-semibold">
              <span>{q.question}</span>
              <span aria-hidden="true" className="font-mono transition-transform group-open:rotate-45">
                +
              </span>
            </summary>
            <div className="px-3 pb-3 text-sm leading-relaxed">
              <p>{q.answer}</p>
              {q.link && (
                <p className="mt-2">
                  <Link href={q.link.href} className="underline decoration-2 underline-offset-4">
                    {q.link.label}
                  </Link>
                </p>
              )}
            </div>
          </details>
        ))}
      </div>
    </section>
  );
}
