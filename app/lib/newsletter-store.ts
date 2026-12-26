import Redis from "ioredis";
import type { SignupSource } from "@/app/lib/newsletter";

/*
 * Mailing-list records in Redis (REDIS_URL), one hash per address, plus a list of who is
 * subscribed now. Without Redis it keeps records in memory, for local development only;
 * the API routes refuse to run that way in production.
 */

export type ContactRecord = {
  email: string;
  status: "subscribed" | "unsubscribed";
  /** When they agreed (ISO time). For Stripe, when the checkout opened. */
  consented_at?: string;
  source?: SignupSource;
  /** The page they signed up on. */
  page?: string;
  /** The exact words they agreed to, and which version of them. */
  consent_text?: string;
  consent_version?: string;
  /** For Stripe opt-ins, the Checkout Session that recorded it. */
  evidence?: string;
  unsubscribed_at?: string;
  updated_at: string;
};

export type ConsentInput = {
  email: string;
  source: SignupSource;
  page: string;
  consentText: string;
  consentVersion: string;
  consentedAt: Date;
  evidence?: string;
};

export type ConsentResult = "subscribed" | "already_subscribed" | "kept_opt_out";

/**
 * Where this deploy keeps its list. The live site uses "newsletter"; preview and local builds get their
 * own prefix, because Vercel gives preview builds the same REDIS_URL as the live site, and a sign-up
 * made while testing a preview must never land on the real list.
 */
export function listPrefix(): string {
  const env = process.env.VERCEL_ENV || (process.env.NODE_ENV === "production" ? "production" : "development");
  return env === "production" ? "newsletter" : `newsletter:${env}`;
}

const contactKey = (email: string) => `${listPrefix()}:contact:${email}`;
const subscribedKey = () => `${listPrefix()}:subscribed`; // sorted set: email → consent time (ms)

let redis: Redis | null = null;
function getRedis(): Redis | null {
  if (!process.env.REDIS_URL) return null;
  redis ??= new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: 3, lazyConnect: true });
  return redis;
}

const memory = new Map<string, ContactRecord>();

async function read(email: string): Promise<ContactRecord | null> {
  const client = getRedis();
  if (!client) return memory.get(email) ?? null;
  const fields = await client.hgetall(contactKey(email));
  return fields.email ? (fields as unknown as ContactRecord) : null;
}

async function write(record: ContactRecord, removeFields: string[] = []): Promise<void> {
  const client = getRedis();
  if (!client) {
    const next = { ...record } as Record<string, unknown>;
    for (const field of removeFields) delete next[field];
    memory.set(record.email, next as ContactRecord);
    return;
  }
  const fields = Object.fromEntries(
    Object.entries(record).filter((entry): entry is [string, string] => typeof entry[1] === "string")
  );
  const multi = client.multi().hset(contactKey(record.email), fields);
  if (removeFields.length > 0) multi.hdel(contactKey(record.email), ...removeFields);
  if (record.status === "subscribed") {
    multi.zadd(subscribedKey(), Date.parse(record.consented_at ?? record.updated_at), record.email);
  } else {
    multi.zrem(subscribedKey(), record.email);
  }
  const results = (await multi.exec()) ?? [];
  const failed = results.find(([error]) => error);
  if (failed) throw failed[0];
}

/**
 * Adds someone who agreed. A second sign-up keeps the first record. An unsubscribe holds against
 * everything but the person: not the site's form, since anyone can type any address into it, and not
 * Stripe checkout's box, since Stripe may show it already ticked. `fromTheirLink` is for a request that
 * carried the token of their own unsubscribe link, which only our emails to that address hold.
 */
export async function recordConsent(input: ConsentInput, { fromTheirLink = false } = {}): Promise<ConsentResult> {
  const existing = await read(input.email);
  if (existing?.status === "subscribed") return "already_subscribed";
  if (existing?.status === "unsubscribed" && !fromTheirLink) return "kept_opt_out";

  await write(
    {
      email: input.email,
      status: "subscribed",
      consented_at: input.consentedAt.toISOString(),
      source: input.source,
      page: input.page,
      consent_text: input.consentText,
      consent_version: input.consentVersion,
      ...(input.evidence ? { evidence: input.evidence } : {}),
      updated_at: new Date().toISOString(),
    },
    // A fresh consent replaces any old evidence, and the unsubscribe it undoes.
    input.evidence ? ["unsubscribed_at"] : ["evidence", "unsubscribed_at"]
  );
  return "subscribed";
}

/** Takes someone off. Kept as an unsubscribed record so nobody else can add them back. */
export async function recordUnsubscribe(email: string, at: Date = new Date()): Promise<void> {
  const existing = await read(email);
  await write({
    ...(existing ?? { email }),
    email,
    status: "unsubscribed",
    unsubscribed_at: at.toISOString(),
    updated_at: at.toISOString(),
  });
}

/** Everyone subscribed now, oldest first. */
export async function listSubscribers(): Promise<ContactRecord[]> {
  const client = getRedis();
  if (!client) {
    return Array.from(memory.values())
      .filter((record) => record.status === "subscribed")
      .sort((a, b) => Date.parse(a.consented_at ?? "") - Date.parse(b.consented_at ?? ""));
  }
  const emails = await client.zrange(subscribedKey(), 0, -1);
  if (emails.length === 0) return [];
  const pipeline = client.pipeline();
  for (const email of emails) pipeline.hgetall(contactKey(email));
  const results = (await pipeline.exec()) ?? [];
  return results
    .map(([, fields]) => fields as unknown as ContactRecord)
    .filter((record) => record?.status === "subscribed");
}

/** The in-memory fallback loses everything on restart, so production needs Redis. */
export function newsletterStorageAvailable(): boolean {
  return process.env.NODE_ENV !== "production" || Boolean(process.env.REDIS_URL);
}
