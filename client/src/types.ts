// ─── WebSocket message protocol (shared with server) ─────────────────────────

export interface RegisterMessage {
  type: 'register';
  subdomain: string;
  token: string;
}

export interface RegisteredMessage {
  type: 'registered';
  url: string;
  subdomain: string;
}

export interface RequestMessage {
  type: 'request';
  id: string;
  method: string;
  path: string;
  headers: Record<string, string | string[]>;
  body: string; // base64
}

export interface ResponseMessage {
  type: 'response';
  id: string;
  status: number;
  headers: Record<string, string | string[]>;
  body: string; // base64
}

export interface ErrorMessage {
  type: 'error';
  message: string;
}

export type ServerMessage = RegisteredMessage | RequestMessage | ErrorMessage;

// ─── CLI config ───────────────────────────────────────────────────────────────

export interface TunnelOptions {
  port: number;
  subdomain: string;
  token: string;
  serverHost: string;
}

export interface SavedConfig {
  token?: string;
  serverHost?: string;
}
