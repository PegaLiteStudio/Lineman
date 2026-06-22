# ⚡ Lineman

Self-hosted tunnel — expose your localhost to the internet via `*.dev.pegalite.com`.  
Think of it as your own private ngrok.

```
browser → https://demo.dev.pegalite.com → VPS → WebSocket → lineman CLI → localhost:3000
```

---

## Usage (after install)

```powershell
# First time — provide your token (saved automatically)
lineman --port 3000 --subdomain demo --token abc123

# Every time after — token is remembered
lineman --port 3000 --subdomain demo
```

Your app is now live at **`https://demo.dev.pegalite.com`** 🎉

### All Options

```
Usage: lineman [options]

Options:
  -p, --port <port>         Local port to tunnel        (default: 3000)
  -s, --subdomain <name>    Subdomain to claim
  -t, --token <token>       Auth token (saved on first use)
  -H, --host <host>         Tunnel server host          (default: tunnel.dev.pegalite.com)
  -v, --version             Show version
  -h, --help                Show help
```

---

## Installing the CLI (Windows)

```powershell
# In the client/ directory
cd client
npm install
npm install -g .

# Verify
lineman --help
```

After this, `lineman` is available in **any PowerShell window** — no need to open the project.

### To update later

```powershell
cd path\to\lineman\client
npm install -g .
```

### To uninstall

```powershell
npm uninstall -g lineman
```

---

## VPS Setup Guide

### 1. DNS Records

In your DNS provider, add:

| Type | Name                   | Value          |
|------|------------------------|----------------|
| A    | `*.dev.pegalite.com`   | `<vps-ip>`     |
| A    | `tunnel.dev.pegalite.com` | `<vps-ip>`  |

### 2. Install Node.js & nginx on VPS

```bash
# Node.js 20
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs nginx

# PM2 (process manager)
sudo npm install -g pm2
```

### 3. Get Wildcard SSL Certificate

Wildcard certs require a DNS challenge. Choose one option:

**Option A — Cloudflare (recommended, automatic renewal)**

```bash
sudo apt install python3-certbot-dns-cloudflare
# Create a Cloudflare API token with Zone:DNS:Edit permission
echo "dns_cloudflare_api_token = YOUR_CF_TOKEN" | sudo tee /root/.cloudflare.ini
sudo chmod 600 /root/.cloudflare.ini

sudo certbot certonly \
  --dns-cloudflare \
  --dns-cloudflare-credentials /root/.cloudflare.ini \
  -d "*.dev.pegalite.com" \
  -d "dev.pegalite.com"
```

**Option B — Manual DNS challenge**

```bash
sudo certbot certonly \
  --manual \
  --preferred-challenges dns \
  -d "*.dev.pegalite.com" \
  -d "dev.pegalite.com"
# Certbot will print a TXT record to add — add it in your DNS panel, then press Enter
```

### 4. Configure nginx

```bash
# Add WebSocket upgrade map to nginx.conf (inside http {} block)
sudo nano /etc/nginx/nginx.conf
# Add:  map $http_upgrade $connection_upgrade { default upgrade; '' close; }

# Deploy the lineman nginx config
sudo cp nginx/dev.pegalite.com.conf /etc/nginx/sites-available/lineman
sudo ln -s /etc/nginx/sites-available/lineman /etc/nginx/sites-enabled/lineman

# Test and reload
sudo nginx -t && sudo systemctl reload nginx
```

### 5. Deploy the Server

```bash
# Copy the server to your VPS (run from your local machine)
scp -r server/ user@your-vps:/opt/lineman/server

# SSH into VPS
ssh user@your-vps

# Set up the server
cd /opt/lineman/server
npm install
cp .env.example .env
nano .env   # Set TUNNEL_SECRET to a strong random string

# Generate a strong token:
# node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

# Create log directory
sudo mkdir -p /var/log/lineman

# Start with PM2
pm2 start ecosystem.config.js
pm2 save

# Auto-start on reboot
pm2 startup
# Run the command that PM2 prints
```

### 6. Verify Server is Running

```bash
pm2 status
curl http://localhost:3001
# → "Lineman Tunnel Server"
```

---

## Architecture

```
[Your Machine]                          [VPS: dev.pegalite.com]
  lineman CLI                              nginx (443 SSL)
  ├── connects to wss://tunnel.dev.../connect
  └── forwards localhost:PORT ←──────────  Tunnel Server (port 3001)
                                            ├── WebSocket endpoint (/connect)
                                            └── HTTP proxy (*.dev.pegalite.com)
```

**Protocol (WebSocket messages):**

| Direction | Message type | Purpose |
|-----------|-------------|---------|
| CLI → Server | `register` | Claim a subdomain with token |
| Server → CLI | `registered` | Confirm + return public URL |
| Server → CLI | `request` | Forward incoming HTTP request |
| CLI → Server | `response` | Return local server's response |

---

## Token Management

The token is stored in `~/.lineman/config.json` (Windows: `C:\Users\you\.lineman\config.json`).

```powershell
# View saved token
cat $HOME\.lineman\config.json

# Reset token
Remove-Item $HOME\.lineman\config.json
```

---

## Troubleshooting

| Issue | Fix |
|-------|-----|
| `Invalid token` | Check TUNNEL_SECRET in server `.env` matches your `--token` |
| `Subdomain already in use` | Another session is running; stop it or use a different subdomain |
| `Connection error` | Check VPS firewall — port 443 must be open |
| `502 No Tunnel` | CLI isn't running; start `lineman --port ... --subdomain ...` |
| `504 Timeout` | Local server didn't respond in 30s; check it's running on the right port |
