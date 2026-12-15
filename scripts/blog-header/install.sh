#!/usr/bin/env bash
# 블로그 상단 시세판 설치 (Oracle 서버, root 로 실행). 여러 번 실행해도 안전합니다.
#   하는 일: ① Pillow 설치 ② /opt/blog-header 에 코드 복사 ③ 고정 이미지를 /var/lib/blog-header 에 복사
#            ④ Caddy 에 /blog-header/ 경로 추가(확인 실패 시 원래대로 되돌림) ⑤ 10분마다 시세판을 다시 그리는 타이머 등록
#   하지 않는 일: 사이트(shareinfo) 코드·DB·서비스는 건드리지 않습니다.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "root 로 실행하세요: sudo bash install.sh"; exit 1; }
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST=/opt/blog-header
WEB=/var/lib/blog-header
CF=/etc/caddy/Caddyfile
DOMAIN=shareinfo.co.kr

echo "① Pillow(이미지 라이브러리) 확인"
python3 -c "import PIL" 2>/dev/null || { apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq python3-pil; }

echo "② 코드 복사 → $DEST"
mkdir -p "$DEST" "$WEB"
cp -r "$SRC/ticker.py" "$SRC/config" "$SRC/fonts" "$DEST/"

echo "③ 고정 이미지 복사 → $WEB"
cp -r "$SRC/static/." "$WEB/"
chown -R nobody:nogroup "$WEB"; chmod -R a+rX "$WEB"

echo "④ Caddy 설정"
if [ -f "$CF" ] && ! grep -q 'blog-header' "$CF"; then
  cp "$CF" "$CF.bak-blogheader"
  python3 - "$CF" "$DOMAIN" <<'PY'
import re, sys
p, dom = sys.argv[1], sys.argv[2]
s = open(p).read()
blk = ("\thandle_path /blog-header/* {\n\t\troot * /var/lib/blog-header\n"
       "\t\theader Cache-Control \"public, max-age=60\"\n\t\theader Access-Control-Allow-Origin \"*\"\n\t\tfile_server\n\t}\n")
s2, n = re.subn(r"(?m)^(%s \{\n)" % re.escape(dom), lambda m: m.group(1) + blk, s, count=1)
if n != 1:
    sys.exit("Caddyfile 에서 '%s {' 블록을 찾지 못했어요" % dom)
open(p, "w").write(s2)
PY
  # 설정 확인은 caddy 계정으로 (root 로 하면 기록 파일이 root 소유가 되어 Caddy 가 못 여는 문제가 있었음)
  if runuser -u caddy -- caddy validate --config "$CF" --adapter caddyfile >/dev/null 2>&1 && systemctl reload caddy; then
    echo "   Caddy 적용 완료"
  else
    echo "   ⚠ Caddy 설정이 맞지 않아 원래대로 되돌립니다 (이 경로만 안 열리고 사이트는 그대로)"
    cp "$CF.bak-blogheader" "$CF"; systemctl reload caddy || true
    exit 1
  fi
else
  echo "   이미 설정돼 있어요"
fi

echo "⑤ 10분마다 시세판 다시 그리기 (systemd 타이머)"
cat > /etc/systemd/system/blog-header.service <<UNIT
[Unit]
Description=블로그 상단 시세판 이미지 갱신
[Service]
Type=oneshot
User=nobody
Environment=BLOG_HEADER_OUT=$WEB
ExecStart=/usr/bin/python3 $DEST/ticker.py
Nice=19
MemoryMax=200M
UNIT
cat > /etc/systemd/system/blog-header.timer <<UNIT
[Unit]
Description=블로그 상단 시세판 10분마다
[Timer]
OnCalendar=*:0/10
RandomizedDelaySec=20
[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable --now blog-header.timer

echo "첫 갱신 실행"
systemctl start blog-header.service || { echo "⚠ 시세를 못 가져왔어요 (journalctl -u blog-header 로 확인). 이전/기본 이미지는 그대로입니다"; }
echo
echo "완료. 브라우저에서 확인: https://$DOMAIN/blog-header/blog1/ticker.png"
