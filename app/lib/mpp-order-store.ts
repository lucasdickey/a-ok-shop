import Redis from 'ioredis';
import type { MPPOrder } from '@/app/types/mpp';
import { errorForLog } from '@/app/lib/log-safe';

/**
 * MPP Order Store
 *
 * Persists MPP orders to Redis for tracking fulfillment
 */

let redis: Redis | null = null;

/** The longest an agent waits for one read or save here; after that it counts as failed. */
const ANSWER_WITHIN_MS = 1000;

function getRedisClient(): Redis | null {
  if (!redis && process.env.REDIS_URL) {
    redis = new Redis(process.env.REDIS_URL, { commandTimeout: ANSWER_WITHIN_MS });
  }
  return redis;
}

// Re-export MPPOrder for convenience
export type { MPPOrder };

/**
 * Save an MPP order to Redis
 */
export async function saveOrder(order: MPPOrder): Promise<void> {
  const redisClient = getRedisClient();
  if (!redisClient) {
    console.warn('[MPP] Redis not configured, order not persisted:', order.orderId);
    return;
  }

  try {
    const key = `mpp:order:${order.orderId}`;
    await redisClient.setex(
      key,
      60 * 60 * 24 * 30, // 30 days TTL
      JSON.stringify(order)
    );
    console.log('[MPP] Order saved:', order.orderId);
  } catch (error) {
    // Only the message and stack: a Redis error can carry the command, which holds the whole order.
    console.error('[MPP] Error saving order:', order.orderId, errorForLog(error));
    throw error;
  }
}

/**
 * Read a saved MPP order. Returns null when Redis isn't configured, the order isn't there, or
 * Redis doesn't answer in time. So null never means "not paid": only Stripe can say that
 * (findStripePayment in app/lib/mpp-payment-verifier.ts, and Stripe's own repeat check).
 */
export async function getOrder(orderId: string): Promise<MPPOrder | null> {
  const redisClient = getRedisClient();
  if (!redisClient) return null;

  try {
    const raw = await redisClient.get(`mpp:order:${orderId}`);
    return raw ? (JSON.parse(raw) as MPPOrder) : null;
  } catch (error) {
    console.error('[MPP] Error reading order:', orderId, errorForLog(error));
    return null;
  }
}
