// Prints five lines in the build log: whether automatic Printful orders are fully on, and if not, the
// names of the settings they still need (never a value); then whether the print-files key works and
// when it ends, from one read-only request to GitHub (checkArchiveKey in app/lib/archive-file.ts,
// at most a few seconds; never the key); then whether the owner's order emails are set up (names only);
// then whether Resend accepts the email key, from one read-only request that sends no email
// (checkResendKey in app/lib/resend-key.ts); then whether the daily reminder of waiting orders is set up
// (names only). Run before `next build` (package.json); it never fails the build: any error prints a line
// saying the check couldn't run.
import { automaticOrdersLine } from "@/app/lib/placing-days";
import { archiveKeyEnds, archiveKeyLine, checkArchiveKey } from "@/app/lib/archive-file";
import { ownerEmailLine } from "@/app/lib/paid-orders";
import { checkResendKey, resendKeyLine } from "@/app/lib/resend-key";
import { waitingOrdersLine } from "@/app/lib/waiting-orders";

// Neither throws, and they run side by side, so the build waits a few seconds at most.
// Automatic orders count on the key too (printFilesKeyWorks in app/lib/placing-days.ts).
const [archiveKey, emailKey] = await Promise.all([checkArchiveKey(), checkResendKey()]);
process.env.AOK_PRINT_FILES_KEY_ENDS = archiveKeyEnds(archiveKey);

try {
  console.log(automaticOrdersLine());
} catch {
  console.log("Automatic Printful orders: couldn't check at build time.");
}

try {
  console.log(archiveKeyLine(archiveKey));
} catch {
  console.log("Print-files key (PRINT_FILES_GITHUB_TOKEN): couldn't check at build time.");
}

try {
  console.log(ownerEmailLine());
} catch {
  console.log("Owner order emails: couldn't check at build time.");
}

try {
  console.log(resendKeyLine(emailKey));
} catch {
  console.log("Email key (RESEND_API_KEY): couldn't check at build time.");
}

try {
  console.log(waitingOrdersLine());
} catch {
  console.log("Daily reminder of waiting orders: couldn't check at build time.");
}
