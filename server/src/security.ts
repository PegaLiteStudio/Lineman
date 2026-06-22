import { createHash, timingSafeEqual } from 'crypto';
import { config } from './config';

// ─── Token verification ───────────────────────────────────────────────────────

/**
 * Constant-time token comparison to prevent timing attacks.
 * Both strings are SHA-256 hashed first so buffers are always the same length.
 */
export function verifyToken(provided: string): boolean {
  try {
    const a = createHash('sha256').update(provided).digest();
    const b = createHash('sha256').update(config.TUNNEL_SECRET).digest();
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

// ─── Subdomain validation ─────────────────────────────────────────────────────

const VALID_SUBDOMAIN = /^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$|^[a-z0-9]$/;

const RESERVED_SUBDOMAINS = new Set([
  'www', 'mail', 'smtp', 'ftp', 'api', 'admin', 'root',
  'tunnel', 'static', 'cdn', 'ns1', 'ns2', 'dev', 'staging',
]);

export function validateSubdomain(raw: string): { valid: boolean; subdomain: string; reason?: string } {
  const subdomain = raw.toLowerCase().trim();

  if (!VALID_SUBDOMAIN.test(subdomain)) {
    return { valid: false, subdomain, reason: 'Only lowercase letters, digits, and hyphens allowed (max 63 chars)' };
  }
  if (RESERVED_SUBDOMAINS.has(subdomain)) {
    return { valid: false, subdomain, reason: `"${subdomain}" is a reserved subdomain` };
  }

  return { valid: true, subdomain };
}

// ─── Rate limiter ─────────────────────────────────────────────────────────────

interface RateLimitEntry {
  count: number;
  lockedUntil: number;
}

const LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes
const authFailures = new Map<string, RateLimitEntry>();

/** Returns true if the IP is currently locked out. */
export function isRateLimited(ip: string): boolean {
  const entry = authFailures.get(ip);
  if (!entry) return false;

  if (Date.now() < entry.lockedUntil) return true;

  // Lockout expired — reset
  authFailures.delete(ip);
  return false;
}

/** Record a failed auth attempt for an IP. Returns remaining attempts before lockout. */
export function recordFailedAuth(ip: string): number {
  const entry = authFailures.get(ip) ?? { count: 0, lockedUntil: 0 };
  entry.count++;

  const remaining = config.MAX_FAILED_AUTHS_PER_IP - entry.count;
  if (remaining <= 0) {
    entry.lockedUntil = Date.now() + LOCKOUT_DURATION_MS;
    console.warn(`[SECURITY] IP ${ip} locked out for ${LOCKOUT_DURATION_MS / 60000} minutes`);
  }

  authFailures.set(ip, entry);
  return Math.max(0, remaining);
}

/** Clear auth failure record after a successful auth. */
export function clearFailedAuths(ip: string): void {
  authFailures.delete(ip);
}
