import WebSocket from 'ws';
import http from 'http';
import chalk from 'chalk';
import type { TunnelOptions, ServerMessage, RequestMessage, ResponseMessage } from '../types';

const RECONNECT_DELAY_MS = 3_000;
const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'transfer-encoding', 'te',
  'trailer', 'upgrade', 'proxy-authenticate', 'proxy-authorization',
]);

// Module-level active socket reference — updated on each (re)connect.
// Registered once via process.on('SIGINT') so it always closes the current socket.
let activeWs: WebSocket | null = null;

let sigintRegistered = false;
function ensureSigintHandler(): void {
  if (sigintRegistered) return;
  sigintRegistered = true;
  process.on('SIGINT', () => {
    process.stdout.write(chalk.dim('\n\n  Shutting down tunnel...\n'));
    activeWs?.close(1000, 'user_shutdown');
    setTimeout(() => process.exit(0), 400);
  });
}

// ─── Public API ───────────────────────────────────────────────────────────────

export function startTunnel(opts: TunnelOptions): void {
  ensureSigintHandler();
  printBanner();
  connect(opts, false);
}

// ─── Connection state machine ─────────────────────────────────────────────────

function connect(opts: TunnelOptions, isReconnect: boolean): void {
  const { port, subdomain, token, serverHost } = opts;
  const wsUrl = `wss://${serverHost}/connect`;

  if (isReconnect) {
    console.log(chalk.yellow(`\n  ↺  Reconnecting to ${wsUrl}...`));
  } else {
    console.log(chalk.dim(`  Connecting to ${wsUrl}...`));
  }

  const ws = new WebSocket(wsUrl, { handshakeTimeout: 10_000 });
  activeWs = ws;

  ws.on('open', () => {
    ws.send(JSON.stringify({ type: 'register', subdomain, token }));
  });

  ws.on('message', async (raw: Buffer) => {
    let msg: ServerMessage;
    try { msg = JSON.parse(raw.toString()) as ServerMessage; }
    catch { return; }

    switch (msg.type) {
      case 'registered':
        printConnected(msg.url, port, msg.subdomain);
        break;

      case 'error':
        console.error(chalk.red(`\n  ✖  ${msg.message}\n`));
        ws.close(1000, 'server_error');
        process.exit(1);
        break;

      case 'request':
        await proxyRequest(ws, msg as RequestMessage, port);
        break;
    }
  });

  ws.on('close', (code: number) => {
    if (code === 1000) {
      // Clean close — user pressed Ctrl+C or server rejected (handled above)
      return;
    }
    const delay = RECONNECT_DELAY_MS / 1000;
    console.log(chalk.yellow(`\n  ⚠  Disconnected (code ${code}). Reconnecting in ${delay}s...`));
    setTimeout(() => connect(opts, true), RECONNECT_DELAY_MS);
  });

  ws.on('error', (err: Error) => {
    // 'close' fires after 'error' — reconnect is handled there
    console.error(chalk.red(`  ✖  ${err.message}`));
  });
}

// ─── Local HTTP proxy ─────────────────────────────────────────────────────────

async function proxyRequest(ws: WebSocket, msg: RequestMessage, localPort: number): Promise<void> {
  const t0 = Date.now();
  const method = (msg.method ?? 'GET').toUpperCase();
  const reqPath = msg.path ?? '/';

  // Strip hop-by-hop headers before sending to local server
  const headers: Record<string, string | string[]> = {
    host: `localhost:${localPort}`,
  };
  for (const [k, v] of Object.entries(msg.headers ?? {})) {
    if (!HOP_BY_HOP.has(k.toLowerCase())) headers[k] = v;
  }

  return new Promise((resolve) => {
    const req = http.request(
      { hostname: '127.0.0.1', port: localPort, path: reqPath, method, headers },
      (localRes) => {
        const chunks: Buffer[] = [];
        localRes.on('data', (c: Buffer) => chunks.push(c));
        localRes.on('end', () => {
          const body = Buffer.concat(chunks).toString('base64');
          logRequest(method, reqPath, localRes.statusCode ?? 0, Date.now() - t0);

          sendResponse(ws, {
            type: 'response',
            id: msg.id,
            status: localRes.statusCode ?? 200,
            headers: localRes.headers as Record<string, string | string[]>,
            body,
          });
          resolve();
        });
      },
    );

    req.on('error', (err: Error) => {
      logRequest(method, reqPath, 0, Date.now() - t0, err.message);
      sendResponse(ws, {
        type: 'response',
        id: msg.id,
        status: 502,
        headers: { 'content-type': 'text/plain' },
        body: Buffer.from(`Local server error: ${err.message}`).toString('base64'),
      });
      resolve();
    });

    if (msg.body) {
      try { req.write(Buffer.from(msg.body, 'base64')); } catch { /* ignore */ }
    }
    req.end();
  });
}

function sendResponse(ws: WebSocket, msg: ResponseMessage): void {
  try { ws.send(JSON.stringify(msg)); } catch { /* ws closed between request and response */ }
}

// ─── Display helpers ──────────────────────────────────────────────────────────

function printBanner(): void {
  console.log(chalk.cyan([
    '',
    '  ██╗     ██╗███╗   ██╗███████╗███╗   ███╗ █████╗ ███╗   ██╗',
    '  ██║     ██║████╗  ██║██╔════╝████╗ ████║██╔══██╗████╗  ██║',
    '  ██║     ██║██╔██╗ ██║█████╗  ██╔████╔██║███████║██╔██╗ ██║',
    '  ██║     ██║██║╚██╗██║██╔══╝  ██║╚██╔╝██║██╔══██║██║╚██╗██║',
    '  ███████╗██║██║ ╚████║███████╗██║ ╚═╝ ██║██║  ██║██║ ╚████║',
    '  ╚══════╝╚═╝╚═╝  ╚═══╝╚══════╝╚═╝     ╚═╝╚═╝  ╚═╝╚═╝  ╚═══╝',
    '',
  ].join('\n')));
}

function printConnected(url: string, port: number, subdomain: string): void {
  console.log(chalk.green('\n  ✔  Tunnel active!\n'));
  console.log(`  ${chalk.bold('Public URL:')}  ${chalk.green.underline(url)}`);
  console.log(`  ${chalk.bold('Forwarding:')} ${chalk.cyan(`http://localhost:${port}`)}`);
  console.log(`  ${chalk.bold('Subdomain:')}  ${chalk.yellow(subdomain)}`);
  console.log(`\n  ${chalk.dim('Ctrl+C to stop\n')}`);
  console.log(chalk.dim('  ' + '─'.repeat(60)));
  console.log(chalk.dim('  Time         Method   Path                         Status   ms'));
  console.log(chalk.dim('  ' + '─'.repeat(60)));
}

function logRequest(method: string, reqPath: string, status: number, ms: number, errMsg?: string): void {
  const time  = new Date().toLocaleTimeString('en-US', { hour12: false });
  const mPad  = method.padEnd(8);
  const pPad  = (reqPath.length > 28 ? reqPath.slice(0, 25) + '…' : reqPath).padEnd(28);
  const msStr = chalk.dim(`${ms}ms`);
  const err   = errMsg ? chalk.red(` (${errMsg})`) : '';

  let statusStr: string;
  if (!status)         statusStr = chalk.red('ERR ');
  else if (status >= 500) statusStr = chalk.red(status);
  else if (status >= 400) statusStr = chalk.yellow(status);
  else if (status >= 300) statusStr = chalk.cyan(status);
  else                    statusStr = chalk.green(status);

  console.log(`  ${chalk.dim(time)}  ${chalk.bold(mPad)} ${chalk.dim(pPad)} ${statusStr}  ${msStr}${err}`);
}
