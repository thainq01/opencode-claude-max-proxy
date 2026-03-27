/**
 * Session cache management.
 *
 * Manages in-memory LRU caches for session and fingerprint lookups,
 * coordinates with the shared file store for cross-proxy session resume.
 */

import { LRUMap } from "../../utils/lruMap"
import { lookupSharedSession, storeSharedSession, clearSharedSessions, evictSharedSession } from "../sessionStore"
import { getConversationFingerprint } from "./fingerprint"
import {
  computeLineageHash,
  computeMessageHashes,
  verifyLineage,
  type SessionState,
  type LineageResult,
} from "./lineage"
import {
  lookupSessionFromRedis,
  storeSessionToRedis,
  deleteSessionFromRedis,
} from "./redisStore"

// --- Cache setup ---

const DEFAULT_MAX_SESSIONS = 1000

export function getMaxSessionsLimit(): number {
  const raw = process.env.CLAUDE_PROXY_MAX_SESSIONS
  if (!raw) return DEFAULT_MAX_SESSIONS

  const parsed = Number.parseInt(raw, 10)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    console.warn(`[PROXY] Invalid CLAUDE_PROXY_MAX_SESSIONS value "${raw}"; using default ${DEFAULT_MAX_SESSIONS}`)
    return DEFAULT_MAX_SESSIONS
  }

  return parsed
}

function removeFingerprintEntriesByClaudeSessionId(claudeSessionId: string): void {
  for (const [key, state] of fingerprintCache.entries()) {
    if (state.claudeSessionId === claudeSessionId) {
      fingerprintCache.delete(key)
    }
  }
}

function removeSessionEntriesByClaudeSessionId(claudeSessionId: string): void {
  for (const [key, state] of sessionCache.entries()) {
    if (state.claudeSessionId === claudeSessionId) {
      sessionCache.delete(key)
    }
  }
}

function createSessionCache(maxSize: number) {
  return new LRUMap<string, SessionState>(maxSize, (_key, evictedState) => {
    removeFingerprintEntriesByClaudeSessionId(evictedState.claudeSessionId)
  })
}

function createFingerprintCache(maxSize: number) {
  return new LRUMap<string, SessionState>(maxSize, (_key, evictedState) => {
    removeSessionEntriesByClaudeSessionId(evictedState.claudeSessionId)
  })
}

// Read limit once at module load — no hot-reload in createProxyServer to avoid
// silently dropping all sessions mid-operation. clearSessionCache() re-reads the
// env var so tests can override the limit.
let activeMaxSessions = getMaxSessionsLimit()
let sessionCache = createSessionCache(activeMaxSessions)
let fingerprintCache = createFingerprintCache(activeMaxSessions)

/** Clear all session caches (used in tests).
 *  Re-reads CLAUDE_PROXY_MAX_SESSIONS so tests can override the limit. */
export function clearSessionCache() {
  const configuredLimit = getMaxSessionsLimit()
  if (configuredLimit !== activeMaxSessions) {
    activeMaxSessions = configuredLimit
    sessionCache = createSessionCache(activeMaxSessions)
    fingerprintCache = createFingerprintCache(activeMaxSessions)
  } else {
    sessionCache.clear()
    fingerprintCache.clear()
  }
  // Also clear shared file store
  try { clearSharedSessions() } catch {}
}

/** Evict a stale session from all caches and stores.
 *  Used when a resume/undo fails because the upstream Claude session is gone. */
export async function evictSession(
  sessionId: string | undefined,
  workingDirectory?: string,
  messages?: Array<{ role: string; content: any }>
): Promise<void> {
  if (sessionId) {
    const cached = sessionCache.get(sessionId)
    if (cached) {
      removeFingerprintEntriesByClaudeSessionId(cached.claudeSessionId)
      sessionCache.delete(sessionId)
    }
    await deleteSessionFromRedis(sessionId)
    try { evictSharedSession(sessionId) } catch {}
  }
  if (messages) {
    const fp = getConversationFingerprint(messages, workingDirectory)
    if (fp) {
      const cached = fingerprintCache.get(fp)
      if (cached) {
        removeSessionEntriesByClaudeSessionId(cached.claudeSessionId)
        fingerprintCache.delete(fp)
      }
      await deleteSessionFromRedis(fp)
      try { evictSharedSession(fp) } catch {}
    }
  }
}

// --- Session operations ---

/** Refresh lastAccess on a verified session so LRU eviction reflects actual usage */
function touchSession(state: SessionState): SessionState {
  state.lastAccess = Date.now()
  return state
}

/** Look up a cached session by header or fingerprint.
 *  Tries Redis first (for multi-instance), then local cache, then file store.
 *  Returns a LineageResult that classifies the mutation and includes the
 *  session state needed for the correct SDK action. */
export async function lookupSession(
  sessionId: string | undefined,
  messages: Array<{ role: string; content: any }>,
  workingDirectory?: string
): Promise<LineageResult> {
  const key = sessionId || getConversationFingerprint(messages, workingDirectory)
  
  if (!key) {
    return { type: "diverged" }
  }

  // 1. Try local memory cache first (fastest)
  const localCache = sessionId ? sessionCache : fingerprintCache
  const cached = localCache.get(key)
  if (cached) {
    const result = verifyLineage(cached, messages, key, localCache)
    if (result.type === "continuation" || result.type === "compaction") {
      touchSession(result.session)
    }
    return result
  }

  // 2. Try Redis (for cross-instance sharing)
  const redisSession = await lookupSessionFromRedis(key)
  if (redisSession) {
    const state: SessionState = {
      claudeSessionId: redisSession.claudeSessionId,
      lastAccess: Date.now(),
      messageCount: redisSession.messageCount || 0,
      lineageHash: redisSession.lineageHash || "",
      messageHashes: redisSession.messageHashes,
      sdkMessageUuids: redisSession.sdkMessageUuids,
    }
    const result = verifyLineage(state, messages, key, localCache)
    if (result.type === "continuation" || result.type === "compaction") {
      localCache.set(key, state)
    }
    return result
  }

  // 3. Fall back to file store (legacy/compatibility)
  const shared = lookupSharedSession(key)
  if (shared) {
    const state: SessionState = {
      claudeSessionId: shared.claudeSessionId,
      lastAccess: Date.now(),
      messageCount: shared.messageCount || 0,
      lineageHash: shared.lineageHash || "",
      messageHashes: shared.messageHashes,
      sdkMessageUuids: shared.sdkMessageUuids,
    }
    const result = verifyLineage(state, messages, key, localCache)
    if (result.type === "continuation" || result.type === "compaction") {
      localCache.set(key, state)
    }
    return result
  }

  return { type: "diverged" }
}

/** Store a session mapping with lineage hash and SDK UUIDs for divergence detection.
 *  Stores to: 1) Local cache, 2) Redis (if available), 3) File store (fallback)
 *  @param sdkMessageUuids — per-message SDK assistant UUIDs (null for user messages).
 *    If provided, merged with any previously stored UUIDs to build a complete map. */
export async function storeSession(
  sessionId: string | undefined,
  messages: Array<{ role: string; content: any }>,
  claudeSessionId: string,
  workingDirectory?: string,
  sdkMessageUuids?: Array<string | null>
) {
  if (!claudeSessionId) return
  const lineageHash = computeLineageHash(messages)
  const messageHashes = computeMessageHashes(messages)
  const state: SessionState = {
    claudeSessionId,
    lastAccess: Date.now(),
    messageCount: messages?.length || 0,
    lineageHash,
    messageHashes,
    sdkMessageUuids,
  }
  
  // In-memory cache
  const fp = getConversationFingerprint(messages, workingDirectory)
  if (sessionId) sessionCache.set(sessionId, state)
  if (fp) fingerprintCache.set(fp, state)
  
  // Redis (primary for multi-instance)
  const key = sessionId || fp
  if (key) {
    await storeSessionToRedis(key, state)
  }
  
  // Shared file store (legacy fallback)
  if (key) {
    storeSharedSession(key, claudeSessionId, state.messageCount, lineageHash, messageHashes, sdkMessageUuids)
  }
}
