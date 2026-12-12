// Prints one number: the business days to allow for placing an order to Europe with Printful, 0 once
// automatic Printful orders are fully on for every piece that may ship there, otherwise the
// hand-placing wait (europePlacingDays in app/lib/placing-days.ts). next.config.js runs it when the
// site is built and puts the figure in the site's code (europePlacingBusinessDays in app/lib/placing.ts).
// Prints nothing else, and never a setting's value.
import { europePlacingDays } from "@/app/lib/placing-days";

console.log(String(europePlacingDays()));
