import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(__dirname, '../.env') });

function getEnv(key: string, fallback?: string): string {
  const val = process.env[key] ?? fallback;
  if (val === undefined) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return val;
}

function getEnvInt(key: string, fallback: number): number {
  const raw = process.env[key];
  if (!raw) return fallback;
  const n = parseInt(raw, 10);
  if (isNaN(n)) throw new Error(`Environment variable ${key} must be an integer, got: "${raw}"`);
  return n;
}

export const config = {
  /** Shared secret clients must present to register a tunnel */
  TUNNEL_SECRET: getEnv('TUNNEL_SECRET'),

  /** Port this server listens on (nginx proxies to this) */
  PORT: getEnvInt('PORT', 3001),

  /** Wildcard domain for tunnels, e.g. demo.dev.pegalite.com */
  BASE_DOMAIN: getEnv('BASE_DOMAIN', 'dev.pegalite.com'),

  /** Hostname clients connect to for the WebSocket control channel */
  CONTROL_HOST: getEnv('CONTROL_HOST', 'tunnel.pegalite.com'),

  /** Maximum simultaneous tunnel connections */
  MAX_TUNNELS: getEnvInt('MAX_TUNNELS', 50),

  /** Milliseconds before a proxied request is killed with 504 */
  REQUEST_TIMEOUT_MS: getEnvInt('REQUEST_TIMEOUT_MS', 30_000),

  /** Maximum allowed request body in bytes (default 10 MB) */
  MAX_BODY_SIZE_BYTES: getEnvInt('MAX_BODY_SIZE_BYTES', 10 * 1024 * 1024),

  /** How often to send WebSocket ping frames to detect dead clients */
  HEARTBEAT_INTERVAL_MS: getEnvInt('HEARTBEAT_INTERVAL_MS', 30_000),

  /** Failed auth attempts allowed per IP before lockout */
  MAX_FAILED_AUTHS_PER_IP: getEnvInt('MAX_FAILED_AUTHS_PER_IP', 5),
} as const;
