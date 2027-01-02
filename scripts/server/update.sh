#!/usr/bin/env bash
# 셰어인포 자동 배포: GitHub main 에 새 커밋이 있으면 새 폴더에 받아 빌드 → 바꿔 끼우고 재시작 (5분마다, 타이머)
# 수집 스크립트·문서만 바뀐 커밋은 빌드하지 않음 (넷리파이 때와 같은 규칙). --force 면 무조건 빌드.
set -euo pipefail
BASE=/opt/shareinfo
REPO=https://github.com/conamx/cocoupang.git
ENVF=/etc/shareinfo.env
LOCK=/run/shareinfo-update.lock
exec 9>"$LOCK"; flock -n 9 || exit 0

# 이 스크립트도 GitHub 의 최신 버전으로 스스로 바꿈 (서버에 다시 들어가지 않아도 배포 방식 개선이 반영되게)
SELF=/usr/local/bin/shareinfo-update
RAW=https://raw.githubusercontent.com/conamx/cocoupang/main/scripts/server
if [ "${SHAREINFO_SELF_UPDATED:-}" != 1 ] && [ -w "$SELF" ]; then
  TMP=$(mktemp)
  if curl -fsSL "$RAW/update.sh?t=$(date +%s)" -o "$TMP" && bash -n "$TMP" && ! cmp -s "$TMP" "$SELF"; then
    install -m 755 "$TMP" "$SELF"; rm -f "$TMP"
    flock -u 9
    echo "배포 스크립트 새 버전으로 교체 → 다시 실행"
    SHAREINFO_SELF_UPDATED=1 exec "$SELF" "$@"
  fi
  rm -f "$TMP"
fi

# 재시작이 오래 걸리지 않게: 멈춘 사이트는 10초만 기다리고 끔 (기본 90초 → 그동안 사이트가 꺼져 있었음)
DROP=/etc/systemd/system/shareinfo.service.d/stop.conf
if [ ! -f "$DROP" ]; then
  mkdir -p "$(dirname "$DROP")"; printf '[Service]\nTimeoutStopSec=10\n' > "$DROP"; systemctl daemon-reload
fi

# 12/19: 오라클이 빼앗는 CPU 비율(steal %, 5초 측정). 무료 CPU 몫을 다 쓰면 90% 안팎 → 이땐 재시작 대신 봇을 늦춤
#        (CPU 대기 지표 PSI 는 1% 로 묶은 에이전트 때문에 전체 값은 늘 100%, 사이트만의 값은 늘 0 이라 못 씀)
st_pct() { local a b t=0 i; a=($(head -1 /proc/stat)); sleep 5; b=($(head -1 /proc/stat))
  for i in 1 2 3 4 5 6 7 8; do t=$((t + b[i] - a[i])); done; echo $(( t > 0 ? 100 * (b[8] - a[8]) / t : 0 )); }
ST=$(st_pct 2>/dev/null || echo 0)
# 자동 점검 (5분마다): DB 까지 다녀오는 /api/health 가 두 번 연속 응답이 없거나 503 이면 사이트 재시작.
# 11/24 — DB 연결이 전부 응답 없이 묶여 캐시 안 된 상세페이지가 계속 멈춘 일이 있어서. 404(점검 주소가 아직 없는 버전)는 정상으로 봄.
if systemctl is-active -q shareinfo; then
  bad=0
  for i in 1 2; do
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 http://127.0.0.1:3000/api/health || true)
    case "$code" in 000|503|504) bad=$((bad + 1)); sleep 10 ;; *) break ;; esac
  done
  # 12/19: CPU 가 모자라 느린 거면(오라클이 CPU 를 빼앗음 st 90%) 재시작은 캐시만 날리고 더 느려짐 → 그땐 재시작 안 함
  if [ "$bad" -ge 2 ] && [ "${ST:-0}" -ge 50 ]; then
    logger -t shareinfo-watchdog "health check failed but CPU starved (steal $ST%), not restarting"
  elif [ "$bad" -ge 2 ]; then
    echo "자동 점검: 사이트가 DB 응답을 못 받음 → 재시작"
    logger -t shareinfo-watchdog "health check failed twice, restarting shareinfo"
    systemctl restart shareinfo || true
  fi
fi

# 접속 기록 + 검색 봇 방문 요약 (12/2): 네이버가 11월 장애 뒤 다시 수집하지 않아서, 봇이 실제로 오는지·무슨 응답을 받는지 보려고.
#  - 11/24 load.sh 가 실패한 이유: 설정 확인(caddy validate)을 root 로 돌리면서 기록 파일을 root 소유로 만들어 Caddy 가 못 열었음
#    → 파일을 먼저 만들고 caddy 소유로 바꾼 뒤 확인·적용. 적용이 안 되면 원래 설정으로 되돌리고 다시 시도하지 않음.
#  - 함께: 서버 IP 로 바로 들어오는 요청(:80)은 사이트를 그대로 보여주지 말고 도메인으로 넘김 (같은 내용이 두 주소로 보이지 않게)
CF=/etc/caddy/Caddyfile
ALOG=/var/log/caddy/access.log
SDIR=/var/lib/shareinfo
mkdir -p "$SDIR"
if [ -f "$CF" ] && ! grep -q 'access.log' "$CF" && [ ! -f "$SDIR/no-access-log" ]; then
  mkdir -p /var/log/caddy && touch "$ALOG" && chown -R caddy:caddy /var/log/caddy
  cp "$CF" "$CF.bak-log"
  python3 - "$CF" <<'PY'
import re, sys
p = sys.argv[1]; s = open(p).read()
s = re.sub(r"(?m)^shareinfo\.co\.kr \{\n", "shareinfo.co.kr {\n\tlog {\n\t\toutput file /var/log/caddy/access.log\n\t\tformat json\n\t}\n", s, count=1)
s = re.sub(r":80 \{\n\treverse_proxy 127\.0\.0\.1:3000\n\}", ":80 {\n\tredir https://shareinfo.co.kr{uri} permanent\n}", s)
open(p, "w").write(s)
PY
  if caddy validate --config "$CF" --adapter caddyfile >/dev/null 2>&1 && chown -R caddy:caddy /var/log/caddy && systemctl reload caddy; then
    echo "접속 기록 켬"
  else
    cp "$CF.bak-log" "$CF"; chown -R caddy:caddy /var/log/caddy; systemctl reload caddy || true
    journalctl -u caddy -n 8 --no-pager > "$SDIR/caddy-log-error.txt" 2>&1 || true
    touch "$SDIR/no-access-log"
    echo "접속 기록 켜기 실패 → 원래 설정으로 되돌림"
  fi
fi
# 12/19: CPU 가 모자랄 때만 봇들에게 429 "나중에 다시" — 막지는 않음. 평소엔 그대로 통과.
#        네이버·구글·챗GPT 봇은 항상 통과 (사용자 요청). 처음엔 Exa 만이었다가 전체 봇으로 넓힘
#        Caddy 는 표시 파일이 있을 때만 429 (파일만 켜고 끄면 되니 Caddy 재적용 없음). 넣기 실패하면 되돌리고 다시 안 함
# 표시 파일은 Caddy 가 볼 수 있는 곳에 ($SDIR 은 shareinfo 전용 750 이라 Caddy 가 못 봄)
FL=/var/lib/shareinfo-flags; mkdir -p "$FL"; chmod 755 "$FL"; rm -f "$SDIR/throttle-exa"
if [ -f "$CF" ] && grep -q 'root /var/lib/shareinfo$' "$CF"; then
  cp "$CF" "$CF.bak-exa2"; sed -i 's#root /var/lib/shareinfo$#root /var/lib/shareinfo-flags#' "$CF"
  caddy validate --config "$CF" --adapter caddyfile >/dev/null 2>&1 && systemctl reload caddy || { cp "$CF.bak-exa2" "$CF"; systemctl reload caddy || true; }
fi
if [ -f "$CF" ] && ! grep -q 'throttle-exa' "$CF" && [ ! -f "$SDIR/no-throttle-exa" ]; then
  cp "$CF" "$CF.bak-exa"
  python3 - "$CF" <<'PY'
import re, sys
p = sys.argv[1]; s = open(p).read()
blk = ("\t@exa_throttle {\n\t\theader_regexp bot User-Agent (?i)(bot/|bot;|crawl|spider|slurp|[+]https?://)\n\t\tnot header_regexp keep User-Agent (?i)(yeti|naver|google|gptbot|chatgpt|oai-searchbot)\n\t\tfile {\n\t\t\troot /var/lib/shareinfo-flags\n\t\t\ttry_files /throttle-exa\n\t\t}\n\t}\n"
       "\theader @exa_throttle Retry-After 1800\n\trespond @exa_throttle 429\n")
s = re.sub(r"(?m)^shareinfo\.co\.kr \{\n", lambda m: m.group(0) + blk, s, count=1)
open(p, "w").write(s)
PY
  if grep -q 'throttle-exa' "$CF" && caddy validate --config "$CF" --adapter caddyfile >/dev/null 2>&1 && systemctl reload caddy; then
    echo "Exa 조절 넣음"
  else
    cp "$CF.bak-exa" "$CF"; systemctl reload caddy || true; touch "$SDIR/no-throttle-exa"
    echo "Exa 조절 넣기 실패 → 원래 설정으로 되돌림"
  fi
fi
# 12/20: 브라우저로 꾸민 수집기(그림·글꼴은 안 받고 페이지만 수천 개)도 CPU 모자랄 때만 같이 늦춤
# 12/21: IP 대역이 하루 만에 바뀌어서(23.26.47 → 23.27.243 등) 대신 "PC 크롬인데 한국어 설정이 없음"으로 가림
#        (한국 쇼핑 사이트라 실제 사람은 거의 다 ko. 영어로 쓰는 사람도 CPU 막힐 때만 잠깐 늦춰질 뿐)
if [ -f "$CF" ] && grep -q 'respond @exa_throttle 429' "$CF" && ! grep -q 'fake_throttle' "$CF" && [ ! -f "$SDIR/no-fake-throttle" ]; then
  cp "$CF" "$CF.bak-fake"
  python3 - "$CF" <<'PY'
import sys
p = sys.argv[1]; s = open(p).read()
blk = ("\t@fake_throttle {\n\t\theader_regexp fua User-Agent (Windows.NT|Macintosh).*Chrome/\n\t\tnot header_regexp lang Accept-Language (?i)ko\n\t\tfile {\n\t\t\troot /var/lib/shareinfo-flags\n\t\t\ttry_files /throttle-exa\n\t\t}\n\t}\n"
       "\theader @fake_throttle Retry-After 1800\n\trespond @fake_throttle 429\n")
s = s.replace("\trespond @exa_throttle 429\n", "\trespond @exa_throttle 429\n" + blk, 1)
open(p, "w").write(s)
PY
  if grep -q 'fake_throttle' "$CF" && caddy validate --config "$CF" --adapter caddyfile >/dev/null 2>&1 && systemctl reload caddy; then
    echo "꾸민 수집기 조절 넣음"
  else
    cp "$CF.bak-fake" "$CF"; systemctl reload caddy || true; touch "$SDIR/no-fake-throttle"
  fi
fi
if [ -f "$CF" ] && grep -q 'remote_ip 23.26.47.0/24 222.141.5.0/24' "$CF" && [ ! -f "$SDIR/no-fake-lang" ]; then
  cp "$CF" "$CF.bak-fake2"
  python3 - "$CF" <<'PY'
import sys
p = sys.argv[1]; s = open(p).read()
s = s.replace("\t\tremote_ip 23.26.47.0/24 222.141.5.0/24\n", "\t\theader_regexp fua User-Agent (Windows.NT|Macintosh).*Chrome/\n\t\tnot header_regexp lang Accept-Language (?i)ko\n")
open(p, "w").write(s)
PY
  caddy validate --config "$CF" --adapter caddyfile >/dev/null 2>&1 && systemctl reload caddy && echo "꾸민 수집기 기준 바꿈" || { cp "$CF.bak-fake2" "$CF"; systemctl reload caddy || true; touch "$SDIR/no-fake-lang"; }
fi
# 12/21: 꾸민 수집기(PC 크롬·한국어 설정 없음, 하루 1만 페이지 넘게 긁어 감)는 CPU 와 상관없이 항상 429 "나중에 다시".
#        사람·네이버·구글·챗GPT·구글 페이지 속도 측정(lighthouse)은 통과. 사용자 동의 받음
if [ -f "$CF" ] && grep -q '@fake_throttle {' "$CF" && ! grep -q 'ua_keep2' "$CF" && [ ! -f "$SDIR/no-fake-always" ]; then
  cp "$CF" "$CF.bak-fake3"
  python3 - "$CF" <<'PY'
import re, sys
p = sys.argv[1]; s = open(p).read()
new = ("\t@fake_throttle {\n\t\theader_regexp fua User-Agent (Windows.NT|Macintosh|X11).*Chrome/\n"
       "\t\tnot header_regexp lang Accept-Language (?i)ko\n"
       "\t\tnot header_regexp ua_keep2 User-Agent (?i)(yeti|naver|google|gptbot|chatgpt|oai-searchbot|lighthouse)\n\t}\n")
s = re.sub(r"\t@fake_throttle \{\n.*?\n\t\}\n", lambda m: new, s, count=1, flags=re.S)
open(p, "w").write(s)
PY
  if grep -q 'ua_keep2' "$CF" && caddy validate --config "$CF" --adapter caddyfile >/dev/null 2>&1 && systemctl reload caddy; then
    echo "꾸민 수집기 항상 늦춤"
  else
    cp "$CF.bak-fake3" "$CF"; systemctl reload caddy || true; touch "$SDIR/no-fake-always"
  fi
fi
# 12/21: 리눅스 PC 크롬(X11)으로 바꿔 온 수집기도 같은 기준. 안드로이드 폰은 X11 이 없어 통과. 사용자 동의 받음
if [ -f "$CF" ] && grep -q 'fua User-Agent (Windows.NT|Macintosh).\*Chrome/' "$CF" && [ ! -f "$SDIR/no-fake-linux" ]; then
  cp "$CF" "$CF.bak-fake4"
  sed -i 's#fua User-Agent (Windows.NT|Macintosh).\*Chrome/#fua User-Agent (Windows.NT|Macintosh|X11).*Chrome/#' "$CF"
  caddy validate --config "$CF" --adapter caddyfile >/dev/null 2>&1 && systemctl reload caddy && echo "리눅스 크롬 수집기도 늦춤" \
    || { cp "$CF.bak-fake4" "$CF"; systemctl reload caddy || true; touch "$SDIR/no-fake-linux"; }
fi
# 12/23 에 넣었던 "영어 설정이라도 Sec-Fetch 보내면 통과" 예외는 12/24 에 없앰 — 위장 수집기가 Sec-Fetch 도 보내고 IP 를 수천 개로 돌림.
#   사용자 요청: 영어 설정 데스크톱 크롬은 전부 429 (한국어 설정·검색봇·휴대폰은 통과)
if [ -f "$CF" ] && grep -q 'not header_regexp sfm Sec-Fetch-Mode' "$CF" && [ ! -f "$SDIR/no-fake-allen" ]; then
  cp "$CF" "$CF.bak-fake7"
  sed -i '/^\t\tnot header_regexp sfm Sec-Fetch-Mode \.$/d' "$CF"
  if ! grep -q 'sfm Sec-Fetch-Mode' "$CF" && caddy validate --config "$CF" --adapter caddyfile >/dev/null 2>&1 && systemctl reload caddy; then
    echo "영어 설정 데스크톱 크롬 전부 늦춤"
  else
    cp "$CF.bak-fake7" "$CF"; systemctl reload caddy || true; touch "$SDIR/no-fake-allen"
  fi
fi
# 12/23: Exa 봇(ExaUser 시간당 4,800번)이 몰릴 때 CPU 부족이 겹침 → CPU 와 상관없이 항상 429. 사용자 동의 받음
if [ -f "$CF" ] && grep -q 'respond @fake_throttle 429' "$CF" && ! grep -q 'exa_always' "$CF" && [ ! -f "$SDIR/no-exa-always" ]; then
  cp "$CF" "$CF.bak-exa2"
  python3 - "$CF" <<'PY'
import sys
p = sys.argv[1]; s = open(p).read()
blk = ("\t@exa_always header_regexp exa User-Agent (?i)(exauser|exasearchbot|exa\\.ai)\n"
       "\theader @exa_always Retry-After 1800\n\trespond @exa_always 429\n")
s = s.replace("\trespond @fake_throttle 429\n", "\trespond @fake_throttle 429\n" + blk, 1)
open(p, "w").write(s)
PY
  if grep -q 'exa_always' "$CF" && caddy validate --config "$CF" --adapter caddyfile >/dev/null 2>&1 && systemctl reload caddy; then
    echo "Exa 항상 늦춤"
  else
    cp "$CF.bak-exa2" "$CF"; systemctl reload caddy || true; touch "$SDIR/no-exa-always"
  fi
fi
# 12/23: 위장 수집기(맥 크롬·영어, 시간당 4,000번, 그림·글꼴 안 받음)가 Sec-Fetch 도 보내서 위 예외로 통과함
#        → 그 데이터센터 대역만 429 (한국어 설정·검색봇은 통과). 다른 대역으로 옮기면 서버 자원 진단의 '대역'을 보고 추가
if [ -f "$CF" ] && grep -q 'respond @exa_always 429' "$CF" && ! grep -q 'fake_ip' "$CF" && [ ! -f "$SDIR/no-fake-ip" ]; then
  cp "$CF" "$CF.bak-fake6"
  python3 - "$CF" <<'PY'
import sys
p = sys.argv[1]; s = open(p).read()
blk = ("\t@fake_ip {\n\t\tremote_ip 23.27.243.0/24 23.26.61.0/24 168.199.145.0/24\n"
       "\t\tnot header_regexp lang3 Accept-Language (?i)ko\n"
       "\t\tnot header_regexp ua_keep3 User-Agent (?i)(yeti|naver|google|gptbot|chatgpt|oai-searchbot|lighthouse)\n\t}\n"
       "\theader @fake_ip Retry-After 1800\n\trespond @fake_ip 429\n")
s = s.replace("\trespond @exa_always 429\n", "\trespond @exa_always 429\n" + blk, 1)
open(p, "w").write(s)
PY
  if grep -q 'fake_ip' "$CF" && caddy validate --config "$CF" --adapter caddyfile >/dev/null 2>&1 && systemctl reload caddy; then
    echo "위장 수집기 대역 늦춤"
  else
    cp "$CF.bak-fake6" "$CF"; systemctl reload caddy || true; touch "$SDIR/no-fake-ip"
  fi
fi
# 1/2: SEO 분석용 봇(Semrush·Ahrefs, 합쳐 하루 최대 8,500번)도 항상 429 — 방문자를 데려오지 않는데 CPU 를 씀. 검색·AI 봇은 그대로 통과. 사용자 동의 받음
if [ -f "$CF" ] && grep -q '@exa_always header_regexp exa User-Agent (?i)(exauser|' "$CF" && ! grep -q 'semrushbot' "$CF" && [ ! -f "$SDIR/no-seo-bots" ]; then
  cp "$CF" "$CF.bak-seo"
  sed -i '/@exa_always header_regexp exa User-Agent/s/(exauser|/(semrushbot|ahrefsbot|exauser|/' "$CF"
  if grep -q 'semrushbot' "$CF" && caddy validate --config "$CF" --adapter caddyfile >/dev/null 2>&1 && systemctl reload caddy; then
    echo "SEO 분석 봇 늦춤"
  else
    cp "$CF.bak-seo" "$CF"; systemctl reload caddy || true; touch "$SDIR/no-seo-bots"
  fi
fi
# 1/2: 사람인 척하는 수집기 2개(3시간 반에 15,700번, CPU 부족과 겹침)도 항상 429. 사용자 동의 받음
#      ① 영어 설정 아이폰 크롬 125 (서버 3대) ② 브라우저 이름이 "Mozilla/5.0" 뿐인 접속. 한국어 설정 휴대폰·검색봇은 통과
if [ -f "$CF" ] && grep -q 'respond @exa_always 429' "$CF" && ! grep -q 'fake_phone' "$CF" && [ ! -f "$SDIR/no-fake-phone" ]; then
  cp "$CF" "$CF.bak-phone"
  python3 - "$CF" <<'PY'
import sys
p = sys.argv[1]; s = open(p).read()
blk = ("\t@fake_phone {\n\t\theader_regexp phone User-Agent \"iPhone OS 17_5_1 .*CriOS/125[.]0[.]6422[.]51 \"\n"
       "\t\tnot header_regexp lang4 Accept-Language (?i)ko\n\t}\n"
       "\theader @fake_phone Retry-After 1800\n\trespond @fake_phone 429\n"
       "\t@bare_ua header User-Agent \"Mozilla/5.0\"\n"
       "\theader @bare_ua Retry-After 1800\n\trespond @bare_ua 429\n")
s = s.replace("\trespond @exa_always 429\n", "\trespond @exa_always 429\n" + blk, 1)
open(p, "w").write(s)
PY
  if grep -q 'fake_phone' "$CF" && caddy validate --config "$CF" --adapter caddyfile >/dev/null 2>&1 && systemctl reload caddy; then
    echo "위장 아이폰·이름 없는 수집기 늦춤"
  else
    cp "$CF.bak-phone" "$CF"; systemctl reload caddy || true; touch "$SDIR/no-fake-phone"
  fi
fi
# 1/2: DB 비밀번호를 계속 찍어 보는 것 막기 — 한 주소가 5432 에 1분 60번 넘게 새로 접속하면 버림 (수집 작업은 접속을 계속 재사용해서 여기 안 걸림)
N5432=$(iptables -L INPUT -n --line-numbers 2>/dev/null | awk '/ACCEPT/ && /dpt:5432/ && !n {n = $1} END {print n}' || true)
if [ -n "$N5432" ] && ! iptables -S INPUT | grep 'hashlimit-name dbnew' >/dev/null; then
  if iptables -I INPUT "$N5432" -p tcp --dport 5432 -m state --state NEW -m hashlimit --hashlimit-name dbnew --hashlimit-mode srcip --hashlimit-above 60/min --hashlimit-burst 60 -j DROP; then
    netfilter-persistent save >/dev/null 2>&1 || true; echo "DB 접속 횟수 제한"
  fi
fi
# 12/31: Meta AI 검색 봇(meta-webindexer)이 위장 수집기 규칙에 걸려 하루 290번 전부 429 → 통과 목록에 추가 (AI 봇은 막지 않기로 함)
if [ -f "$CF" ] && grep -q 'not header_regexp ua_keep' "$CF" && ! grep -q 'meta-webindexer' "$CF" && [ ! -f "$SDIR/no-meta-keep" ]; then
  cp "$CF" "$CF.bak-meta"
  sed -i '/not header_regexp \(keep\|ua_keep2\|ua_keep3\) User-Agent/s/oai-searchbot/oai-searchbot|meta-webindexer/' "$CF"
  if grep -q 'meta-webindexer' "$CF" && caddy validate --config "$CF" --adapter caddyfile >/dev/null 2>&1 && systemctl reload caddy; then
    echo "Meta AI 검색 봇 통과"
  else
    cp "$CF.bak-meta" "$CF"; systemctl reload caddy || true; touch "$SDIR/no-meta-keep"
  fi
fi
# 이미 Exa 만 늦추던 설정이면 봇 전체 기준으로 바꿈 (안 되면 되돌림)
if [ -f "$CF" ] && grep -q 'header User-Agent \*ExaUser\*' "$CF" && [ ! -f "$SDIR/no-bots-widen" ]; then
  cp "$CF" "$CF.bak-bots"
  python3 - "$CF" <<'PY'
import sys
p = sys.argv[1]; s = open(p).read()
s = s.replace("\t\theader User-Agent *ExaUser*\n", "\t\theader_regexp bot User-Agent (?i)(bot/|bot;|crawl|spider|slurp|[+]https?://)\n\t\tnot header_regexp keep User-Agent (?i)(yeti|naver|google|gptbot|chatgpt|oai-searchbot)\n")
open(p, "w").write(s)
PY
  caddy validate --config "$CF" --adapter caddyfile >/dev/null 2>&1 && systemctl reload caddy && echo "봇 조절 넓힘" || { cp "$CF.bak-bots" "$CF"; systemctl reload caddy || true; touch "$SDIR/no-bots-widen"; }
fi
# 12/28: 배포 때 사이트가 다시 켜지는 몇 초 동안 502 가 남 (하루 6건, 네이버봇도 1건) → Caddy 가 최대 25초 기다렸다 넘기게
if [ -f "$CF" ] && ! grep -q lb_try_duration "$CF" && [ ! -f "$SDIR/no-lbtry" ]; then
  cp "$CF" "$CF.bak-lbtry"
  python3 - "$CF" <<'PY'
import re, sys
p = sys.argv[1]; s = open(p).read()
s = re.sub(r"(?m)^(\t+)reverse_proxy 127\.0\.0\.1:3000$", lambda m: f"{m.group(1)}reverse_proxy 127.0.0.1:3000 {{\n{m.group(1)}\tlb_try_duration 25s\n{m.group(1)}\tlb_try_interval 500ms\n{m.group(1)}}}", s)
open(p, "w").write(s)
PY
  caddy validate --config "$CF" --adapter caddyfile >/dev/null 2>&1 && systemctl reload caddy && echo "배포 중 502 대신 기다리기" || { cp "$CF.bak-lbtry" "$CF"; systemctl reload caddy || true; touch "$SDIR/no-lbtry"; }
fi
if [ "${ST:-0}" -ge 50 ]; then
  [ -f "$FL/throttle-exa" ] || { touch "$FL/throttle-exa"; logger -t shareinfo-watchdog "CPU starved (steal $ST%): bots get 429"
    # 12/25: CPU 부족 때 무엇이 CPU 를 쓰는지 (2초 재서 상위 6개) → 원인을 찾아 줄이려고
    { echo "$(date -u +%m-%dT%H:%M) steal $ST%"; top -b -n 2 -d 2 -o %CPU -w 110 2>/dev/null | awk '/^top -/{n++} n==2' | sed -n '8,13p' | awk '{print "  "$9"% "$12}'; } >> "$SDIR/starved-top.log" 2>/dev/null || true
    tail -n 70 "$SDIR/starved-top.log" > "$SDIR/starved-top.tmp" 2>/dev/null && mv "$SDIR/starved-top.tmp" "$SDIR/starved-top.log"; }
elif [ "${ST:-0}" -lt 20 ] && [ -f "$FL/throttle-exa" ]; then
  rm -f "$FL/throttle-exa"; logger -t shareinfo-watchdog "CPU ok (steal $ST%): bots allowed"
fi
# 12/26: CPU 부족 때 appstreamcli 가 36% — 우분투가 하루 두 번 패키지 목록을 받을 때 데스크톱 앱 카탈로그(DEP-11)까지 받아 정리함.
#        서버엔 필요 없어서 그 카탈로그만 안 받게 (보안 업데이트는 그대로, 되돌리려면 이 파일 삭제)
NA=/etc/apt/apt.conf.d/99shareinfo-no-dep11
if [ ! -f "$NA" ]; then
  printf '%s\n' 'Acquire::IndexTargets::deb::DEP-11::DefaultEnabled "false";' 'Acquire::IndexTargets::deb::DEP-11-icons::DefaultEnabled "false";' \
    'Acquire::IndexTargets::deb::DEP-11-icons-small::DefaultEnabled "false";' 'Acquire::IndexTargets::deb::DEP-11-icons-hidpi::DefaultEnabled "false";' > "$NA" \
    && apt-config dump >/dev/null 2>&1 && echo "$(date -u) DEP-11 끔" >> "$SDIR/cpu-cap.log" || rm -f "$NA"
fi
# 12/19: 오라클 에이전트의 보안 점검 플러그인(oci-wlp)이 CPU 100% → 무료 CPU 몫(1/8)을 다 태워 DB 접속조차 시간 초과(st 94%).
#        그 프로세스가 속한 서비스에 CPU 5% 상한 (에이전트는 그대로 둠, 되돌리려면 CPUQuota= 로 비움)
P=$(pgrep -o -x oci-wlp || true)
if [ -n "$P" ]; then
  U=$(ps -o unit= -p "$P" | xargs || true)
  # 5% 도 무료 CPU 몫(약 1/8)의 큰 부분이라 1% 로 (평소 에이전트는 0.3% 안팎)
  if [ -n "$U" ] && [ "$(systemctl show -p CPUQuotaPerSecUSec --value "$U" 2>/dev/null)" != "10ms" ]; then
    systemctl set-property "$U" CPUQuota=1% && echo "$(date -u) CPUQuota 1% → $U" >> "$SDIR/cpu-cap.log" || true
  fi
  renice -n 19 -p $(pgrep -x oci-wlp) >/dev/null 2>&1 || true
fi
rm -f /var/lib/blog-header/diag.txt  # 12/19 임시 진단 파일 (공개 주소라 지움)
# 12/21: 디스크가 저절로 안 차게 — 하루 한 번
#  - 시스템 기록(journal)은 300MB 까지 (기본은 디스크의 10%=4GB 까지 커짐)
#  - 상품·품목 페이지 저장본 중 30일 동안 다시 안 만들어진 것(=한 달 넘게 아무도 안 본 페이지)은 지움.
#    이 페이지들은 미리 만든 게 아니라 누가 볼 때 만들어 저장하는 것(6시간마다 새로)이라 지워도 다음 방문 때 다시 만들어짐
#  - 남는 패키지(apt) 내려받기 보관분도 비움 (npm 보관분은 배포를 빠르게 하려고 둠)
JD=/etc/systemd/journald.conf.d/size.conf
if [ ! -f "$JD" ]; then
  mkdir -p "$(dirname "$JD")" && printf '[Journal]\nSystemMaxUse=300M\n' > "$JD" && systemctl restart systemd-journald || true
fi
if [ -z "$(find "$SDIR/disk-clean.stamp" -mmin -1380 2>/dev/null)" ]; then
  touch "$SDIR/disk-clean.stamp"
  APP="$(readlink -f "$BASE/current")/.next/server/app/coupang"
  if [ -d "$APP" ]; then
    # 상품 페이지(이름 끝이 -상품번호)와 품목 페이지(k/)만. 하락·카테고리처럼 빌드 때 만드는 페이지는 안 건드림
    n=$( { nice -n 19 find "$APP" -maxdepth 1 -type f -mtime +30 -regextype posix-extended -regex '.*-[0-9]{5,}\.(html|rsc|meta)' -print -delete
           [ ! -d "$APP/k" ] || nice -n 19 find "$APP/k" -type f -mtime +30 -regextype posix-extended -regex '.*\.(html|rsc|meta)' -print -delete; true; } 2>/dev/null | wc -l)
  fi
  apt-get clean -qq 2>/dev/null || true
  echo "$(date -u +%m-%dT%H:%M) 정리: 오래된 페이지 저장본 ${n:-0}개 · 디스크 $(df -h / | awk 'NR==2{print $3"/"$2" ("$5")"}')" >> "$SDIR/disk-clean.log"
  tail -n 30 "$SDIR/disk-clean.log" > "$SDIR/disk-clean.tmp" && mv "$SDIR/disk-clean.tmp" "$SDIR/disk-clean.log"
fi
# 12/15: 네이버 블로그 상단 시세판 (claude/blog-header 브랜치 — 사이트 코드와 별개, main 에 합치지 않음)
#        브랜치에 새 커밋이 오면 받아서 그 안의 install.sh 실행. 실패하면 1시간 뒤 다시 (Caddy 를 5분마다 건드리지 않게)
BH=$(git ls-remote "$REPO" refs/heads/claude/blog-header 2>/dev/null | cut -f1 || true)
if [ -n "$BH" ] && [ "$BH" != "$(cat "$SDIR/blog-header.sha" 2>/dev/null)" ] && [ -z "$(find "$SDIR/blog-header.fail" -mmin -60 2>/dev/null)" ]; then
  BT=$(mktemp -d)
  if git clone -q --depth 1 -b claude/blog-header "$REPO" "$BT/r"; then
    if { date '+%m-%d %H:%M'; bash "$BT/r/scripts/blog-header/install.sh"; } > "$SDIR/blog-header.txt" 2>&1; then
      echo "$BH" > "$SDIR/blog-header.sha"; rm -f "$SDIR/blog-header.fail"; echo "블로그 시세판 설치 완료"
    else
      touch "$SDIR/blog-header.fail"; echo "설치 실패 (1시간 뒤 다시)" >> "$SDIR/blog-header.txt"; echo "블로그 시세판 설치 실패"
    fi
  fi
  rm -rf "$BT"
fi
# 봇 방문 요약 (20분마다, 사이트의 /api/crawl-stats 로 보임 — 방문 수·응답 코드·주소만, IP 같은 개인정보 없음)
# 12/4: 접속 기록 파일이 100MB 마다 넘어가서 요약이 1~2시간치만 보였음 → 네이버·구글 방문만 따로 7일치 쌓아 둠
#       (네이버 '수집 요청'을 넣은 뒤 실제로 홈을 가져갔는지, 무슨 응답을 받았는지 날짜별로 확인하려고)
if [ -s "$ALOG" ] && { [ ! -f "$SDIR/crawl.json" ] || [ -n "$(find "$SDIR/crawl.json" -mmin +18)" ]; }; then
  DIAG_T0=$SECONDS
  # 12/9: 하루 10건쯤 나는 500 의 원인을 보려고 사이트 오류 로그 마지막 줄들 (DB 주소는 가림)
  journalctl -u shareinfo --since "-24h" --no-pager -o short-iso 2>/dev/null \
    | grep -iE "error|timeout|econn|fail|unhandled" | tail -n 30 \
    | sed -E 's#postgres(ql)?://[^ ]*#postgres://***#g; s/^(\S+) \S+ \S+: /\1 /' | cut -c1-300 > "$SDIR/app-errors.txt" || true
  # 12/13: DB 를 이 서버로 옮길지 정하려고 메모리·디스크 여유 (crawl-stats 의 "서버 자원")
  # 12/15: 디스크가 하루에 9.6G → 15G 로 늘어 어디가 크는지 (페이지 저장본 .next·DB·로그·지난 배포)
  # 12/19: 오라클이 CPU 를 빼앗는지(steal), 봇 늦춤이 켜졌는지, 최근 하루 기록
  { echo "CPU steal 5초: $ST% · 봇 늦춤: $([ -f /var/lib/shareinfo-flags/throttle-exa ] && echo 켜짐 || echo 꺼짐) · 늦춤 규칙 $(grep -c "_throttle {" "$CF" 2>/dev/null)개"
    journalctl -t shareinfo-watchdog --since "-24h" --no-pager -o short-iso 2>/dev/null | tail -6
    echo "CPU 부족 때 많이 쓴 프로세스 (최근):"; tail -n 21 "$SDIR/starved-top.log" 2>/dev/null
    echo "지난번 진단 만드는 데 걸린 시간: $(cat "$SDIR/diag-secs" 2>/dev/null || echo ?)초"
    # 12/26: DB 를 두 번째 무료 AMD 서버로 옮기려고 — 이 서버(root)가 새 서버에 접속할 키. 공개키만 보임 (GitHub Actions 가 새 서버에 넣음)
    [ -f /root/.ssh/shareinfo-db ] || { mkdir -p /root/.ssh; ssh-keygen -q -t ed25519 -N '' -C shareinfo-web -f /root/.ssh/shareinfo-db; }
    echo "DB 서버용 공개키: $(cat /root/.ssh/shareinfo-db.pub 2>/dev/null)"
    echo "이 서버 내부 IP: $(hostname -I | awk '{print $1}')"
    # 1/2: 보안 점검 — DB 비밀번호 틀린 횟수, 사이트 계정으로 도는 프로그램(node 말고 있으면 이상), 자동 보안 업데이트, SSH 비밀번호 로그인
    echo "보안: DB 접속 제한 규칙 $(iptables -S INPUT 2>/dev/null | grep -c 'hashlimit-name dbnew')개 · DB 비밀번호 틀림 $(cat /var/log/postgresql/*.log 2>/dev/null | grep -c 'password authentication failed')번 · 사이트 계정 프로그램 [$(ps -u shareinfo -o comm= 2>/dev/null | sort | uniq -c | xargs)] · 자동 보안 업데이트 $(systemctl is-active unattended-upgrades 2>/dev/null) · SSH $(sshd -T 2>/dev/null | grep -i '^passwordauthentication')"
    echo "디스크 정리 기록:"; tail -3 "$SDIR/disk-clean.log" 2>/dev/null
    # 12/20: 페이지를 가장 많이 연 "사람" 브라우저가 진짜 사람인지 (IP 수·대역, 그림·글꼴을 받는지, 들어온 곳·언어). IP 끝자리는 가림
    tail -n 60000 "$ALOG" 2>/dev/null | nice -n 19 python3 -c "$(cat <<'PY'
import sys, json, collections as C
bot = ("bot", "crawl", "spider", "slurp", "http")
pages = C.Counter(); rows = C.defaultdict(list)
for l in sys.stdin:
    try: j = json.loads(l); r = j["request"]; h = r.get("headers", {})
    except Exception: continue
    ua = (h.get("User-Agent") or [""])[0]
    if not ua or any(b in ua.lower() for b in bot): continue
    rows[ua].append((r.get("remote_ip", ""), r.get("uri", ""), (h.get("Referer") or [""])[0], (h.get("Accept-Language") or [""])[0][:12], bool(h.get("Sec-Fetch-Mode")), j.get("status"), ",".join(sorted(k for k in h if k not in ("Cookie", "Referer")))))
    if not r.get("uri", "").startswith("/_next/"): pages[ua] += 1
for ua, n in pages.most_common(2):
    rs = rows[ua]; ips = C.Counter(".".join(x[0].split(".")[:3]) + ".*" for x in rs)
    print(f"많이 연 브라우저: {ua[:90]}")
    print(f"  요청 {len(rs)} · 페이지 {n} · IP {len(set(x[0] for x in rs))}개 · 대역 {ips.most_common(3)}")
    print(f"  그림·글꼴·스크립트 받음 {sum(x[1].startswith('/_next/static') for x in rs)} · 들어온 곳 있음 {sum(bool(x[2]) for x in rs)} · 언어 {C.Counter(x[3] for x in rs).most_common(2)}")
    print(f"  진짜 브라우저 표시(Sec-Fetch) {sum(x[4] for x in rs)} · 429 받음 {sum(x[5] == 429 for x in rs)}")
    # 12/24: 위장 수집기와 진짜 크롬을 가를 헤더 찾기 — 페이지 요청이 보낸 헤더 이름 묶음 (많은 순 2개)
    for hs, c in C.Counter(x[6] for x in rs if not x[1].startswith("/_next/")).most_common(2): print(f"  헤더 {c}번: {hs[:400]}")
PY
)" || true
    # 12/30: utm_source=naver 를 붙이고 들어오는 방문(하루 390번)이 누구인지 — 주소·브라우저·IP 대역(끝자리 가림)·시간대
    grep -h 'utm_source=naver' "$ALOG" 2>/dev/null | tail -n 5000 | nice -n 19 python3 -c "$(cat <<'PY'
import sys, json, collections as C, time
rs = []
for l in sys.stdin:
    try: j = json.loads(l); r = j["request"]; h = r.get("headers", {})
    except Exception: continue
    rs.append((r.get("remote_ip", ""), r.get("uri", "").split("?")[0], (h.get("User-Agent") or [""])[0][:110], (h.get("Referer") or [""])[0][:60], bool(h.get("Sec-Fetch-Mode")), j.get("status"), time.strftime("%m-%d %H", time.gmtime(j.get("ts", 0) + 32400)), (h.get("Accept-Language") or [""])[0][:12], ",".join(sorted(k for k in h if k not in ("Cookie", "Referer")))))
print(f"utm_source=naver 방문: {len(rs)}번 · IP {len(set(x[0] for x in rs))}개 · 대역 {C.Counter('.'.join(x[0].split('.')[:3]) + '.*' for x in rs).most_common(3)}")
print(f"  주소 {C.Counter(x[1][:50] for x in rs).most_common(5)}")
print(f"  브라우저 {C.Counter(x[2] for x in rs).most_common(3)}")
print(f"  들어온 곳 {C.Counter(x[3] for x in rs).most_common(3)} · Sec-Fetch {sum(x[4] for x in rs)} · 응답 {C.Counter(x[5] for x in rs).most_common(3)} · 언어 {C.Counter(x[7] for x in rs).most_common(2)}")
print(f"  시간(한국) {sorted(C.Counter(x[6] for x in rs).items())[-12:]}")
for hs, c in C.Counter(x[8] for x in rs).most_common(1): print(f"  헤더 {c}번: {hs[:300]}")
PY
)" || true
    free -m; df -h / | tail -1; lsblk -d -o NAME,SIZE 2>/dev/null; nproc; ps -eo rss,comm --sort=-rss | head -6
    nice -n 19 du -xsh "$BASE"/releases/* /var/lib/postgresql /var/log /var/backups /root/.npm 2>/dev/null; journalctl --disk-usage 2>/dev/null
    echo "블로그 시세판:"; tail -4 "$SDIR/blog-header.txt" 2>/dev/null; ls -l --time-style=+%m-%d_%H:%M /var/lib/blog-header/*/ticker.png 2>/dev/null
    journalctl -u blog-header -n 12 --no-pager -o cat 2>/dev/null | grep -v "^blog-header.service\|^Failed to start\|^Starting\|^Finished" | tail -4; } > "$SDIR/server-res.txt" 2>&1 || true
  {
    # 방금 넘어간 기록 파일(30분 안)도 함께 읽어 넘어가는 사이에 빠지는 방문이 없게
    PREV=$(ls -1t /var/log/caddy/access-*.log* 2>/dev/null | head -1 || true)
    if [ -n "$PREV" ] && [ -n "$(find "$PREV" -mmin -30)" ]; then
      case "$PREV" in *.gz) zcat "$PREV" | tail -n 100000 || true ;; *) tail -n 100000 "$PREV" || true ;; esac
    fi
    tail -n 150000 "$ALOG"
  } | nice -n 10 python3 -c '
import json, sys, time, collections, os, urllib.parse
HIST = sys.argv[1]
SQH = os.path.join(os.path.dirname(HIST), "search-terms.jsonl")
now = time.time(); bots = ["yeti", "googlebot", "bingbot", "daum", "applebot", "gptbot", "claudebot", "bytespider", "ahrefsbot", "semrushbot", "meta-externalagent", "amazonbot", "site-audit", "baiduspider", "reflectionbot", "oai-searchbot", "chatgpt-user", "yandexbot", "perplexity", "dataforseobot", "exasearchbot", "meta-webindexer"]
def bot(ua):
    u = ua.lower()
    for b in bots:
        if b in u: return b
    return "사람/기타" if "mozilla" in u else "기타봇"
def kst(ts, f="%m-%d %H:%M"): return time.strftime(f, time.gmtime(ts + 9 * 3600))
win = {"1시간": 3600, "24시간": 86400}
out = {"만든 시각(한국)": kst(now, "%Y-%m-%d %H:%M")}
rows = []; obots = collections.Counter(); uas = collections.Counter(); pv = collections.Counter(); ips = set(); pua = collections.Counter(); refs = collections.Counter(); aip = collections.Counter()
sq = {}
vw = {}
import re
PID = re.compile(r"^/coupang/(?:[^/]*-)?([0-9]{5,})$")
for line in sys.stdin:
    try: r = json.loads(line)
    except Exception: continue
    req = r.get("request", {}); ua = (req.get("headers", {}).get("User-Agent") or [""])[0]
    b = bot(ua)
    rows.append((r.get("ts", 0), b, r.get("status", 0), r.get("duration", 0), req.get("uri", "")))
    if b == "사람/기타" and now - r.get("ts", 0) <= 3600: uas[ua[:120]] += 1
    if b == "기타봇" and now - r.get("ts", 0) <= 3600: obots[ua[:120]] += 1
    # 12/9: 사람·기타 요청 수는 화면 조각(_next)·미리 불러오기(_rsc)까지 다 센 것 → 실제 페이지 열람만 따로 (IP 는 개수만, 저장·표시 안 함)
    u = req.get("uri", "")
    # 12/14: 사람이 연 상품·품목 페이지 → 수집기가 이 상품들을 매일 먼저 갱신 (리퍼러 없는 요청은 크롤러로 보고 뺌,
    #        사이트 안 이동은 _rsc 요청으로 오고, 화면에 보이기만 한 링크의 미리 불러오기는 Next-Router-Prefetch 가 붙음)
    hd = req.get("headers", {})
    # 12/24: 막힌 요청(429 등)은 빼기 — 늦춤 걸린 위장 수집기도 Referer 를 보내서 섞였음
    if b == "사람/기타" and r.get("status", 0) < 400 and hd.get("Referer") and not hd.get("Next-Router-Prefetch") and not hd.get("Purpose"):
        pth = urllib.parse.unquote(u.split("?")[0])
        m = PID.match(pth)
        if m: vw[(r.get("ts", 0), "p", m.group(1))] = 1
        elif pth.startswith("/coupang/k/"): vw[(r.get("ts", 0), "k", pth[11:].replace("-", " ")[:40])] = 1
    if b == "사람/기타" and now - r.get("ts", 0) <= 86400:
        if u.startswith("/_next/") or "_rsc=" in u or u.startswith("/api/") or "." in u.split("?")[0].rsplit("/", 1)[-1]: pv["조각·미리불러오기"] += 1
        else:
            pv["페이지"] += 1; ips.add(req.get("client_ip") or req.get("remote_ip")); pua[ua[:160]] += 1
            # 12/14: 사이트 안에서 사람이 검색한 단어 (검색어만, 누가 했는지는 안 남김)
            if u.startswith("/search?"):
                w = urllib.parse.parse_qs(u.split("?", 1)[1]).get("q", [""])[0].strip()[:40]
                if w: sq[(r.get("ts", 0), w)] = 1
            # 12/10: 어디서 왔는지 (리퍼러 도메인 또는 utm_source — ChatGPT 는 utm_source=chatgpt.com 을 붙임)
            rf = (req.get("headers", {}).get("Referer") or [""])[0]
            q = u.split("?", 1)[1] if "?" in u else ""
            src = next((x.split("=", 1)[1] for x in q.split("&") if x.startswith("utm_source=")), "")
            key = (src or (rf.split("/")[2] if rf.count("/") >= 2 else "")).replace("www.", "").lower()
            # 12/30: 429 받은 요청은 빼기 — utm_source=naver 를 붙인 수집기 1대가 하루 390번 "naver" 유입으로 잡혔음
            if key and "shareinfo" not in key and r.get("status") != 429:
                refs[key] += 1
                if any(a in key for a in ("chatgpt", "openai", "perplexity", "gemini", "claude", "copilot", "bing.com/chat", "wrtn", "liner")): aip[key + " " + u.split("?")[0][:80]] += 1
rows.sort(key=lambda x: x[0])
if rows: out["기록 시작(한국)"] = kst(rows[0][0])
for name, sec in win.items():
    c = collections.defaultdict(collections.Counter); slow = collections.Counter()
    for ts, b, st, du, uri in rows:
        if now - ts <= sec:
            c[b][str(st)] += 1
            if du > 10: slow[b] += 1
    out[name] = {b: {"요청": sum(v.values()), "응답코드": dict(v), "10초넘음": slow[b]} for b, v in sorted(c.items(), key=lambda x: -sum(x[1].values()))}
# 네이버·구글 방문은 7일치 따로 보관 (같은 방문은 한 번만)
hist = {}
try:
    for line in open(HIST):
        try: h = json.loads(line); hist[(h[0], h[4])] = h
        except Exception: pass
except FileNotFoundError: pass
for x in rows:
    if x[1] in ("yeti", "googlebot"): hist[(x[0], x[4])] = list(x)
keep = sorted((h for h in hist.values() if now - h[0] <= 7 * 86400), key=lambda h: h[0])
with open(HIST + ".tmp", "w") as f:
    for h in keep: f.write(json.dumps(h, ensure_ascii=False) + "\n")
os.replace(HIST + ".tmp", HIST)
daily = collections.defaultdict(lambda: collections.defaultdict(collections.Counter))
for ts, b, st, du, uri in keep: daily[kst(ts, "%m-%d")][b][str(st)] += 1
out["날짜별 네이버·구글 방문(한국 날짜, 7일)"] = {d: {b: {"요청": sum(v.values()), "응답코드": dict(v)} for b, v in daily[d].items()} for d in sorted(daily, reverse=True)}
home = [h for h in keep if h[4] in ("/", "/?")]
out["홈(/) 수집(한국 시각)"] = [{"봇": b, "시각": kst(ts), "코드": st, "초": round(du, 2)} for ts, b, st, du, uri in home[-20:]][::-1]
out["네이버 최근 방문(한국 시각)"] = [{"시각": kst(ts), "코드": st, "초": round(du, 2), "주소": uri[:90]} for ts, b, st, du, uri in [h for h in keep if h[1] == "yeti"][-20:]][::-1]
bad = [h for h in keep if h[2] >= 500]
out["네이버·구글이 받은 5xx(7일)"] = [{"봇": b, "시각": kst(ts), "코드": st, "주소": uri[:90]} for ts, b, st, du, uri in bad[-20:]][::-1]
nf = collections.Counter(uri.split("?")[0][:100] for ts, b, st, du, uri in rows if st == 404 and now - ts <= 86400)
out["404 많은 주소(24시간)"] = dict(nf.most_common(15))
e5 = collections.Counter(f"{st} {uri.split(chr(63))[0][:90]}" for ts, b, st, du, uri in rows if st >= 500 and now - ts <= 86400)
out["5xx 난 주소(24시간, 전체)"] = dict(e5.most_common(15))
out["사람/기타 많은 브라우저(1시간)"] = dict(uas.most_common(8))
out["기타봇 이름(1시간)"] = dict(obots.most_common(8))
out["사람/기타 실제 페이지 열람(24시간)"] = {"페이지": pv["페이지"], "조각·미리불러오기": pv["조각·미리불러오기"], "서로 다른 접속 수": len(ips), "페이지 많이 연 브라우저": dict(pua.most_common(6))}
out["들어온 곳(24시간, 페이지)"] = dict(refs.most_common(15))
out["AI 에서 들어온 페이지(24시간)"] = dict(aip.most_common(15))
# 12/14: 사이트 검색어 7일치 (접속 기록은 금방 넘어가서 따로 쌓음)
sqh = {}
try:
    for line in open(SQH):
        try: h = json.loads(line); sqh[(h[0], h[1])] = h
        except Exception: pass
except FileNotFoundError: pass
for (ts, w) in sq: sqh[(ts, w)] = [ts, w]
sqk = sorted((h for h in sqh.values() if now - h[0] <= 7 * 86400), key=lambda h: h[0])
with open(SQH + ".tmp", "w") as f:
    for h in sqk: f.write(json.dumps(h, ensure_ascii=False) + "\n")
os.replace(SQH + ".tmp", SQH)
out["사이트 검색어(7일, 많은 순)"] = dict(collections.Counter(h[1] for h in sqk).most_common(40))
VWH = os.path.join(os.path.dirname(HIST), "views.jsonl")
vwh = {}
try:
    for line in open(VWH):
        try: h = json.loads(line); vwh[(h[0], h[1], h[2])] = h
        except Exception: pass
except FileNotFoundError: pass
for k in vw: vwh[k] = list(k)
vwk = sorted((h for h in vwh.values() if now - h[0] <= 7 * 86400), key=lambda h: h[0])
with open(VWH + ".tmp", "w") as f:
    for h in vwk: f.write(json.dumps(h, ensure_ascii=False) + "\n")
os.replace(VWH + ".tmp", VWH)
out["사람이 본 상품(7일, 많은 순)"] = dict(collections.Counter(h[2] for h in vwk if h[1] == "p").most_common(1500))
# 12/24: 쿠팡 버튼 클릭률 = 파트너스 클릭 ÷ 이 수 (위 목록은 1,500개에서 잘려서 합계로 못 씀)
out["사람 상품 열람(한국 날짜별, 7일)"] = dict(sorted(collections.Counter(time.strftime("%m-%d", time.gmtime(h[0] + 9 * 3600)) for h in vwk if h[1] == "p").items()))
out["사람이 본 품목(7일, 많은 순)"] = dict(collections.Counter(h[2] for h in vwk if h[1] == "k").most_common(200))
out["사이트 검색어(최근 20개, 한국 시각)"] = [f"{kst(h[0])} {h[1]}" for h in sqk[-20:]][::-1]
# 12/10: 사용자가 AI 에 물어볼 때 AI 가 그 자리에서 읽어 간 페이지 (질문 내용은 안 오지만 무엇을 물었는지 짐작 가능)
out["AI 가 대답하려고 읽은 페이지(24시간)"] = dict(collections.Counter(f"{b} {uri.split(chr(63))[0][:90]}" for ts, b, st, du, uri in rows if b in ("chatgpt-user", "perplexity") and now - ts <= 86400).most_common(20))
# 12/9: 구글봇이 12/7 1625 → 12/8 151 로 줄어 원인 확인용 (무엇을 가져갔는지·응답 속도·오류)
def kind(u):
    return "사이트맵" if u.startswith("/sitemap") or u == "/robots.txt" else "카테고리" if u.startswith("/coupang/category") else "상품" if u.startswith("/coupang/") else "기타"
kd = collections.defaultdict(lambda: collections.defaultdict(collections.Counter)); dur = collections.defaultdict(list)
for ts, b, st, du, uri in keep:
    kd[kst(ts, "%m-%d")][b][kind(uri)] += 1; dur[(kst(ts, "%m-%d"), b)].append(du)
out["날짜별 수집 종류·평균초(7일)"] = {d: {b: dict(v, 평균초=round(sum(dur[(d, b)]) / len(dur[(d, b)]), 2)) for b, v in kd[d].items()} for d in sorted(kd, reverse=True)}
g = [h for h in keep if h[1] == "googlebot"]
out["구글 최근 방문(한국 시각)"] = [{"시각": kst(ts), "코드": st, "초": round(du, 2), "주소": uri[:90]} for ts, b, st, du, uri in g[-15:]][::-1]
out["구글 사이트맵 수집(7일)"] = [{"시각": kst(ts), "코드": st, "주소": uri[:60]} for ts, b, st, du, uri in g if kind(uri) == "사이트맵"][-20:][::-1]
out["구글 404(7일)"] = dict(collections.Counter(uri[:90] for ts, b, st, du, uri in g if st == 404).most_common(15))
try: out["사이트 오류 로그(24시간, 마지막 30줄)"] = open(sys.argv[2]).read().splitlines()
except Exception: pass
try: out["서버 자원"] = open(sys.argv[3]).read().splitlines()
except Exception: pass
try: out["DB 이전"] = open(sys.argv[4]).read().splitlines()[-40:]
except Exception: pass
print(json.dumps(out, ensure_ascii=False, indent=1))
' "$SDIR/bot-history.jsonl" "$SDIR/app-errors.txt" "$SDIR/server-res.txt" "$SDIR/db-log.txt" >"$SDIR/crawl.json.tmp" && mv "$SDIR/crawl.json.tmp" "$SDIR/crawl.json"
  if [ -f "$SDIR/crawl.json" ]; then chmod 644 "$SDIR/crawl.json"; fi
  echo $((SECONDS - DIAG_T0)) > "$SDIR/diag-secs"
fi
if [ -f "$SDIR/caddy-log-error.txt" ]; then chmod 644 "$SDIR/caddy-log-error.txt"; fi

# 12/14: DB 를 이 서버로 옮기기 — scripts/server/db-phase 의 단계가 바뀌면 db.sh 를 한 번 실행 (기록은 crawl-stats "DB 이전")
# 실패하면 같은 단계는 두 번까지만 다시 (Supabase 전송량을 아끼려고). 다시 하려면 단계 이름을 바꿈 (install-1 → install-2)
PHASE=$(curl -fsSL --max-time 20 "$RAW/db-phase?t=$(date +%s)" 2>/dev/null | head -1 | tr -cd 'a-z0-9-' || true)
if [ -n "$PHASE" ] && [ "$PHASE" != "$(cat "$SDIR/db-done" 2>/dev/null)" ] && [ "$(cat "$SDIR/db-fail-$PHASE" 2>/dev/null || echo 0)" -lt 2 ]; then
  if curl -fsSL --max-time 20 "$RAW/db.sh?t=$(date +%s)" -o /tmp/shareinfo-db.sh && bash -n /tmp/shareinfo-db.sh; then
    if timeout 2400 bash /tmp/shareinfo-db.sh "$PHASE" >> "$SDIR/db-log.txt" 2>&1; then
      echo "$PHASE" > "$SDIR/db-done"
    else
      echo $(( $(cat "$SDIR/db-fail-$PHASE" 2>/dev/null || echo 0) + 1 )) > "$SDIR/db-fail-$PHASE"
      echo "$(date -u +%m-%dT%H:%M) [$PHASE] 실패" >> "$SDIR/db-log.txt"
    fi
    sed -i -E 's#postgres(ql)?://[^ ]*#postgres://***#g' "$SDIR/db-log.txt"
    if [ -f "$SDIR/crawl.json" ]; then touch -d '1 hour ago' "$SDIR/crawl.json"; fi # 다음 차례에 crawl-stats 바로 갱신
  fi
fi

FORCE=${1:-}
NEW=$(git ls-remote "$REPO" refs/heads/main | cut -c1-40)
CUR=$(cat "$BASE/current/.deployed_sha" 2>/dev/null || true)
[ -n "$NEW" ] || { echo "GitHub 응답 없음"; exit 0; }
[ "$NEW" = "$CUR" ] && [ "$FORCE" != "--force" ] && exit 0

DIR="$BASE/releases/$NEW"
rm -rf "$DIR"
git clone -q --filter=blob:none "$REPO" "$DIR"
git -C "$DIR" checkout -q "$NEW"

# 사이트 코드가 안 바뀌었으면 빌드 생략 (표시만 갱신)
if [ -n "$CUR" ] && [ "$FORCE" != "--force" ] && git -C "$DIR" cat-file -e "$CUR" 2>/dev/null &&
  git -C "$DIR" diff --quiet "$CUR" "$NEW" -- . ':(exclude)scripts' ':(exclude).github' ':(exclude)src/lib/sync/coupang-sync.ts' ':(exclude)*.md'; then
  echo "$NEW" > "$BASE/current/.deployed_sha"
  rm -rf "$DIR"
  echo "사이트 코드 변경 없음 → 빌드 생략 ($NEW)"
  exit 0
fi

# 12/9: 빌드는 GitHub(CI)가 하고 서버는 결과물(.next, 약 1MB)만 받음 — 1GB 서버에서 10~15분 빌드하는 동안 사이트가 느려졌음
# CI 가 끝나기 전(보통 3~5분)이면 다음 차례에 다시. 25분이 지나도 없으면(CI 실패 등) 예전처럼 서버에서 빌드
ART="https://github.com/conamx/cocoupang/releases/download/build/next-$NEW.tgz"
PREBUILT=0
if curl -fsSL --retry 2 -o "$DIR/next.tgz" "$ART" && tar xzf "$DIR/next.tgz" -C "$DIR" && [ -f "$DIR/.next/BUILD_ID" ]; then
  PREBUILT=1
  rm -f "$DIR/next.tgz"
elif [ "$FORCE" != "--force" ] && { [ ! -f "$SDIR/wait-$NEW" ] || [ -z "$(find "$SDIR/wait-$NEW" -mmin +25)" ]; }; then
  [ -f "$SDIR/wait-$NEW" ] || touch "$SDIR/wait-$NEW"
  rm -rf "$DIR"
  echo "GitHub 빌드 기다리는 중 ($NEW)"
  exit 0
fi

echo "배포: $NEW (GitHub 빌드 사용=$PREBUILT)"
rm -f "$SDIR"/wait-*
cd "$DIR"
# 환경변수 읽기 (값에 & ? 같은 특수문자가 있어도 안전하게 — 셸로 실행하지 않고 한 줄씩)
while IFS= read -r line || [ -n "$line" ]; do
  case "$line" in ''|\#*) continue ;; esac
  export "${line%%=*}=${line#*=}"
done < "$ENVF"
# 12/14: 패키지 목록이 그대로면 지난 배포의 node_modules 를 하드링크로 재사용 (npm ci 가 1GB 서버에서 몇 분간 디스크를 잡아 그동안 사이트가 느렸음)
if [ "$PREBUILT" = 1 ] && [ -d "$BASE/current/node_modules" ] && cmp -s "$BASE/current/package-lock.json" package-lock.json; then
  cp -al "$BASE/current/node_modules" node_modules && echo "node_modules 재사용"
fi
[ -d node_modules ] || nice -n 19 npm ci --include=dev --no-audit --no-fund --prefer-offline  # 빌드 도구(타입스크립트·테일윈드)는 devDependencies — NODE_ENV=production 이어도 꼭 설치
# 메모리에 맞춰 빌드 힙 크기 (1GB 서버는 스왑을 써서 천천히)
MEM_MB=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
HEAP=4096; [ "$MEM_MB" -lt 3000 ] && HEAP=2048
# 12/9: 빌드 중(10~15분) 사이트 요청이 10초 넘게 걸리는 일이 늘어서 → 빌드는 CPU·디스크 양보 (사이트 먼저)
[ "$PREBUILT" = 1 ] || NODE_OPTIONS=--max-old-space-size=$HEAP nice -n 19 $(command -v ionice >/dev/null && echo ionice -c3) npm run build
# 12/9: 빌드 때 DB 없이 만든 견본(상품 6개짜리 홈·목록·블로그·피드)을 지움 → 새 버전의 첫 요청도 실제 데이터로 바로 만듦
# (견본이 있으면 배포 직후 첫 방문자·검색봇이 '쿠팡 상품 6개' 홈을 받았음. 재시작 때는 .next/server/route-cache 의 실제 페이지가 남아 문제없음)
(cd .next/server/app && rm -f index.html index.rsc index.meta coupang.html coupang.rsc coupang.meta coupang/category.* blog.* blog/*.html blog/*.rsc blog/*.meta feed.xml.*)
echo "$NEW" > .deployed_sha
echo "$PREBUILT" > .prebuilt
chown -R shareinfo:shareinfo "$DIR"

ln -sfn "$DIR" "$BASE/current.new" && mv -T "$BASE/current.new" "$BASE/current"
systemctl restart shareinfo.service || true

# 빌드 때 빈 틀로 만든 홈·목록을 실제 데이터로 (서버 뜰 때까지 잠깐 기다림)
for i in $(seq 1 30); do curl -fsS -o /dev/null http://127.0.0.1:3000/robots.txt && break; sleep 2; done
curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" "http://127.0.0.1:3000/api/revalidate?scope=coupang" -o /dev/null \
  && echo "revalidate 완료" || echo "revalidate 실패 (서버가 아직 안 떴을 수 있음 — 다음 배포 때 다시)"

# 미리 채우기: 빌드 때 빈 틀로 만든 홈·목록·사이트맵을 지금 한 번씩 열어 실제 데이터로 다시 만들게 함
# (첫 요청은 빈 틀을 주면서 뒤에서 새로 만들고, 두 번째 요청부터 채워진 페이지 — 그래서 두 번씩)
for round in 1 2; do
  for p in / /coupang /coupang/category /coupang/lowest /coupang/drops /coupang/goldbox /sitemap.xml /blog /feed.xml; do
    curl -s -o /dev/null --max-time 120 "http://127.0.0.1:3000$p" || true
  done
  sleep 5
done
N=$(curl -s --max-time 120 http://127.0.0.1:3000/sitemap.xml | grep -c '<loc>' || true)
echo "미리 채우기 완료 (사이트맵 묶음 ${N}개)"

# 12/16: 새 버전이 응답하면 지금 쓰는 릴리스만 남김 — 지난 릴리스에 페이지 저장본이 최대 10G 쌓여 디스크를 차지했음.
#        새 버전이 응답하지 않으면 되돌릴 수 있게 예전처럼 최근 2개를 남김
LIVE=$(readlink -f "$BASE/current")
if curl -fsS -o /dev/null --max-time 30 http://127.0.0.1:3000/robots.txt; then
  for d in "$BASE"/releases/*/; do [ "$(readlink -f "$d")" = "$LIVE" ] || rm -rf "$d"; done
else
  ls -1dt "$BASE"/releases/*/ | tail -n +3 | xargs -r rm -rf
fi
echo "배포 완료: $NEW"
