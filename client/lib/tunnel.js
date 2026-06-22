'use strict';

const WebSocket = require('ws');
const http = require('http');
const chalk = require('chalk');

const RECONNECT_DELAY_MS = 3000;

function printBanner() {
  console.log(chalk.cyan('\n  ██╗     ██╗███╗   ██╗███████╗███╗   ███╗ █████╗ ███╗   ██╗'));
  console.log(chalk.cyan('  ██║     ██║████╗  ██║██╔════╝████╗ ████║██╔══██╗████╗  ██║'));
  console.log(chalk.cyan('  ██║     ██║██╔██╗ ██║█████╗  ██╔████╔██║███████║██╔██╗ ██║'));
  console.log(chalk.cyan('  ██║     ██║██║╚██╗██║██╔══╝  ██║╚██╔╝██║██╔══██║██║╚██╗██║'));
  console.log(chalk.cyan('  ███████╗██║██║ ╚████║███████╗██║ ╚═╝ ██║██║  ██║██║ ╚████║'));
  console.log(chalk.cyan('  ╚══════╝╚═╝╚═╝  ╚═══╝╚══════╝╚═╝     ╚═╝╚═╝  ╚═╝╚═╝  ╚═══╝'));
  console.log(chalk.dim('  Self-hosted tunnel by pegalite.com\n'));
}

/**
 * Start and maintain a tunnel connection.
 * Automatically reconnects on disconnect.
 */
function startTunnel({ port, subdomain, token, serverHost }) {
  printBanner();

  const wsUrl = `wss://${serverHost}/connect`;
  console.log(chalk.dim(`  Connecting to ${wsUrl}...`));

  connect({ port, subdomain, token, serverHost, wsUrl, isReconnect: false });
}

function connect({ port, subdomain, token, serverHost, wsUrl, isReconnect }) {
  if (isReconnect) {
    console.log(chalk.yellow(`\n  ↺  Reconnecting to ${wsUrl}...`));
  }

  let registered = false;

  const ws = new WebSocket(wsUrl, {
    handshakeTimeout: 10000,
  });

  // ── Connection open ──────────────────────────────────────────────────────────
  ws.on('open', () => {
    ws.send(JSON.stringify({ type: 'register', subdomain, token }));
  });

  // ── Incoming messages ────────────────────────────────────────────────────────
  ws.on('message', async (data) => {
    let msg;
    try { msg = JSON.parse(data.toString()); } catch { return; }

    if (msg.type === 'registered') {
      registered = true;

      console.log(chalk.green('\n  ✔  Tunnel active!\n'));
      console.log(`  ${chalk.bold('Public URL:')}  ${chalk.green.underline(msg.url)}`);
      console.log(`  ${chalk.bold('Forwarding:')} ${chalk.cyan(`http://localhost:${port}`)}`);
      console.log(`\n  ${chalk.dim('Ctrl+C to stop')}\n`);
      console.log(chalk.dim('  ┌─────────────────────────────────────────────────┐'));
      console.log(chalk.dim('  │  Time       Method   Path                Status │'));
      console.log(chalk.dim('  └─────────────────────────────────────────────────┘'));

    } else if (msg.type === 'error') {
      console.error(chalk.red(`\n  ✖  ${msg.message}\n`));
      ws.close(1000);
      process.exit(1);

    } else if (msg.type === 'request') {
      await handleRequest(ws, msg, port);
    }
  });

  // ── Disconnect / reconnect ───────────────────────────────────────────────────
  ws.on('close', (code) => {
    if (code === 1000) {
      // Clean close (e.g. Ctrl+C)
      console.log(chalk.dim('\n  Tunnel closed.\n'));
      return;
    }
    console.log(chalk.yellow(`\n  ⚠  Disconnected (code ${code}). Reconnecting in ${RECONNECT_DELAY_MS / 1000}s...`));
    setTimeout(() => connect({ port, subdomain, token, serverHost, wsUrl, isReconnect: true }), RECONNECT_DELAY_MS);
  });

  ws.on('error', (err) => {
    console.error(chalk.red(`\n  ✖  ${err.message}`));
    // 'close' fires after 'error', so reconnect is handled there
  });

  // ── Graceful shutdown ────────────────────────────────────────────────────────
  process.on('SIGINT', () => {
    console.log(chalk.dim('\n\n  Shutting down tunnel...'));
    ws.close(1000);
    setTimeout(() => process.exit(0), 300);
  });
}

// ─── Forward a request from the server to localhost ───────────────────────────

async function handleRequest(ws, msg, localPort) {
  const t0 = Date.now();
  const method = (msg.method || 'GET').toUpperCase();
  const reqPath = msg.path || '/';

  return new Promise((resolve) => {
    const options = {
      hostname: '127.0.0.1',
      port: localPort,
      path: reqPath,
      method,
      headers: {
        ...msg.headers,
        host: `localhost:${localPort}`,
      },
    };

    const req = http.request(options, (localRes) => {
      const chunks = [];
      localRes.on('data', (c) => chunks.push(c));
      localRes.on('end', () => {
        const body = Buffer.concat(chunks).toString('base64');
        const ms = Date.now() - t0;

        logRequest(method, reqPath, localRes.statusCode, ms);

        try {
          ws.send(JSON.stringify({
            type: 'response',
            id: msg.id,
            status: localRes.statusCode,
            headers: localRes.headers,
            body,
          }));
        } catch (_) {}
        resolve();
      });
    });

    req.on('error', (err) => {
      const ms = Date.now() - t0;
      logRequest(method, reqPath, 0, ms, err.message);

      try {
        ws.send(JSON.stringify({
          type: 'response',
          id: msg.id,
          status: 502,
          headers: { 'content-type': 'text/plain' },
          body: Buffer.from(`Local server error: ${err.message}`).toString('base64'),
        }));
      } catch (_) {}
      resolve();
    });

    // Write request body (if any)
    if (msg.body) {
      try { req.write(Buffer.from(msg.body, 'base64')); } catch (_) {}
    }
    req.end();
  });
}

function logRequest(method, path, status, ms, errMsg) {
  const time = new Date().toLocaleTimeString('en-US', { hour12: false });

  const methodStr = chalk.bold(method.padEnd(7));

  // Truncate long paths
  const pathStr = chalk.dim((path.length > 38 ? path.slice(0, 35) + '…' : path).padEnd(38));

  let statusStr;
  if (!status || status === 0) {
    statusStr = chalk.red('ERR');
  } else if (status >= 500) {
    statusStr = chalk.red(status);
  } else if (status >= 400) {
    statusStr = chalk.yellow(status);
  } else if (status >= 300) {
    statusStr = chalk.cyan(status);
  } else {
    statusStr = chalk.green(status);
  }

  const msStr = chalk.dim(`${ms}ms`);
  const errStr = errMsg ? chalk.red(` (${errMsg})`) : '';

  console.log(`  ${chalk.dim(time)}  ${methodStr} ${pathStr} ${statusStr} ${msStr}${errStr}`);
}

module.exports = { startTunnel };
