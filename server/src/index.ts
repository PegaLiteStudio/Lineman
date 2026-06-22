import http from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import { config } from './config';
import { TunnelManager } from './tunnelManager';
import { verifyToken, validateSubdomain, isRateLimited, recordFailedAuth, clearFailedAuths } from './security';
import type { InboundMessage, ResponseMessage } from './types';

const manager = new TunnelManager();

// ─── HTTP server ──────────────────────────────────────────────────────────────
// Handles proxied browser requests from nginx for *.BASE_DOMAIN

const server = http.createServer((req, res) => {
  const host = (req.headers['host'] ?? '').split(':')[0].toLowerCase();
  const { BASE_DOMAIN, CONTROL_HOST } = config;

  // Not a tunnel subdomain — return health check
  if (host === BASE_DOMAIN || host === CONTROL_HOST || !host.endsWith(`.${BASE_DOMAIN}`)) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', ...manager.getStats() }));
    return;
  }

  // Extract subdomain: "demo.dev.pegalite.com" → "demo"
  const subdomain = host.slice(0, host.length - BASE_DOMAIN.length - 1);
  const entry = manager.get(subdomain);

  if (!entry) {
    res.writeHead(502, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(noTunnelPage(subdomain, BASE_DOMAIN));
    return;
  }

  manager.forward(entry, req, res);
});

// ─── WebSocket server ─────────────────────────────────────────────────────────
// CLI clients connect to wss://CONTROL_HOST/connect to register a tunnel

const wss = new WebSocketServer({ server, path: '/connect' });

wss.on('connection', (ws: WebSocket, req: http.IncomingMessage) => {
  const ip = (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0].trim()
    ?? req.socket.remoteAddress
    ?? 'unknown';

  // Rate limit check before we even read their message
  if (isRateLimited(ip)) {
    send(ws, { type: 'error', message: 'Too many failed attempts — try again in 15 minutes' });
    ws.close(1008, 'rate_limited');
    return;
  }

  let registeredSubdomain: string | null = null;

  ws.on('pong', () => {
    if (registeredSubdomain) manager.onPong(registeredSubdomain);
  });

  ws.on('message', (data: Buffer) => {
    let msg: InboundMessage;
    try {
      msg = JSON.parse(data.toString()) as InboundMessage;
    } catch {
      send(ws, { type: 'error', message: 'Invalid JSON' });
      return;
    }

    if (msg.type === 'register') {
      handleRegister(ws, ip, msg.token, msg.subdomain).then((subdomain) => {
        registeredSubdomain = subdomain;
      });
    } else if (msg.type === 'response') {
      manager.handleResponse(msg as ResponseMessage);
    }
  });

  ws.on('close', () => {
    if (registeredSubdomain) {
      manager.remove(registeredSubdomain);
      console.log(`[TUNNEL] - Closed: ${registeredSubdomain}.${config.BASE_DOMAIN}`);
    }
  });

  ws.on('error', (err) => {
    console.error(`[WS] ${ip}: ${err.message}`);
  });
});

// ─── Register handler ─────────────────────────────────────────────────────────

async function handleRegister(
  ws: WebSocket,
  ip: string,
  rawToken: string,
  rawSubdomain: string,
): Promise<string | null> {

  // Auth
  if (!verifyToken(rawToken)) {
    const remaining = recordFailedAuth(ip);
    send(ws, { type: 'error', message: `Invalid token (${remaining} attempts remaining)` });
    if (remaining === 0) ws.close(1008, 'rate_limited');
    return null;
  }
  clearFailedAuths(ip);

  // Subdomain validation
  const { valid, subdomain, reason } = validateSubdomain(rawSubdomain ?? '');
  if (!valid) {
    send(ws, { type: 'error', message: reason! });
    return null;
  }

  // Capacity check
  if (manager.size >= config.MAX_TUNNELS) {
    send(ws, { type: 'error', message: 'Server is at tunnel capacity, try again later' });
    return null;
  }

  // Uniqueness
  if (manager.has(subdomain)) {
    send(ws, { type: 'error', message: `Subdomain "${subdomain}" is already in use` });
    return null;
  }

  // Register
  manager.register(subdomain, ws, ip);
  const url = `https://${subdomain}.${config.BASE_DOMAIN}`;
  send(ws, { type: 'registered', url, subdomain });
  console.log(`[TUNNEL] + Registered: ${url} (ip: ${ip})`);

  return subdomain;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function send(ws: WebSocket, msg: object): void {
  try { ws.send(JSON.stringify(msg)); } catch { /* client gone */ }
}

function noTunnelPage(subdomain: string, baseDomain: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>No Tunnel — Lineman</title>
  <style>
    *{box-sizing:border-box;margin:0;padding:0}
    body{font-family:system-ui,sans-serif;background:#0f0f10;color:#e0e0e0;
         display:flex;align-items:center;justify-content:center;min-height:100vh}
    .card{text-align:center;padding:3rem 4rem;border:1px solid #2d2d2d;border-radius:16px;background:#161618}
    h1{font-size:2.5rem;color:#f87171;margin-bottom:.5rem}
    p{color:#9ca3af;margin:.5rem 0}
    code{background:#1f2937;padding:2px 8px;border-radius:4px;color:#34d399;font-size:.9rem}
  </style>
</head>
<body>
  <div class="card">
    <h1>⚡ No Tunnel</h1>
    <p>No active tunnel for <code>${subdomain}.${baseDomain}</code></p>
    <p>Run: <code>lineman --port 3000 --subdomain ${subdomain}</code></p>
  </div>
</body>
</html>`;
}

// ─── Start ────────────────────────────────────────────────────────────────────

server.listen(config.PORT, () => {
  console.log([
    '',
    '  ██╗     ██╗███╗   ██╗███████╗███╗   ███╗ █████╗ ███╗   ██╗',
    '  ██║     ██║████╗  ██║██╔════╝████╗ ████║██╔══██╗████╗  ██║',
    '  ██║     ██║██╔██╗ ██║█████╗  ██╔████╔██║███████║██╔██╗ ██║',
    '  ██║     ██║██║╚██╗██║██╔══╝  ██║╚██╔╝██║██╔══██║██║╚██╗██║',
    '  ███████╗██║██║ ╚████║███████╗██║ ╚═╝ ██║██║  ██║██║ ╚████║',
    '  ╚══════╝╚═╝╚═╝  ╚═══╝╚══════╝╚═╝     ╚═╝╚═╝  ╚═╝╚═╝  ╚═══╝',
    '',
    `  Listening on port    : ${config.PORT}`,
    `  Tunnel domain        : *.${config.BASE_DOMAIN}`,
    `  Control endpoint     : wss://${config.CONTROL_HOST}/connect`,
    `  Max tunnels          : ${config.MAX_TUNNELS}`,
    '',
  ].join('\n'));
});
