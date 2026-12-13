#!/usr/bin/env bash
# 把 MySQL 口令轮换成 .env 里的新值，然后按新配置重启整套服务。
# 用法：OLD_MYSQL_PASS=xxx OLD_MYSQL_ROOT_PASS=yyy bash tools/rotate-mysql-secrets.sh
set -euo pipefail
cd "$(dirname "$0")/.."

OLD_MYSQL_PASS="${OLD_MYSQL_PASS:-inlands_pass}"
OLD_MYSQL_ROOT_PASS="${OLD_MYSQL_ROOT_PASS:-inlands_root_pass}"

echo "== 1/4 用旧口令启动 mysql（只为进去改密码）"
sudo -n env MYSQL_PASSWORD="$OLD_MYSQL_PASS" MYSQL_ROOT_PASSWORD="$OLD_MYSQL_ROOT_PASS" REDIS_PASSWORD=rotate \
  docker compose up -d mysql

for _ in $(seq 1 40); do
  status=$(sudo -n docker inspect -f '{{.State.Health.Status}}' transgender-inlands-v1-mysql-1 2>/dev/null || echo missing)
  [ "$status" = "healthy" ] && break
  sleep 2
done
echo "mysql status: $status"
[ "$status" = "healthy" ] || { echo "mysql 没能起来，中止"; exit 1; }

NEW_MYSQL_PASS=$(grep -E '^MYSQL_PASSWORD=' .env | head -1 | cut -d= -f2-)
NEW_ROOT_PASS=$(grep -E '^MYSQL_ROOT_PASSWORD=' .env | head -1 | cut -d= -f2-)

echo "== 2/4 ALTER USER 到 .env 里的新口令"
sudo -n docker exec transgender-inlands-v1-mysql-1 \
  mysql -uroot -p"$OLD_MYSQL_ROOT_PASS" -e "
    ALTER USER IF EXISTS 'inlands'@'%' IDENTIFIED BY '$NEW_MYSQL_PASS';
    ALTER USER IF EXISTS 'root'@'%' IDENTIFIED BY '$NEW_ROOT_PASS';
    ALTER USER IF EXISTS 'root'@'localhost' IDENTIFIED BY '$NEW_ROOT_PASS';
    FLUSH PRIVILEGES;"

echo "== 3/4 按新 .env 重建整套服务"
sudo -n docker compose up -d

echo "== 4/4 健康检查"
for _ in $(seq 1 40); do
  if curl -fsS --max-time 3 http://127.0.0.1:8787/backend-api/healthz >/dev/null 2>&1; then
    echo "站点健康：http://127.0.0.1:8787"
    exit 0
  fi
  sleep 3
done
echo "站点未在预期时间内healthy，检查 docker compose ps"
exit 1
