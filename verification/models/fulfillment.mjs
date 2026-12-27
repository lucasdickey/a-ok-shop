// Fulfillment: what happens after Stripe says an order is paid.
// Code: app/api/stripe/webhook/route.ts, sendToPrintful in app/lib/printful.ts, and runOnce,
// hasRunOnce and withLock in app/lib/kv.ts.
//
// One paid order whose every line maps to Printful. Any run can instead find the order can't be
// sent automatically (PRINTFUL_API_TOKEN removed, the documented off switch, or a line that no
// longer maps after a redeploy): its result is then "handOff", and its alert, if it sends one,
// says "place it by hand". Stripe delivers
// its event up to MAX_DELIVERIES times (retries after a failure, plus duplicate deliveries,
// which Stripe allows), and at most two runs of the webhook overlap. Any run can stop at any
// point (function timeout or crash), which Stripe sees as a failure and retries. A Redis claim
// left "pending" by a run that stopped expires after 300 seconds (kv.ts:15), and a Printful lock
// after 120 (route.ts PRINTFUL_LOCK_SECONDS); the model lets them expire only once no live run
// holds them. Printful can fail any call, and a create can time out after Printful made the
// order. Printful refuses a second order with the same external id (its docs: "Each order's
// External ID must be unique within the store"). The 6-hour retry window can close at any time.
// Without REDIS_URL nothing is sent to Printful (printful.ts sendToPrintful returns "off"), so
// every run's result is "handOff". Before any email that says "place it by hand", a run records
// the hand-off under the Printful lock (route.ts recordHandOff), and a run that finds it recorded,
// under the lock, sends nothing to Printful (printful.ts SendOptions.handedOff).
//
// Left out: a payment refunded or disputed before Printful has the order (printful.ts
// SendOptions.paymentProblem), and a Stripe that can't be read then. tests/refunded-orders.test.ts
// runs those on the webhook itself.

const MAX_DELIVERIES = 3;
const MAX_OVERLAP = 2;

/** What one webhook run does, in order, for each kind of order. */
function program(order, variant) {
  const printful = [
    order === "checkout" ? { kind: "skipIfFulfilled" } : null, // route.ts fulfilUntilDone: hasRunOnce(order-fulfilled)
    { kind: "printful" }, // route.ts:158 sendToPrintful, under withLock; route.ts:166 reads the clock once
    variant.markRetryingAfterAlert
      ? null
      : { kind: "once", step: "retrying", when: "retrying" }, // route.ts fulfilPaidOrder: runOnce(printful-retrying), before the email
    variant.noHandOffRecord ? null : { kind: "handOff", when: "handsOff" }, // route.ts recordHandOff, before an alert that says "place it by hand"
    { kind: "once", step: "alert" }, // route.ts runOnce(order-alert) -> sendOwnerEmail(ownerAlertEmail)
    variant.markRetryingAfterAlert ? { kind: "once", step: "retrying", when: "retrying" } : null,
    { kind: "retry" }, // route.ts:180-182: still retrying, so return 500
    { kind: "once", step: "recovered", when: "sentAfterRetrying" }, // route.ts fulfilPaidOrder, printfulFollowUp
    variant.noHandOffRecord ? null : { kind: "handOff", when: "notSentAndToldRetrying" }, // route.ts recordHandOff, before the give-up email
    { kind: "once", step: "gaveUp", when: "notSentAndToldRetrying" }, // route.ts fulfilPaidOrder, printfulFollowUp in paid-orders.ts
    order === "checkout" ? { kind: "once", step: "fulfilled" } : null, // route.ts fulfilUntilDone, once all of that is done
    // route.ts emailBuyerTheirOrder, last, even after a step above failed (handlePaidCheckoutSession, errorOf)
    order === "checkout" ? { kind: "once", step: "orderEmail" } : null,
    { kind: "ack" }, // route.ts:123 responds 200, so Stripe stops
  ].filter(Boolean);
  if (order === "checkout") {
    // handlePaidCheckoutSession, route.ts:126-144, then fulfilPaidOrder, route.ts:154-199
    return [
      { kind: "retrieve" }, // route.ts:128 re-reads the session, including the charge's receipt_email
      { kind: "once", step: "receipt" }, // route.ts:140 runOnce(order-receipt) -> ensureCustomerReceipt
      ...printful,
    ];
  }
  // Agent (MPP) payment: handleMPPPaymentSucceeded, route.ts:452-480
  return [
    { kind: "resolve" }, // route.ts:453 looks up the customer email; a Stripe error here fails the run
    variant.confirmEveryRetry
      ? { kind: "unguarded", step: "confirm" } // the code before B5 was fixed
      : { kind: "once", step: "confirm", soft: true }, // route.ts:471 runOnce(mpp-confirmation), failure logged
    ...printful,
  ];
}

export function spec(config) {
  const { order, redis, variant = {} } = config;
  const ops = program(order, variant);
  const ORDER_EMAIL = ops.findIndex((op) => op.step === "orderEmail");
  const FULFIL = ops.findIndex((op) => op.kind === "printful");
  const ONCE_KEYS = ["receipt", "alert", "confirm", ...(order === "checkout" ? ["fulfilled", "orderEmail"] : []), "recovered", "retrying", "gaveUp"];

  const init = [
    {
      claims: Object.fromEntries(ONCE_KEYS.map((k) => [k, "none"])), // Redis once:* keys
      lock: "none", // Redis lock:printful:<id> ("none" | "held")
      receiptEmailSet: false, // Stripe charge.receipt_email
      resendSeen: { alert: false, confirm: false, orderEmail: false, recovered: false, gaveUp: false }, // Resend idempotency keys used
      sent: { receipt: 0, alert: 0, confirm: 0, orderEmail: 0, recovered: 0, gaveUp: 0 }, // emails that reach someone
      printfulOrders: 0, // orders Printful has for this external id
      toldByHand: false, // an email told Lucas to place the order by hand
      toldNoOrderEmail: false, // an email told Lucas the customer's order email couldn't be sent
      handedOff: false, // Redis once:printful-handed-off:<order> is done
      refundedAndDeleted: false, // Lucas refunded the finished order and deleted it at Printful
      orderAfterHandOff: false, // Printful got the order after an email told Lucas to place it by hand
      windowOpen: true, // less than PRINTFUL_RETRY_HOURS since payment
      acked: false,
      deliveriesLeft: MAX_DELIVERIES,
      runs: [],
    },
  ];

  const copy = (s) => structuredClone(s);
  const sortRuns = (s) => {
    s.runs.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    return s;
  };

  /** The side effect of one step, when its call succeeds. */
  function effect(s, run, step) {
    if (step === "receipt") {
      // ensureCustomerReceipt, route.ts:234-246: skip if the charge already has receipt_email,
      // otherwise set it on the PaymentIntent and Stripe emails the receipt.
      // Assumption: each such update makes Stripe send a receipt.
      if (run.saw && !variant.noReceiptGuard) return;
      s.sent.receipt++;
      s.receiptEmailSet = true;
      return;
    }
    if (step === "retrying" || step === "fulfilled") return; // runOnce with an empty step: only the mark matters
    // The owner emails go through sendOwnerEmail (route.ts:253-287) with an Idempotency-Key per
    // email; Resend drops (or, with new content, refuses with 409, read as sent) a repeat key
    // within 24 hours. sendConfirmationEmail (route.ts:350) has its own key.
    if (!variant.noResendKey && s.resendSeen[step]) return;
    s.resendSeen[step] = true;
    s.sent[step]++;
    // The alert's wording follows the run's Printful result and its one clock reading
    // (paid-orders.ts describeFulfilment): a failure after the window says "place it by hand";
    // the give-up email always does.
    if (step === "gaveUp" || (step === "alert" && run.result === "failed" && !run.inWindow)) s.toldByHand = true;
    if (step === "alert" && run.result === "handOff") s.toldByHand = true;
  }

  /** Whether a conditional once-step applies to this run (route.ts:167-198). */
  function applies(s, run, when) {
    if (when === "retrying") return run.result === "failed" && run.inWindow;
    // tellsOwnerToPlaceByHand (paid-orders.ts): the alert says "place it by hand".
    if (when === "handsOff") return run.result === "handOff" || (run.result === "failed" && !run.inWindow);
    // hasRunOnce (kv.ts:47): true/false with Redis, null (unknown) without.
    const toldRetrying = redis ? s.claims.retrying === "done" : null;
    if (when === "sentAfterRetrying") return run.result === "sent" && toldRetrying === true;
    // printfulFollowUp (paid-orders.ts): after a "retrying" email, any result but "sent" gives up;
    // without Redis a hand-off's own alert already says "place it by hand".
    if (when === "notSentAndToldRetrying") {
      if (run.result === "failed") return toldRetrying !== false;
      return run.result === "handOff" && toldRetrying === true && !variant.gaveUpOnlyOnFailure;
    }
    return true;
  }

  function next(s) {
    const moves = [];
    const push = (step, t) => moves.push({ step, state: sortRuns(t) });

    if (s.deliveriesLeft > 0 && s.runs.length < MAX_OVERLAP) {
      const t = copy(s);
      t.deliveriesLeft--;
      t.runs.push({ op: 0, phase: "claim", saw: false, failed: false, holds: null, pf: "lock", lock: false, result: null, inWindow: null });
      push("Stripe delivers the paid event (route.ts:84)", t);
    }

    if (s.windowOpen) {
      const t = copy(s);
      t.windowOpen = false;
      push("6 hours pass since payment (route.ts:32 PRINTFUL_RETRY_HOURS)", t);
    }

    // Lucas has the alert, refunds the order and deletes it at Printful, between two deliveries.
    if (s.claims.fulfilled === "done" && s.printfulOrders === 1 && !s.refundedAndDeleted && s.runs.length === 0) {
      const t = copy(s);
      t.refundedAndDeleted = true;
      t.printfulOrders = 0;
      push("Lucas refunds the order and deletes it at Printful", t);
    }

    for (const key of ONCE_KEYS) {
      if (s.claims[key] === "pending" && !s.runs.some((r) => r.holds === key)) {
        const t = copy(s);
        t.claims[key] = "none";
        push(`the stuck "${key}" claim expires after 300s (kv.ts:15)`, t);
      }
    }
    if (s.lock === "held" && !s.runs.some((r) => r.lock)) {
      const t = copy(s);
      t.lock = "none";
      push("the stuck Printful lock expires after 120s (route.ts:34)", t);
    }

    s.runs.forEach((run, i) => {
      const op = ops[run.op];
      const finish = (t, why) => {
        t.runs.splice(i, 1);
        return why;
      };

      // A step fails. In fulfilPaidOrder the customer's order email is still tried before the run returns 500
      // (route.ts handlePaidCheckoutSession, errorOf); anywhere else the run ends there.
      const fail = (t, why) => {
        if (run.op < FULFIL || run.op >= ORDER_EMAIL) return finish(t, why);
        Object.assign(t.runs[i], { op: ORDER_EMAIL, phase: "claim", holds: null, failed: true });
        return why;
      };

      // Any run can stop at any point; Stripe will retry.
      {
        const t = copy(s);
        const label = finish(t, `a webhook run stops (timeout or crash) during ${op.kind}${op.step ? ` ${op.step}` : ""}${op.kind === "printful" ? ` (${run.pf})` : ""}`);
        push(label, t);
      }

      if (op.kind === "retrieve") {
        const t = copy(s);
        t.runs[i].saw = s.receiptEmailSet;
        t.runs[i].op++;
        push("a run re-reads the session from Stripe (route.ts:128)", t);
      } else if (op.kind === "resolve") {
        const ok = copy(s);
        ok.runs[i].op++;
        push("a run looks up the customer email (route.ts:423)", ok);
        const bad = copy(s);
        push(finish(bad, "that Stripe lookup fails, so the run returns 500 (route.ts:113-120)"), bad);
      } else if (op.kind === "unguarded") {
        // The code before B5 was fixed: no runOnce and no Resend Idempotency-Key.
        const ok = copy(s);
        ok.sent[op.step]++;
        ok.runs[i].op++;
        push("a run emails the customer a confirmation, with no runOnce and no Resend key", ok);
        const bad = copy(s);
        bad.runs[i].op++;
        push("the confirmation email fails and the error is swallowed", bad);
      } else if (op.kind === "ack" && run.failed) {
        const t = copy(s);
        push(finish(t, "the run answers 500 for the step that failed, and Stripe retries (route.ts handlePaidCheckoutSession)"), t);
      } else if (op.kind === "ack") {
        const t = copy(s);
        t.acked = true;
        finish(t, "");
        push("the run answers 200 and Stripe stops retrying (route.ts:123)", t);
      } else if (op.kind === "handOff") {
        if (run.phase === "claim" && !applies(s, run, op.when)) {
          const t = copy(s);
          t.runs[i].op++;
          push(`recording a hand-off doesn't apply to this run (route.ts fulfilPaidOrder)`, t);
        } else if (!redis) {
          // withLock and runOnce just run; nothing is remembered.
          const t = copy(s);
          t.runs[i].op++;
          push("no REDIS_URL, so recording the hand-off remembers nothing (kv.ts)", t);
        } else if (s.lock === "held") {
          const t = copy(s);
          push(fail(t, "the Printful lock is taken, so recording the hand-off fails and the run returns 500 (route.ts recordHandOff, kv.ts withLock)"), t);
        } else {
          // Under the lock, runOnce marks the step done. A run that stops in between leaves the
          // mark unset (or pending, which a later run reads as unset), as the stop move covers.
          const t = copy(s);
          t.handedOff = true;
          t.runs[i].op++;
          push("a run records the hand-off under the Printful lock (route.ts recordHandOff)", t);
        }
      } else if (op.kind === "skipIfFulfilled") {
        const t = copy(s);
        const skip = redis && s.claims.fulfilled === "done" && !variant.fulfilsEveryRun;
        t.runs[i].op = skip ? ORDER_EMAIL : run.op + 1;
        push(skip ? "Printful and Lucas's emails are done, so the run leaves them alone (route.ts fulfilUntilDone)" : "Printful and Lucas's emails aren't known to be done (route.ts fulfilUntilDone)", t);
      } else if (op.kind === "printful") {
        printfulMoves(s, run, i, push, fail);
      } else if (op.kind === "retry") {
        if (run.result === "failed" && run.inWindow && variant.failureAcked) {
          // Broken variant: the "still trying" alert went out, then the run answers 200 anyway.
          const t = copy(s);
          t.acked = true;
          push(finish(t, "Printful failed inside the window, but the run answers 200 and Stripe stops retrying"), t);
        } else if (run.result === "failed" && run.inWindow) {
          const t = copy(s);
          push(fail(t, "Printful failed inside the window, so the run returns 500 and Stripe retries (route.ts:180-182)"), t);
        } else {
          const t = copy(s);
          t.runs[i].op++;
          push(run.result === "failed" ? "Printful failed after the window: no retry (route.ts:180)" : "nothing to retry (route.ts:180)", t);
        }
      } else if (op.kind === "once") {
        const key = op.step;
        if (op.when && run.phase === "claim" && !applies(s, run, op.when)) {
          const t = copy(s);
          t.runs[i].op++;
          push(`"${key}" doesn't apply to this run (route.ts:171/188/193)`, t);
          return;
        }
        if (run.phase === "claim") {
          if (!redis) {
            const t = copy(s);
            t.runs[i].phase = "run";
            push(`no REDIS_URL, so runOnce runs "${key}" every time (kv.ts:25-28)`, t);
          } else if (s.claims[key] === "none") {
            const t = copy(s);
            t.claims[key] = "pending";
            t.runs[i].phase = "run";
            t.runs[i].holds = key;
            push(`a run claims "${key}" (kv.ts:31)`, t);
          } else if (s.claims[key] === "done") {
            const t = copy(s);
            t.runs[i].op++;
            push(`"${key}" is already done, so the run skips it (kv.ts:33)`, t);
          } else if (op.soft) {
            const t = copy(s);
            t.runs[i].op++;
            push(`"${key}" is claimed by another run; the error is logged and the run goes on (route.ts:471-473)`, t);
          } else {
            const t = copy(s);
            push(fail(t, `"${key}" is claimed by another run, so this run returns 500 (kv.ts:34)`), t);
          }
        } else if (run.phase === "run") {
          const ok = copy(s);
          effect(ok, run, key);
          ok.runs[i].phase = "mark";
          push(`a run sends "${key}"`, ok);

          if (key === "orderEmail" && !s.windowOpen) {
            // Six hours after payment, a failed send emails Lucas instead, in the same runOnce.
            const told = copy(s);
            told.toldNoOrderEmail = true;
            told.runs[i].phase = "mark";
            push("the customer's order email fails after the window, so Lucas is told (route.ts emailBuyerTheirOrder)", told);
          }

          const bad = copy(s);
          if (key === "alert" && variant.alertErrorsSwallowed) {
            // Broken variant: the owner alert's failure is caught and the run carries on.
            bad.runs[i].phase = "mark";
            push(`sending "${key}" fails but the error is ignored`, bad);
          } else if (op.soft) {
            if (redis) bad.claims[key] = "none";
            bad.runs[i].holds = null;
            bad.runs[i].phase = "claim";
            bad.runs[i].op++;
            push(`sending "${key}" fails, the claim is released, the error is logged and the run goes on (kv.ts:39-41, route.ts:471-473)`, bad);
          } else {
            if (redis) bad.claims[key] = "none";
            push(fail(bad, `sending "${key}" fails, the claim is released and the run returns 500 (kv.ts:39-41)`), bad);
          }
        } else {
          const t = copy(s);
          if (redis) t.claims[key] = "done";
          t.runs[i].holds = null;
          t.runs[i].op++;
          t.runs[i].phase = "claim";
          push(`a run marks "${key}" done (kv.ts:43)`, t);
        }
      }
    });
    return moves;
  }

  /** sendToPrintful (printful.ts:496-545) under withLock (kv.ts:65-78). */
  function printfulMoves(s, run, i, push, fail) {
    const unique = !variant.printfulAllowsRepeatIds;
    const done = (t, result, label) => {
      t.runs[i].result = result;
      t.runs[i].pf = "unlock";
      push(label, t);
    };

    if (run.pf === "lock") {
      // printful.ts sendToPrintful: no token, no REDIS_URL, or a line that can't be mapped returns
      // before any lock or call.
      done(copy(s), "handOff", "Printful is switched off, or a line no longer maps, so nothing is sent (printful.ts sendToPrintful)");
      if (!redis && variant.printfulWithoutRedis) {
        const t = copy(s);
        t.runs[i].pf = "lookup";
        push("no REDIS_URL, so withLock just runs (kv.ts:66)", t);
      } else if (!redis) {
        // Only the hand-off move above: without Redis, Printful is off.
      } else if (s.lock === "none") {
        const t = copy(s);
        t.lock = "held";
        t.runs[i].lock = true;
        t.runs[i].pf = "lookup";
        push("a run takes the Printful lock (kv.ts:70)", t);
      } else {
        const t = copy(s);
        push(fail(t, "the Printful lock is taken, so this run returns 500 with no email to Lucas (kv.ts:71)"), t);
      }
    } else if (run.pf === "lookup" && redis && s.handedOff && !variant.noHandOffRecord) {
      // SendOptions.handedOff, asked under the lock before any Printful call.
      done(copy(s), "handOff", "the hand-off is already recorded, so nothing is sent to Printful (printful.ts sendToPrintful)");
    } else if (run.pf === "lookup") {
      const t = copy(s);
      if (s.printfulOrders > 0 && !variant.noLookup) done(t, "sent", "a run finds the order in Printful by its external id (printful.ts:527)");
      else {
        t.runs[i].pf = "create";
        push("a run finds no order in Printful (printful.ts:527)", t);
      }
      done(copy(s), "failed", "looking the order up in Printful fails (printful.ts:527, 543)");
    } else if (run.pf === "create") {
      const refused = unique && s.printfulOrders > 0;
      {
        const t = copy(s);
        if (refused) {
          t.runs[i].pf = "relookup";
          push("Printful refuses a second order with the same external id (printful.ts:530)", t);
        } else {
          t.printfulOrders++;
          if (t.toldByHand) t.orderAfterHandOff = true;
          done(t, "sent", "Printful creates the order (printful.ts:530)");
        }
      }
      {
        const t = copy(s);
        t.runs[i].pf = "relookup";
        push("creating the order fails and Printful made nothing (printful.ts:530)", t);
      }
      if (!refused) {
        const t = copy(s);
        t.printfulOrders++;
        if (t.toldByHand) t.orderAfterHandOff = true;
        t.runs[i].pf = "relookup";
        push("creating the order times out after Printful made it (printful.ts:530)", t);
      }
    } else if (run.pf === "relookup") {
      done(copy(s), s.printfulOrders > 0 ? "sent" : "failed", "a run looks the order up again after the error (printful.ts:534)");
      done(copy(s), "failed", "that look-up fails too, so the result is a failure (printful.ts:534-543)");
    } else if (run.pf === "unlock") {
      const t = copy(s);
      if (run.lock) t.lock = "none";
      t.runs[i].lock = false;
      t.runs[i].op++;
      // route.ts:166: the run reads the clock once, here, for its email and its retry decision.
      t.runs[i].inWindow = s.windowOpen;
      push(`${redis ? "the run releases the Printful lock (kv.ts:76)" : "sendToPrintful returns its result (printful.ts:525)"}, ${s.windowOpen ? "inside" : "after"} the 6-hour window (route.ts:166-167)`, t);
    }
  }

  const rules = {
    "Lucas is emailed before Stripe stops retrying": (s) => !s.acked || s.sent.alert >= 1,
    "Lucas gets one alert per order": (s) => s.sent.alert <= 1,
    "Printful gets at most one order per paid order": (s) => s.printfulOrders <= 1,
    "Stripe stops retrying only once Printful has the order or Lucas is told to place it by hand": (s) =>
      !s.acked || s.printfulOrders >= 1 || s.toldByHand || s.refundedAndDeleted,
    "Lucas is never told to place by hand an order Printful already has": (s) => !(s.toldByHand && s.printfulOrders >= 1),
    "Printful never gets an order after Lucas is told to place it by hand": (s) => !s.orderAfterHandOff,
  };
  if (order === "checkout") {
    rules["The customer gets one Stripe receipt"] = (s) => s.sent.receipt <= 1;
    rules["The customer gets at most one order email"] = (s) => s.sent.orderEmail <= 1;
    rules["An order Lucas refunded and deleted at Printful isn't made again"] = (s) => !(s.refundedAndDeleted && s.printfulOrders > 0);
    rules["Stripe stops retrying only once the customer has their order email or Lucas is told they don't"] = (s) =>
      !s.acked || s.sent.orderEmail >= 1 || s.toldNoOrderEmail;
  }
  if (order === "mpp") rules["The agent's customer gets one confirmation email"] = (s) => s.sent.confirm <= 1;

  return { init, next, rules };
}

export const covers = [
  "app/api/stripe/webhook/route.ts: POST, handlePaidCheckoutSession, fulfilUntilDone, fulfilPaidOrder, recordHandOff, ensureCustomerReceipt, emailBuyerTheirOrder, sendOwnerEmail, sendConfirmationEmail, handleMPPPaymentSucceeded",
  "app/lib/printful.ts: printfulSettings, sendToPrintful, findPrintfulOrder, printfulLockKey",
  "app/lib/paid-orders.ts: printfulFollowUp, tellsOwnerToPlaceByHand",
  "app/lib/kv.ts: runOnce, hasRunOnce, withLock",
];

export const configs = [
  { label: "checkout, Redis on", order: "checkout", redis: true },
  { label: "checkout, no Redis", order: "checkout", redis: false },
  { label: "agent (MPP), Redis on", order: "mpp", redis: true },
  { label: "agent (MPP), no Redis", order: "mpp", redis: false },
];

/** Variants: "broken" ones prove a rule can fail. */
export const variants = {
  "broken-alert-errors-ignored": { alertErrorsSwallowed: true },
  "broken-no-resend-key": { noResendKey: true },
  "broken-no-receipt-guard": { noReceiptGuard: true },
  // The agent confirmation before B5 was fixed: sent on every retry.
  "broken-confirmation-every-retry": { confirmEveryRetry: true },
  // A Printful that took repeat external ids, and no look-up before creating.
  "broken-printful-repeats": { printfulAllowsRepeatIds: true, noLookup: true },
  // A Printful failure answered with 200, so Stripe stops retrying.
  "broken-printful-failure-acked": { failureAcked: true },
  // "Retrying" remembered only after the email that says it (the first version of this branch).
  "broken-retrying-marked-after-email": { markRetryingAfterAlert: true },
  // The give-up email only after a failure (the version reviewed at 6df1c98): a run after
  // "retrying" that finds Printful switched off answers 200 with no email.
  "broken-gave-up-only-on-failure": { gaveUpOnlyOnFailure: true },
  // Printful used without Redis, as merged in #93 (P2): a "retrying" order can end with no hand-off.
  "broken-printful-without-redis": { printfulWithoutRedis: true },
  // Printful asked again on every run, as in the first version of the order email.
  "broken-fulfils-every-run": { fulfilsEveryRun: true },
  // No hand-off record: a later delivery after a "place it by hand" email makes a Printful order.
  "broken-no-hand-off-record": { noHandOffRecord: true },
};
