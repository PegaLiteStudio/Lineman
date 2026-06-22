import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import os from 'os';
import type { SavedConfig } from '../types';

// Load env in priority order (later calls don't overwrite already-set vars):
// 1. User's personal override: ~/.lineman/.env
// 2. Package defaults: <pkg>/.env (next to package.json, i.e. two dirs up from dist/lib/)
dotenv.config({ path: path.join(os.homedir(), '.lineman', '.env') });
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

/** Server host read from env — set LINEMAN_SERVER_HOST in .env to override */
export const DEFAULT_SERVER_HOST: string =
  process.env['LINEMAN_SERVER_HOST'] ?? 'tunnel.pegalite.com';

// ─── Persistent config (token, etc.) ─────────────────────────────────────────

const CONFIG_DIR  = path.join(os.homedir(), '.lineman');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');

export function loadConfig(): SavedConfig {
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8')) as SavedConfig;
    }
  } catch { /* corrupt config — ignore and start fresh */ }
  return {};
}

export function saveConfig(data: SavedConfig): void {
  try {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(data, null, 2), 'utf-8');
  } catch (err) {
    console.warn(`Warning: Could not save config to ${CONFIG_FILE}: ${(err as Error).message}`);
  }
}

export { CONFIG_FILE };
