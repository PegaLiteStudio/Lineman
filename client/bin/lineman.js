#!/usr/bin/env node
'use strict';

const { Command } = require('commander');
const chalk = require('chalk');
const { loadConfig, saveConfig } = require('../lib/config');
const { startTunnel } = require('../lib/tunnel');

const program = new Command();

program
  .name('lineman')
  .description('Self-hosted tunnel — expose localhost to *.dev.pegalite.com')
  .version('1.0.0', '-v, --version');

program
  .option('-p, --port <port>',      'Local port to tunnel (default: 3000)')
  .option('-s, --subdomain <name>', 'Subdomain to claim, e.g. demo → demo.dev.pegalite.com')
  .option('-t, --token <token>',    'Auth token (saved after first use)')
  .option('-H, --host <host>',      'Tunnel server host', 'tunnel.dev.pegalite.com')
  .action(async (opts) => {
    const savedConfig = loadConfig();

    // ── Token resolution ──────────────────────────────────────────────────────
    const token = opts.token || savedConfig.token;
    if (!token) {
      console.error(chalk.red('\n  ✖  No token provided.'));
      console.error(chalk.dim('     Use --token <your_token> to authenticate (saved for future use).\n'));
      process.exit(1);
    }

    // Persist new token
    if (opts.token && opts.token !== savedConfig.token) {
      saveConfig({ ...savedConfig, token: opts.token });
      console.log(chalk.green('  ✔  Token saved to ~/.lineman/config.json'));
    }

    // ── Subdomain ─────────────────────────────────────────────────────────────
    if (!opts.subdomain) {
      console.error(chalk.red('\n  ✖  --subdomain is required.\n'));
      console.error(chalk.dim('     Example: lineman --port 3000 --subdomain demo\n'));
      process.exit(1);
    }

    // ── Port ──────────────────────────────────────────────────────────────────
    const port = parseInt(opts.port || '3000', 10);
    if (isNaN(port) || port < 1 || port > 65535) {
      console.error(chalk.red(`\n  ✖  Invalid port: ${opts.port}\n`));
      process.exit(1);
    }

    await startTunnel({
      port,
      subdomain: opts.subdomain,
      token,
      serverHost: opts.host,
    });
  });

program.parse(process.argv);
