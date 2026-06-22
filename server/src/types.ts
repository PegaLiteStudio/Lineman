import { WebSocket } from 'ws';
import { IncomingMessage, ServerResponse } from 'http';

// ─── WebSocket message protocol ───────────────────────────────────────────────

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

export type InboundMessage  = RegisterMessage | ResponseMessage;
export type OutboundMessage = RegisteredMessage | RequestMessage | ErrorMessage;

// ─── Internal types ───────────────────────────────────────────────────────────

export interface TunnelEntry {
  ws: WebSocket;
  subdomain: string;
  ip: string;
  connectedAt: Date;
  requestCount: number;
  missedPings: number;
  heartbeatTimer?: ReturnType<typeof setInterval>;
}

export interface PendingRequest {
  res: ServerResponse;
  timer: ReturnType<typeof setTimeout>;
  subdomain: string;
}
