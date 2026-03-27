# Claude Proxy Cluster - Multi-Instance Setup

## Architecture

- **VM A (Private)**: 4 Claude proxy instances + Redis + Traefik (ports 800/4430/8188)
- **VM B (Public)**: Nginx reverse proxy with SSL (port 443)

## Quick Start

### 1. Setup VM A (Private)

```bash
cd ~/claude-proxy-cluster

# Run setup
./setup.sh

# Login all 4 Claude accounts
./scripts/login-accounts.sh

# Or manually login each account:
docker run --rm -it \
  -v $(pwd)/auth/account-a:/home/claude/.claude \
  -e HOME=/home/claude \
  claude-proxy-cluster:latest \
  claude login

# Start the cluster
docker compose -f docker-compose.standalone.yml up -d

# Check status
./scripts/check-health.sh
```

### 2. Setup VM B (Public)

```bash
# Copy nginx config
sudo cp nginx/vm-b-proxy.conf /etc/nginx/sites-available/claude-proxy

# Edit and replace:
# - api.yourdomain.com with your actual domain
# - VM_A_INTERNAL_IP with VM A's internal IP

# Get SSL certificate
sudo certbot --nginx -d api.yourdomain.com

# Enable site
sudo ln -s /etc/nginx/sites-available/claude-proxy /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx
```

## Access Points

| Service | URL | Notes |
|---------|-----|-------|
| **Public API** | `https://api.yourdomain.com` | User-facing endpoint |
| **Dashboard** | `http://VM_A_IP:8188` | Traefik dashboard (internal) |
| **Health** | `http://VM_A_IP:800/health` | Health check (internal) |

## Session Management

- **Storage**: Redis with 24h TTL
- **Behavior**: Sessions auto-expire after 24h
- **Resume**: Within 24h = resume session, after 24h = fresh start
- **Cross-instance**: All 4 instances share sessions via Redis

## Load Balancing

- **Strategy**: Round-robin across 4 instances
- **Health checks**: Every 10s, unhealthy instances removed
- **Rate limit handling**: Auto-retry with different account on 429

## Useful Commands

```bash
# Check all instances health
./scripts/check-health.sh

# View logs
docker compose -f docker-compose.standalone.yml logs -f

# Restart cluster
./scripts/scale.sh restart

# View Redis stats
./scripts/scale.sh redis-stats

# SSH tunnel to dashboard
ssh -L 8188:localhost:8188 user@VM_A_IP
# Then open http://localhost:8188
```

## Troubleshooting

### Session not found
- Normal if >24h passed - fresh session created
- Check Redis: `docker exec claude-proxy-redis redis-cli keys 'session:*'`

### Instance unhealthy
- Check logs: `docker logs proxy-account-a`
- Verify auth: `ls auth/account-a/`
- Restart: `docker restart proxy-account-a`

### Rate limits
- System automatically retries with different account
- Monitor in logs: `[PROXY] rate-limited on...`

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `CLAUDE_PROXY_PORT` | 3456 | Internal proxy port |
| `CLAUDE_PROXY_PASSTHROUGH` | 1 | Forward tool calls to client |
| `CLAUDE_PROXY_MAX_CONCURRENT` | 10 | Max concurrent sessions per instance |
| `REDIS_URL` | redis://redis:6379 | Redis connection URL |

## Cost Optimization

Each instance uses:
- 1 CPU core (max)
- 512MB RAM (max)
- 1 Claude Max subscription

Total for 4 instances:
- 4 Claude Max subscriptions
- ~2GB RAM
- 4 CPU cores

## Security

- SSL terminated at VM B (Nginx)
- VM A only accessible internally
- No API keys required (Claude OAuth)
- Sessions isolated per cluster
