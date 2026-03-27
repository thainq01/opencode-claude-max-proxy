#!/bin/bash
# scale.sh - Scale instances up or down

ACTION=${1:-status}
COMPOSE_FILE="docker-compose.standalone.yml"

case $ACTION in
  up)
    echo "🚀 Starting cluster..."
    docker compose -f $COMPOSE_FILE up -d
    ;;
    
  down)
    echo "🛑 Stopping cluster..."
    docker compose -f $COMPOSE_FILE down
    ;;
    
  restart)
    echo "🔄 Restarting cluster..."
    docker compose -f $COMPOSE_FILE restart
    ;;
    
  logs)
    echo "📜 Showing logs..."
    docker compose -f $COMPOSE_FILE logs -f
    ;;
    
  status)
    echo "📋 Cluster Status:"
    docker compose -f $COMPOSE_FILE ps
    ;;
    
  redis-stats)
    echo "📊 Redis Statistics:"
    docker exec claude-proxy-redis redis-cli info stats | grep -E "(total_commands_processed|keyspace_hits|keyspace_misses)"
    echo ""
    echo "Active Sessions:"
    docker exec claude-proxy-redis redis-cli keys 'session:*' | wc -l
    ;;
    
  *)
    echo "Usage: $0 {up|down|restart|logs|status|redis-stats}"
    exit 1
    ;;
esac
