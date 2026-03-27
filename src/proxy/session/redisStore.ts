/**
 * Redis session store for multi-instance proxy deployment.
 * 
 * Provides distributed session storage with TTL support.
 * Falls back to in-memory + file storage if Redis unavailable.
 */

import { createClient, RedisClientType } from 'redis';

let redisClient: RedisClientType | null = null;
let isConnected = false;

const SESSION_TTL_SECONDS = 86400; // 24 hours

export async function getRedisClient(): Promise<RedisClientType | null> {
  if (redisClient) return redisClient;
  
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl) {
    console.log('[Redis] No REDIS_URL configured, using file-based storage');
    return null;
  }

  try {
    redisClient = createClient({
      url: redisUrl,
      socket: {
        reconnectStrategy: (retries) => Math.min(retries * 100, 3000),
      },
    });

    redisClient.on('error', (err) => {
      console.error('[Redis] Client error:', err.message);
      isConnected = false;
    });

    redisClient.on('connect', () => {
      console.log('[Redis] Connected');
      isConnected = true;
    });

    redisClient.on('disconnect', () => {
      console.log('[Redis] Disconnected');
      isConnected = false;
    });

    await redisClient.connect();
    return redisClient;
  } catch (error) {
    console.error('[Redis] Failed to connect:', error);
    return null;
  }
}

export async function isRedisAvailable(): Promise<boolean> {
  const client = await getRedisClient();
  if (!client) return false;
  try {
    await client.ping();
    return true;
  } catch {
    return false;
  }
}

export async function lookupSessionFromRedis(key: string): Promise<any | null> {
  const client = await getRedisClient();
  if (!client) return null;

  try {
    const data = await client.get(`session:${key}`);
    if (data) {
      console.log(`[Redis] Session found: ${key.slice(0, 8)}...`);
      return JSON.parse(data);
    }
    return null;
  } catch (error) {
    console.error('[Redis] Lookup error:', error);
    return null;
  }
}

export async function storeSessionToRedis(
  key: string, 
  session: any, 
  ttlSeconds = SESSION_TTL_SECONDS
): Promise<boolean> {
  const client = await getRedisClient();
  if (!client) return false;

  try {
    // Add metadata
    const sessionWithMeta = {
      ...session,
      storedAt: Date.now(),
      ttl: ttlSeconds,
    };

    await client.setEx(`session:${key}`, ttlSeconds, JSON.stringify(sessionWithMeta));
    console.log(`[Redis] Session stored: ${key.slice(0, 8)}... (TTL: ${ttlSeconds}s)`);
    return true;
  } catch (error) {
    console.error('[Redis] Store error:', error);
    return false;
  }
}

export async function deleteSessionFromRedis(key: string): Promise<boolean> {
  const client = await getRedisClient();
  if (!client) return false;

  try {
    await client.del(`session:${key}`);
    console.log(`[Redis] Session deleted: ${key.slice(0, 8)}...`);
    return true;
  } catch (error) {
    console.error('[Redis] Delete error:', error);
    return false;
  }
}

export async function getSessionTTL(key: string): Promise<number> {
  const client = await getRedisClient();
  if (!client) return -1;

  try {
    const ttl = await client.ttl(`session:${key}`);
    return ttl;
  } catch {
    return -1;
  }
}

// Graceful shutdown
export async function closeRedisConnection(): Promise<void> {
  if (redisClient) {
    await redisClient.quit();
    redisClient = null;
    isConnected = false;
  }
}

// Handle process termination
process.on('SIGTERM', closeRedisConnection);
process.on('SIGINT', closeRedisConnection);
