#!/bin/bash
# login-accounts.sh - Helper to login all 4 Claude accounts

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

ACCOUNTS=("account-a" "account-b" "account-c" "account-d")

echo "🔐 Claude Account Login Helper"
echo "==============================="
echo ""
echo "This will help you authenticate 4 separate Claude accounts."
echo "Each account should be a different Claude Max subscription."
echo ""

# Build the image first if needed
if ! docker image inspect claude-proxy-cluster:latest &>/dev/null; then
    echo "📦 Building Docker image..."
    docker build -t claude-proxy-cluster:latest .
fi

for account in "${ACCOUNTS[@]}"; do
    echo ""
    echo "👉 Logging in: $account"
    echo "----------------------------------------"
    
    mkdir -p "auth/$account"
    
    docker run --rm -it \
        -v "$SCRIPT_DIR/auth/$account:/home/claude/.claude" \
        -e HOME=/home/claude \
        claude-proxy-cluster:latest \
        claude login
    
    if [ $? -eq 0 ]; then
        echo "✅ $account authenticated successfully"
    else
        echo "❌ $account authentication failed"
    fi
done

echo ""
echo "🎉 All accounts processed!"
echo "You can now start the cluster with:"
echo "  docker compose -f docker-compose.standalone.yml up -d"
