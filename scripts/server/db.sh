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

# ── 12/26: DB 를 두 번째 무료 AMD 서버(shareinfo-db)로 — 사이트와 DB 가 CPU 몫(1/8)을 나눠 쓰다 자주 모자람 ──
#  replica-N : 새 서버에 같은 버전 Postgres 설치 → 이 서버 DB 를 실시간 복제 (사이트는 계속 이 서버 DB)
#  move-N    : 이 서버 DB 를 멈추고 새 서버를 주 DB 로 → 5432 로 오는 접속(사이트·GitHub 수집)을 새 서버로 넘겨줌
#              (사이트 주소·GitHub 비밀값은 그대로). 안 되면 바로 이 서버 DB 로 되돌림
#  back-N    : 넘겨주기를 끄고 이 서버 DB 로 되돌림 (move 뒤 새 서버에 쓰인 것은 빠짐)
NEWDB=10.0.0.0 # 새 서버 내부 IP (oci-db 작업 결과)
SSHK=/root/.ssh/shareinfo-db
RPF=/root/shareinfo-repl-pass
on_new() { ssh -i "$SSHK" -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=15 "ubuntu@$NEWDB" "$@"; }
old_ip() { hostname -I | awk '{print $1}'; }
pgv() { ls /usr/lib/postgresql | sort -n | tail -1; }

replica() {
  V=$(pgv); local me; me=$(old_ip)
  on_new true || { log "새 서버($NEWDB)에 접속 못 함"; return 1; }
  log "새 서버 접속 OK · Postgres $V 설치 확인"
  on_new "sudo bash -s" <<EOS
set -e
export DEBIAN_FRONTEND=noninteractive
if [ ! -x /usr/lib/postgresql/$V/bin/postgres ]; then
  apt-get update -qq && apt-get install -y -qq postgresql-common ca-certificates >/dev/null
  /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y >/dev/null 2>&1
  apt-get install -y -qq postgresql-$V >/dev/null
fi
# 오라클 우분투 기본 방화벽은 22 만 열림 → 이 서버(웹)에서 오는 5432 만 허용
iptables -C INPUT -p tcp -s $me --dport 5432 -j ACCEPT 2>/dev/null || iptables -I INPUT 1 -p tcp -s $me --dport 5432 -j ACCEPT
netfilter-persistent save >/dev/null 2>&1 || true
EOS
  log "설치·방화벽 OK"
  # 복제 계정 (비밀번호는 이 서버 root 파일과 새 서버 postgres 의 .pgpass 에만)
  [ -s "$RPF" ] || (umask 077; openssl rand -hex 24 > "$RPF")
  local rp; rp=$(cat "$RPF") conf=/etc/postgresql/$V/main
  sudo -u postgres psql -qtAc "SELECT 1 FROM pg_roles WHERE rolname='replicator'" | grep -q 1 || sudo -u postgres psql -qc "CREATE ROLE replicator REPLICATION LOGIN"
  sudo -u postgres psql -qc "ALTER ROLE replicator PASSWORD '$rp'" >/dev/null
  grep -q "^host replication replicator $NEWDB/32" "$conf/pg_hba.conf" || echo "host replication replicator $NEWDB/32 scram-sha-256" >> "$conf/pg_hba.conf"
  sudo -u postgres psql -qc "SELECT pg_reload_conf()" >/dev/null
  log "wal_level $(sudo -u postgres psql -qtAc 'SHOW wal_level') · max_wal_senders $(sudo -u postgres psql -qtAc 'SHOW max_wal_senders')"
  # 설정은 이 서버 것 그대로 (복제본은 max_connections 등이 같거나 커야 함) + 메모리만 새 서버에 맞게
  local cfg hba; cfg=$(base64 -w0 "$conf/conf.d/shareinfo.conf"); hba=$(base64 -w0 "$conf/pg_hba.conf")
  echo "$me:5432:replication:replicator:$rp" | on_new "sudo -u postgres bash -c 'umask 077; cat > /var/lib/postgresql/.pgpass'"
  on_new "sudo bash -s" <<EOS
set -e
C=/etc/postgresql/$V/main
systemctl stop postgresql
mkdir -p \$C/conf.d
echo $cfg | base64 -d > \$C/conf.d/shareinfo.conf
echo $hba | base64 -d > \$C/pg_hba.conf
echo "host shareinfo shareinfo $me/32 scram-sha-256" >> \$C/pg_hba.conf
printf "shared_buffers = 256MB\neffective_cache_size = 640MB\n" > \$C/conf.d/zz-dbhost.conf
chown -R postgres:postgres \$C
rm -rf /var/lib/postgresql/$V/main
sudo -u postgres /usr/lib/postgresql/$V/bin/pg_basebackup -d "host=$me user=replicator sslmode=disable passfile=/var/lib/postgresql/.pgpass" -D /var/lib/postgresql/$V/main -R -X stream -c fast -r 15M
systemctl start postgresql
EOS
  sleep 5
  local st; st=$(sudo -u postgres psql -qtAc "SELECT state || ' · 밀림 ' || pg_size_pretty(pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn)) FROM pg_stat_replication WHERE client_addr = '$NEWDB'")
  [ -n "$st" ] || { log "복제 연결 안 됨"; return 1; }
  log "복제 중: $st · 새 서버 크기 $(on_new "sudo du -sh /var/lib/postgresql/$V/main | cut -f1")"
}

proxy_units() {
  local px; px=$(ls /usr/lib/systemd/systemd-socket-proxyd /lib/systemd/systemd-socket-proxyd 2>/dev/null | head -1)
  [ -n "$px" ] || { log "systemd-socket-proxyd 없음"; return 1; }
  printf '[Unit]\nDescription=shareinfo DB 넘겨주기 (5432 → %s)\n[Socket]\nListenStream=5432\n[Install]\nWantedBy=sockets.target\n' "$NEWDB" > /etc/systemd/system/shareinfo-dbproxy.socket
  printf '[Unit]\nRequires=shareinfo-dbproxy.socket\nAfter=shareinfo-dbproxy.socket\n[Service]\nExecStart=%s --connections-max=200 %s:5432\n' "$px" "$NEWDB" > /etc/systemd/system/shareinfo-dbproxy.service
  systemctl daemon-reload
}

back_to_old() {
  systemctl disable --now shareinfo-dbproxy.socket shareinfo-dbproxy.service >/dev/null 2>&1 || true
  systemctl enable -q postgresql && systemctl start postgresql
}

move() {
  V=$(pgv)
  local lag; lag=$(sudo -u postgres psql -qtAc "SELECT pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn) FROM pg_stat_replication WHERE client_addr = '$NEWDB' AND state = 'streaming'")
  [ -n "$lag" ] && [ "${lag%.*}" -lt 16777216 ] || { log "복제가 안 따라옴 (밀림 '$lag') — 전환 안 함"; return 1; }
  proxy_units
  log "이 서버 DB 멈춤 (남은 기록은 새 서버로 다 보내고 멈춤)"
  systemctl stop postgresql
  local last; last=$("/usr/lib/postgresql/$V/bin/pg_controldata" "/var/lib/postgresql/$V/main" | awk -F': *' '/Latest checkpoint location/ {print $2}')
  local ok=0
  for i in $(seq 1 30); do
    [ "$(on_new "sudo -u postgres psql -qtAc \"SELECT pg_wal_lsn_diff(pg_last_wal_replay_lsn(), '$last') >= 0\"")" = t ] && { ok=1; break; }
    sleep 2
  done
  [ "$ok" = 1 ] || { log "새 서버가 마지막 기록($last)을 못 받음 — 되돌림"; back_to_old; return 1; }
  on_new "sudo -u postgres psql -qtAc 'SELECT pg_promote()'" | grep -q t || { log "새 서버 주 DB 전환 실패 — 되돌림"; back_to_old; return 1; }
  systemctl disable -q postgresql
  systemctl enable --now shareinfo-dbproxy.socket
  sleep 3
  local pw; pw=$(cat "$PWF")
  local r; r=$(PGPASSWORD=$pw psql -h 127.0.0.1 -U shareinfo -d shareinfo -qtAc "SELECT pg_is_in_recovery()::text || ' ' || (SELECT count(*) FROM products)" 2>&1 || true)
  case "$r" in false\ *) log "넘겨주기 OK (새 서버 주 DB, 상품 ${r#false })" ;; *) log "넘겨주기로 접속 안 됨 ($r) — 되돌림"; back_to_old; return 1 ;; esac
  for i in $(seq 1 10); do
    [ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 http://127.0.0.1:3000/api/health)" = 200 ] && { log "전환 완료 — 사이트가 새 서버 DB 사용"; return 0; }
    sleep 6
  done
  log "사이트 health 가 안 돌아와서 사이트 재시작"
  systemctl restart shareinfo; sleep 30
  [ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 http://127.0.0.1:3000/api/health)" = 200 ] && { log "재시작 뒤 OK"; return 0; }
  log "그래도 안 됨 — 되돌림"; back_to_old; systemctl restart shareinfo; return 1
}

case "$PHASE" in
  replica-*) replica ;;
  move-*) move ;;
  back-*) back_to_old; log "이 서버 DB 로 되돌림" ;;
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
