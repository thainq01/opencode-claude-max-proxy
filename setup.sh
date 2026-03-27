#!/bin/bash
# setup.sh - Run on VM A to set up the multi-instance proxy

set -e

echo "🚀 Setting up Claude Proxy Cluster"

# Create directory structure
mkdir -p auth/{account-a,account-b,account-c,account-d}
mkdir -p traefik

# Check if auth directories are populated
if [ ! -f "auth/account-a/settings.json" ]; then
    echo "⚠️  Warning: Claude auth files not found in auth/account-a/"
    echo "Please run: docker run --rm -it -v $(pwd)/auth/account-a:/home/claude/.claude claude-max-proxy claude login"
    echo "Repeat for accounts b, c, d"
fi

# Install dependencies
echo "📦 Installing dependencies..."
bun install

# Build the project
echo "🔨 Building project..."
bun run build

# Pull images
echo "🐳 Pulling Docker images..."
docker compose -f docker-compose.standalone.yml pull

echo "✅ Setup complete!"
echo ""
echo "Next steps:"
echo "1. Authenticate all 4 Claude accounts (see README.md)"
echo "2. Run: docker compose -f docker-compose.standalone.yml up -d"
echo "3. Access dashboard: http://VM_A_IP:8188"
