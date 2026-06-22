#!/usr/bin/env node
'use strict';

import { Command } from 'commander';
import chalk from 'chalk';
import { loadConfig, saveConfig, DEFAULT_SERVER_HOST } from '../lib/config';
import { startTunnel } from '../lib/tunnel';

const program = new Command();

program
  .name('lineman')
  .description('Self-hosted tunnel — expose localhost to *.dev.pegalite.com')
  .version('2.0.0', '-v, --version');

program
  .option('-p, --port <port>',       'Local port to expose (default: 3000)')
  .option('-s, --subdomain <name>',  'Subdomain to claim, e.g. demo → demo.dev.pegalite.com')
  .option('-t, --token <token>',     'Auth token (saved to ~/.lineman/config.json after first use)')
  .option('-H, --host <host>',       `Tunnel server host (default: ${DEFAULT_SERVER_HOST})`)
  .action((opts: { port?: string; subdomain?: string; token?: string; host?: string }) => {
    const saved = loadConfig();

    // ── Token ─────────────────────────────────────────────────────────────────
    const token = opts.token ?? saved.token;
    if (!token) {
      console.error(chalk.red('\n  ✖  No token provided.'));
      console.error(chalk.dim('     Run: lineman --token <your_token> --subdomain <name> --port <port>\n'));
      process.exit(1);
    }
    if (opts.token && opts.token !== saved.token) {
      saveConfig({ ...saved, token: opts.token });
      console.log(chalk.green('  ✔  Token saved to ~/.lineman/config.json'));
    }

    // ── Subdomain ─────────────────────────────────────────────────────────────
    if (!opts.subdomain) {
      console.error(chalk.red('\n  ✖  --subdomain is required.\n'));
      console.error(chalk.dim('     Example: lineman --port 3000 --subdomain demo\n'));
      process.exit(1);
    }

    // ── Port ──────────────────────────────────────────────────────────────────
    const port = parseInt(opts.port ?? '3000', 10);
    if (isNaN(port) || port < 1 || port > 65535) {
      console.error(chalk.red(`\n  ✖  Invalid port: "${opts.port}"\n`));
      process.exit(1);
    }

    // ── Server host (CLI > saved config > .env > package default) ─────────────
    const serverHost = opts.host ?? saved.serverHost ?? DEFAULT_SERVER_HOST;

    startTunnel({ port, subdomain: opts.subdomain, token, serverHost });
  });

program.parse(process.argv);
