#!/usr/bin/env bash
# 셰어인포 DB 를 이 서버(Postgres)로 옮기기 (12/14) — Supabase 무료 한도(전송량 5GB·용량 500MB) 초과 때문.
# update.sh 가 scripts/server/db-phase 의 단계가 바뀌면 root 로 한 번 실행하고, 결과는 /api/crawl-stats 의 "DB 이전" 에 보임.
#  install-N : Postgres 설치·설정·계정·방화벽 + Supabase 에서 연습 복사 (사이트는 계속 Supabase)
#  cutover-N : Supabase 에서 최신 복사 → 사이트를 이 서버 DB 로 전환 (안 뜨면 Supabase 로 되돌림)
# 비밀번호·DB 주소는 기록에 남기지 않음. 바깥(GitHub Actions)용 주소는 /root/shareinfo-db-url.txt 에만.
set -euo pipefail
PHASE=${1:?단계}
ENVF=/etc/shareinfo.env
PWF=/root/shareinfo-db-pass
URLF=/root/shareinfo-db-url.txt
BK=/var/backups/shareinfo
log() { echo "$(date -u +%m-%dT%H:%M) [$PHASE] $*"; }
envget() { grep -m1 "^$1=" "$ENVF" | cut -d= -f2- || true; }

# Supabase 주소: 전환 뒤에는 SUPABASE_DATABASE_URL 에 남겨 둠. pg_dump 는 세션 모드(5432)로, 쿼리 옵션은 빼고 SSL
supa_url() {
  local u; u=$(envget SUPABASE_DATABASE_URL); [ -n "$u" ] || u=$(envget DATABASE_URL)
  u=${u%%\?*}; echo "${u/:6543\//:5432/}?sslmode=require"
}

install_pg() {
  if [ -z "$(ls /usr/lib/postgresql 2>/dev/null)" ]; then
    log "Postgres 설치"
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -qq && apt-get install -y -qq postgresql-common ca-certificates >/dev/null
    /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y >/dev/null 2>&1 # 공식 저장소 (Supabase 보다 새 버전이어야 pg_dump 가 됨)
    local v; v=$(apt-cache search --names-only '^postgresql-[0-9]+$' | awk '{print $1}' | sed 's/postgresql-//' | sort -n | tail -1)
    apt-get install -y -qq "postgresql-$v" >/dev/null
  fi
  V=$(ls /usr/lib/postgresql | sort -n | tail -1); BIN=/usr/lib/postgresql/$V/bin
  local conf=/etc/postgresql/$V/main
  # 1GB 서버: 사이트(약 200MB)와 나눠 씀. JIT 끔(메모리 많이 씀)
  mkdir -p "$conf/conf.d"
  cat > "$conf/conf.d/shareinfo.conf" <<EOF
listen_addresses = '*'
max_connections = 40
shared_buffers = 96MB
effective_cache_size = 384MB
work_mem = 4MB
maintenance_work_mem = 64MB
random_page_cost = 1.1
jit = off
max_wal_size = 1GB
password_encryption = scram-sha-256
ssl = on
log_min_duration_statement = 3000
idle_in_transaction_session_timeout = 60000
EOF
  grep -q '^hostssl shareinfo shareinfo 0.0.0.0/0' "$conf/pg_hba.conf" || {
    echo 'hostssl shareinfo shareinfo 0.0.0.0/0 scram-sha-256' >> "$conf/pg_hba.conf"
    echo 'hostssl shareinfo shareinfo ::/0 scram-sha-256' >> "$conf/pg_hba.conf"
  }
  systemctl enable -q postgresql && systemctl restart postgresql
  # 바깥 접속(수집 작업)용 방화벽 — 오라클 보안 목록에도 5432 가 열려 있어야 함
  iptables -C INPUT -p tcp -m state --state NEW --dport 5432 -j ACCEPT 2>/dev/null ||
    iptables -I INPUT 5 -p tcp -m state --state NEW --dport 5432 -j ACCEPT
  netfilter-persistent save >/dev/null 2>&1 || true
  # 계정 비밀번호: CRON_SECRET 으로 계산 — GitHub Actions(sync.yml)도 같은 값을 계산해서 접속 (사람이 옮겨 적지 않게)
  local cs; cs=$(envget CRON_SECRET)
  if [ -n "$cs" ]; then
    (umask 077; printf shareinfo-db | openssl dgst -sha256 -hmac "$cs" | awk '{print $NF}' > "$PWF")
  else
    [ -s "$PWF" ] || (umask 077; openssl rand -hex 24 > "$PWF")
  fi
  PW=$(cat "$PWF")
  sudo -u postgres psql -qtAc "SELECT 1 FROM pg_roles WHERE rolname = 'shareinfo'" | grep -q 1 || sudo -u postgres psql -qc "CREATE ROLE shareinfo LOGIN"
  sudo -u postgres psql -qc "ALTER ROLE shareinfo PASSWORD '$PW'" >/dev/null
  local ip; ip=$(curl -fsS --max-time 10 https://api.ipify.org || echo 129.225.178.126)
  (umask 077; echo "postgres://shareinfo:$PW@$ip:5432/shareinfo?sslmode=require" > "$URLF")
  log "Postgres $V 준비 (메모리 $(free -m | awk '/Mem:/ {print $7}')MB 여유)"
}

# Supabase → 이 서버 (새 DB 에 받은 뒤 개수 확인하고 바꿔 끼움 — 실패하면 기존 것 그대로)
copy_from_supabase() {
  mkdir -p "$BK" && chmod 700 "$BK"
  local src; src=$(supa_url)
  log "Supabase 덤프 시작"
  nice -n 10 "$BIN/pg_dump" "$src" -Fc --no-owner --no-privileges --schema=public -f "$BK/supabase.dump.tmp"
  mv "$BK/supabase.dump.tmp" "$BK/supabase.dump"
  log "덤프 $(du -m "$BK/supabase.dump" | cut -f1)MB"
  sudo -u postgres psql -qc "DROP DATABASE IF EXISTS shareinfo_new" -c "CREATE DATABASE shareinfo_new OWNER shareinfo"
  # 'schema public already exists' 같은 무해한 오류는 넘기고, 아래 개수 비교로 판단
  PGPASSWORD=$PW nice -n 10 "$BIN/pg_restore" -h 127.0.0.1 -U shareinfo -d shareinfo_new --no-owner --no-privileges "$BK/supabase.dump" 2> "$BK/restore-err.txt" || true
  log "복원 경고 $(grep -c 'error:' "$BK/restore-err.txt" || true)건: $(grep 'error:' "$BK/restore-err.txt" | head -3 | cut -c1-120 | tr '\n' ' ')"
  PGPASSWORD=$PW "$BIN/vacuumdb" -h 127.0.0.1 -U shareinfo -d shareinfo_new --analyze-only -q
  local ok=1 t a b
  for t in products price_history product_options option_price_history option_changes refresh_tries product_redirects product_successors sync_state posts; do
    a=$("$BIN/psql" "$src" -qtAc "SELECT count(*) FROM $t" 2>/dev/null || echo 없음)
    b=$(PGPASSWORD=$PW "$BIN/psql" -h 127.0.0.1 -U shareinfo -d shareinfo_new -qtAc "SELECT count(*) FROM $t" 2>/dev/null || echo 없음)
    log "  $t: Supabase $a / 여기 $b"
    # 덤프 뒤에도 수집이 계속 쓰므로 조금 적은 건 정상. 표가 없거나 1% 넘게 적으면 실패
    if [ "$b" = 없음 ] || { [ "$a" != 없음 ] && [ "$b" -lt $((a - a / 100 - 50)) ]; }; then ok=0; fi
  done
  [ "$ok" = 1 ] || { log "개수가 안 맞아 이번 복사는 버림"; return 1; }
  sudo -u postgres psql -qc "DROP DATABASE IF EXISTS shareinfo WITH (FORCE)" -c "ALTER DATABASE shareinfo_new RENAME TO shareinfo"
  log "복사 완료 → shareinfo"
}

case "$PHASE" in
  install-*)
    install_pg
    copy_from_supabase
    ;;
  cutover-*)
    install_pg
    copy_from_supabase
    cur=$(envget DATABASE_URL)
    case "$cur" in *127.0.0.1*) log "이미 이 서버 DB 사용 중"; exit 0 ;; esac
    cp "$ENVF" "$ENVF.bak-supabase"
    grep -q '^SUPABASE_DATABASE_URL=' "$ENVF" || echo "SUPABASE_DATABASE_URL=$cur" >> "$ENVF"
    sed -i "s|^DATABASE_URL=.*|DATABASE_URL=postgres://shareinfo:$PW@127.0.0.1:5432/shareinfo|" "$ENVF"
    systemctl restart shareinfo
    for i in $(seq 1 20); do
      [ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 http://127.0.0.1:3000/api/health)" = 200 ] && { log "전환 완료 — 사이트가 이 서버 DB 사용"; exit 0; }
      sleep 6
    done
    log "새 DB 로 사이트가 안 떠서 Supabase 로 되돌림"
    cp "$ENVF.bak-supabase" "$ENVF" && systemctl restart shareinfo
    exit 1
    ;;
  *) log "모르는 단계"; exit 1 ;;
esac
