import { z } from "zod";

/**
 * The account is resolved from the daemon environment and Sail's login store on
 * every refresh, so the stored input must not carry a credential or a snapshot.
 */
export const sailUsageInput = z.object({}).strict();

export type SailUsageInput = z.infer<typeof sailUsageInput>;
