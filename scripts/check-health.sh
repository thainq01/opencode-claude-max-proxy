#!/bin/bash
# check-health.sh - Check health of all instances

echo "🏥 Claude Proxy Cluster Health Check"
echo "===================================="
echo ""

# Check Traefik
echo "🔍 Checking Traefik Load Balancer..."
if curl -s http://localhost:800/ping &>/dev/null; then
    echo "  ✅ Traefik: Healthy"
else
    echo "  ❌ Traefik: Unhealthy"
fi

# Check Redis
echo ""
echo "🔍 Checking Redis..."
if docker exec claude-proxy-redis redis-cli ping 2>/dev/null | grep -q "PONG"; then
    echo "  ✅ Redis: Connected"
    
    # Get session count
    SESSION_COUNT=$(docker exec claude-proxy-redis redis-cli keys 'session:*' 2>/dev/null | wc -l)
    echo "     Active sessions: $SESSION_COUNT"
else
    echo "  ❌ Redis: Not connected"
fi

# Check each instance
echo ""
echo "🔍 Checking Proxy Instances..."

INSTANCES=("proxy-account-a:3456:Account A" "proxy-account-b:3456:Account B" "proxy-account-c:3456:Account C" "proxy-account-d:3456:Account D")

for instance in "${INSTANCES[@]}"; do
    IFS=':' read -r name port label <<< "$instance"
    
    if docker exec "$name" wget -qO- http://localhost:$port/health 2>/dev/null | grep -q "healthy"; then
        echo "  ✅ $label: Healthy"
    else
        echo "  ❌ $label: Unhealthy"
    fi
done

# Show Traefik dashboard info
echo ""
echo "📊 Dashboard: http://localhost:8188"
echo "🌐 API Endpoint: http://localhost:800"
