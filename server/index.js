'use strict';

require('dotenv').config();
const http = require('http');
const { WebSocketServer } = require('ws');
const tunnelManager = require('./tunnelManager');
const config = require('./config');

const PORT = config.PORT;
const BASE_DOMAIN = config.BASE_DOMAIN;
const CONTROL_HOST = `tunnel.${BASE_DOMAIN}`;

// ─── HTTP Server ──────────────────────────────────────────────────────────────
// Handles two types of traffic:
//   1. Browser requests to *.dev.pegalite.com  → proxy through active tunnel
//   2. Everything else (health check, etc.)
const server = http.createServer((req, res) => {
  const host = (req.headers['host'] || '').split(':')[0]; // strip port

  // Health check / root
  if (host === BASE_DOMAIN || host === CONTROL_HOST || !host.endsWith(BASE_DOMAIN)) {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('Lineman Tunnel Server\n');
    return;
  }

  // Extract subdomain: e.g. "demo.dev.pegalite.com" → "demo"
  const subdomain = host.slice(0, host.length - BASE_DOMAIN.length - 1);

  const tunnel = tunnelManager.getTunnel(subdomain);
  if (!tunnel) {
    res.writeHead(502, { 'Content-Type': 'text/html' });
    res.end(`
      <!DOCTYPE html>
      <html>
        <head><title>No Tunnel — Lineman</title>
          <style>
            body { font-family: system-ui, sans-serif; display: flex; align-items: center;
                   justify-content: center; height: 100vh; margin: 0; background: #0f0f10; color: #e0e0e0; }
            .box { text-align: center; }
            h1 { font-size: 3rem; color: #f87171; margin-bottom: 0.5rem; }
            p { color: #9ca3af; }
            code { background: #1f2937; padding: 2px 8px; border-radius: 4px; color: #34d399; }
          </style>
        </head>
        <body>
          <div class="box">
            <h1>⚡ No Tunnel</h1>
            <p>No active tunnel for <code>${subdomain}</code></p>
            <p>Run: <code>lineman --port 3000 --subdomain ${subdomain}</code></p>
          </div>
        </body>
      </html>
    `);
    return;
  }

  // Forward the request through the WebSocket tunnel
  tunnelManager.forwardRequest(tunnel, req, res, subdomain);
});

// ─── WebSocket Server ─────────────────────────────────────────────────────────
// CLI clients connect here to register a tunnel
const wss = new WebSocketServer({ server, path: '/connect' });

wss.on('connection', (ws, req) => {
  const clientIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress;
  console.log(`[WS] New connection from ${clientIp}`);

  let registeredSubdomain = null;

  ws.on('message', (data) => {
    let msg;
    try { msg = JSON.parse(data); } catch {
      return ws.send(JSON.stringify({ type: 'error', message: 'Invalid JSON' }));
    }

    if (msg.type === 'register') {
      // ── Auth ──────────────────────────────────────────────────────────────
      if (msg.token !== config.TUNNEL_SECRET) {
        ws.send(JSON.stringify({ type: 'error', message: 'Invalid token' }));
        return ws.close(1008, 'Unauthorized');
      }

      // ── Validate subdomain ────────────────────────────────────────────────
      const subdomain = (msg.subdomain || '').toLowerCase().replace(/[^a-z0-9-]/g, '');
      if (!subdomain || subdomain.length < 1) {
        return ws.send(JSON.stringify({ type: 'error', message: 'Invalid subdomain' }));
      }

      if (tunnelManager.getTunnel(subdomain)) {
        ws.send(JSON.stringify({ type: 'error', message: `Subdomain "${subdomain}" is already in use` }));
        return ws.close();
      }

      // ── Register ──────────────────────────────────────────────────────────
      registeredSubdomain = subdomain;
      tunnelManager.registerTunnel(subdomain, ws);

      ws.send(JSON.stringify({
        type: 'registered',
        url: `https://${subdomain}.${BASE_DOMAIN}`,
        subdomain,
      }));
      console.log(`[TUNNEL] + Registered: https://${subdomain}.${BASE_DOMAIN}`);

    } else if (msg.type === 'response') {
      tunnelManager.handleResponse(msg);
    }
  });

  ws.on('close', () => {
    if (registeredSubdomain) {
      tunnelManager.removeTunnel(registeredSubdomain);
      console.log(`[TUNNEL] - Disconnected: ${registeredSubdomain}`);
    }
  });

  ws.on('error', (err) => {
    console.error(`[WS] Error: ${err.message}`);
  });
});

// ─── Start ────────────────────────────────────────────────────────────────────
server.listen(PORT, () => {
  console.log(`\n  ██╗     ██╗███╗   ██╗███████╗███╗   ███╗ █████╗ ███╗   ██╗`);
  console.log(`  ██║     ██║████╗  ██║██╔════╝████╗ ████║██╔══██╗████╗  ██║`);
  console.log(`  ██║     ██║██╔██╗ ██║█████╗  ██╔████╔██║███████║██╔██╗ ██║`);
  console.log(`  ██║     ██║██║╚██╗██║██╔══╝  ██║╚██╔╝██║██╔══██║██║╚██╗██║`);
  console.log(`  ███████╗██║██║ ╚████║███████╗██║ ╚═╝ ██║██║  ██║██║ ╚████║`);
  console.log(`  ╚══════╝╚═╝╚═╝  ╚═══╝╚══════╝╚═╝     ╚═╝╚═╝  ╚═╝╚═╝  ╚═══╝\n`);
  console.log(`  Server listening on port ${PORT}`);
  console.log(`  Base domain:      ${BASE_DOMAIN}`);
  console.log(`  Control endpoint: wss://${CONTROL_HOST}/connect\n`);
});
