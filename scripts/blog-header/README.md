# blog-header — 네이버 블로그 상단(타이틀·메뉴 카드·자동 갱신 시세판)

블로그 1번(흰색·네이비)·2번(베이지·적색)의 상단 이미지입니다. **사이트(shareinfo) 코드는 건드리지 않습니다.**
이 폴더는 `scripts/` 안에 있어서 push 해도 사이트 자동 배포(`update.sh`)가 빌드하지 않습니다.

## 구조
```
[Oracle 서버]
  systemd 타이머(10분마다) → /opt/blog-header/ticker.py
     네이버 증권에서 코스피·코스닥·나스닥·S&P500 → Pillow 로 PNG 그리기 (Chromium 안 씀, 메모리 수십 MB)
     → /var/lib/blog-header/blog1/ticker.png , blog2/ticker.png
  Caddy: https://shareinfo.co.kr/blog-header/…  →  위 폴더의 파일을 그대로 내보냄

[네이버 블로그]
  위젯 = <img src="https://shareinfo.co.kr/blog-header/blog1/ticker.png">
  → 방문자가 열 때마다 서버의 최신 이미지를 불러옴
```
타이틀·메뉴 카드·링크 카드는 **고정 이미지**(`static/`)라서 한 번만 서버에 복사됩니다. 매번 바뀌는 건 시세판 하나뿐입니다.
서버가 1GB라서 Chromium(이미지 그리는 크롬)은 서버에서 돌리지 않습니다. 고정 이미지는 이 저장소에 미리 그려 올려 둡니다.

## 서버에 설치 (한 번만)
```bash
sudo git clone --depth 1 https://github.com/conamx/cocoupang.git /tmp/cocoupang-bh
sudo bash /tmp/cocoupang-bh/scripts/blog-header/install.sh
sudo rm -rf /tmp/cocoupang-bh
```
설치 스크립트가 하는 일: Pillow 설치 → 코드·이미지 복사 → Caddy 에 `/blog-header/` 경로 추가 → 10분 타이머 등록 → 첫 갱신.
- Caddy 설정은 먼저 백업(`Caddyfile.bak-blogheader`)하고, 검증이 실패하면 **자동으로 원래대로 되돌립니다.**
- 확인: 브라우저에서 `https://shareinfo.co.kr/blog-header/blog1/ticker.png` 가 열리면 성공.
- 로그: `journalctl -u blog-header -n 30` · 타이머 상태: `systemctl list-timers blog-header.timer`

## 네이버 블로그에 적용
1. **타이틀**: 블로그 관리 → 꾸미기 설정 → 디자인 설정 → 타이틀 → 직접등록 → `static/blog1/title.png` (blog1 은 12/17 부터 스킨 색에 맞춘 966×300, 날짜·숫자 없음 — 블로그 제목 글자는 끄기).
2. **위젯**: 레이아웃·위젯 설정 → 위젯 직접등록 → `widgets/blog1.html` 의 코드(시세판·사이트 링크 2개)를 위젯 하나에 한 블록씩 붙여넣기. (12/15: 카테고리가 없어 메뉴 카드 위젯은 뺐음)
   - 카드의 `https://blog.naver.com/아이디?categoryNo=N` 은 **본인 블로그 아이디와 카테고리 번호로 바꿔야** 합니다.
3. **먼저 시세판(`ticker.png`) 위젯 하나만** 등록해 보세요. 네이버가 바깥 서버 이미지를 보여 주지 않으면 이 방식은 쓸 수 없습니다.
4. 블로그 2번은 `blog2` 파일로 같은 방법.

## 이름·메뉴·지수 바꾸기
- `config/blog1.json`, `blog2.json` 의 `name`/`headline`/`menus`/`ticker.symbols`(시세판 지수) 등을 고칩니다.
- 시세판 지수만 바꾸면 서버에서 `install.sh` 를 다시 실행하면 됩니다.
- 타이틀·메뉴 카드(글자가 바뀌는 경우)는 PC 에서 다시 그려야 합니다:
  `cd scripts/blog-header/tools && npm install && npx playwright install chromium && node src/render.js --mock`
  → `tools/dist/blogN/` 의 이미지를 `static/blogN/` 으로 복사 → push → 서버에서 `install.sh` 다시 실행. (`--mock` 은 시세판 모양용 가짜 값이며 서버는 그 파일을 쓰지 않습니다)

## 되돌리기
```bash
sudo systemctl disable --now blog-header.timer
sudo cp /etc/caddy/Caddyfile.bak-blogheader /etc/caddy/Caddyfile && sudo systemctl reload caddy
sudo rm -rf /opt/blog-header /var/lib/blog-header /etc/systemd/system/blog-header.*
```

## 알아둘 점
- 시세는 네이버 증권 값입니다 (12/16 Yahoo 가 서버 IP 를 막아서 바꿈). 투자 판단용이 아닙니다.
- 나스닥·S&P500 은 한국 시간 낮에는 전날 종가가 나옵니다.
- 가져오기에 실패하면 이전 이미지를 그대로 둡니다(깨진 이미지가 뜨지 않음).
- 이미지 주소가 `shareinfo.co.kr` 이라서, 그 도메인이 느려지거나 내려가면 블로그 위젯도 비어 보입니다.
- 폰트: Pretendard(SIL OFL). 한글 2,350자 + 영문 숫자만 담은 가벼운 버전입니다. 글자가 □ 로 나오면 그 글자가 빠진 것입니다.
