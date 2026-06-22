'use strict';

const { randomUUID } = require('crypto');

// subdomain (string) → WebSocket
const tunnels = new Map();

// requestId (string) → { res, timer, subdomain }
const pendingRequests = new Map();

const REQUEST_TIMEOUT_MS = 30_000;

// ─── Tunnel lifecycle ─────────────────────────────────────────────────────────

function registerTunnel(subdomain, ws) {
  tunnels.set(subdomain, ws);
}

function getTunnel(subdomain) {
  return tunnels.get(subdomain) || null;
}

function removeTunnel(subdomain) {
  tunnels.delete(subdomain);

  // Fail any in-flight requests waiting on this tunnel
  for (const [id, pending] of pendingRequests.entries()) {
    if (pending.subdomain === subdomain) {
      clearTimeout(pending.timer);
      try {
        pending.res.writeHead(502, { 'Content-Type': 'text/plain' });
        pending.res.end('Tunnel disconnected');
      } catch (_) {}
      pendingRequests.delete(id);
    }
  }
}

// ─── Request forwarding ───────────────────────────────────────────────────────

function forwardRequest(ws, req, res, subdomain) {
  const id = randomUUID();
  const chunks = [];

  req.on('data', (chunk) => chunks.push(chunk));

  req.on('end', () => {
    const body = Buffer.concat(chunks).toString('base64');

    const timer = setTimeout(() => {
      if (pendingRequests.has(id)) {
        pendingRequests.delete(id);
        try {
          res.writeHead(504, { 'Content-Type': 'text/plain' });
          res.end('Gateway Timeout — local server did not respond in time');
        } catch (_) {}
      }
    }, REQUEST_TIMEOUT_MS);

    pendingRequests.set(id, { res, timer, subdomain });

    // Sanitize headers before forwarding
    const headers = { ...req.headers };
    delete headers['host']; // let the CLI set the correct local host

    try {
      ws.send(JSON.stringify({
        type: 'request',
        id,
        method: req.method,
        path: req.url,
        headers,
        body,
      }));
    } catch (err) {
      clearTimeout(timer);
      pendingRequests.delete(id);
      try {
        res.writeHead(502, { 'Content-Type': 'text/plain' });
        res.end(`Failed to forward request: ${err.message}`);
      } catch (_) {}
    }
  });

  req.on('error', () => {
    try { res.writeHead(500); res.end('Upstream read error'); } catch (_) {}
  });
}

// ─── Response handling ────────────────────────────────────────────────────────

function handleResponse(msg) {
  const pending = pendingRequests.get(msg.id);
  if (!pending) return; // already timed out or duplicate

  clearTimeout(pending.timer);
  pendingRequests.delete(msg.id);

  const { res } = pending;

  try {
    // Strip hop-by-hop headers that must not be forwarded
    const headers = { ...(msg.headers || {}) };
    for (const h of ['transfer-encoding', 'connection', 'keep-alive', 'upgrade', 'proxy-authenticate', 'trailer']) {
      delete headers[h];
    }

    res.writeHead(msg.status || 200, headers);

    if (msg.body) {
      res.end(Buffer.from(msg.body, 'base64'));
    } else {
      res.end();
    }
  } catch (err) {
    console.error(`[TM] Error writing response for ${msg.id}: ${err.message}`);
  }
}

module.exports = { registerTunnel, getTunnel, removeTunnel, forwardRequest, handleResponse };
