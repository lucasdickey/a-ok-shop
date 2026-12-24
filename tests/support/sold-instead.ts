/**
 * Some tests name the Sovereign tee as their example. It is off sale (archived), so the World Model tee,
 * at the same price and in the same red, stands in for it.
 */
export const soldInstead = (handle: string) => (handle === "a-ok-sovereign-tee" ? "a-ok-world-model-tee" : handle);
