#!/usr/bin/env python3
"""시세판 이미지(ticker.png)만 가볍게 다시 그립니다. (Chromium 없이 Pillow 사용 — 1GB 서버에서도 안전)
사용: python3 ticker.py [--mock] [blog1 blog2 ...]
환경변수 BLOG_HEADER_OUT 으로 출력 폴더를 바꿀 수 있습니다 (기본: ./dist).
시세를 못 가져오면 이전 이미지를 그대로 두고 종료 코드 1로 끝납니다."""
import json, os, sys, tempfile, urllib.request, urllib.parse
from datetime import datetime, timezone, timedelta
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.abspath(__file__))
OUT = os.environ.get("BLOG_HEADER_OUT") or os.path.join(ROOT, "dist")
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36"
PAL = {  # src/templates.js 와 같은 색
    "navy":  {"ink": "#0f1f4d", "sub": "#62708c", "acc": "#1e3a8a", "panel": "#ffffff", "line": "#e3e8f3", "up": "#e03131", "down": "#1c64f2"},
    "beige": {"ink": "#2b211c", "sub": "#8a7d6c", "acc": "#a3302a", "panel": "#fffaf0", "line": "#e6dccb", "up": "#d92d20", "down": "#1c64f2"},
}
S = 4  # 4배로 그린 뒤 2배로 줄여 부드럽게 저장


def font(w, px):
    return ImageFont.truetype(os.path.join(ROOT, "fonts", "ttf", f"Pretendard-{w}.ttf"), int(round(px * S)))


# 12/16: Yahoo 가 오라클 서버 IP 를 429(요청 과다)로 막아서 네이버 증권으로 바꿈. config 의 기호(^KS11 등)는 그대로 두고 여기서 바꿔 읽음
NAVER = {"^KS11": "KOSPI", "^KQ11": "KOSDAQ", "^IXIC": ".IXIC", "^GSPC": ".INX"}


def fetch(sym):
    code = NAVER.get(sym, sym)
    if code.startswith("."):  # 해외 지수
        url = "https://api.stock.naver.com/index/%s/basic" % urllib.parse.quote(code)
    else:
        url = "https://m.stock.naver.com/api/index/%s/basic" % urllib.parse.quote(code)
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=15) as r:
        m = json.load(r)
    try:
        price = float(str(m["closePrice"]).replace(",", ""))
        prev = price - float(str(m["compareToPreviousClosePrice"]).replace(",", ""))
    except (KeyError, TypeError, ValueError):
        raise ValueError("%s: 값을 읽지 못했어요" % sym)
    if prev <= 0:
        raise ValueError("%s: 값을 읽지 못했어요" % sym)
    return price, prev


MOCK = {"^KS11": (5223.94, 5241.6), "^KQ11": (707.27, 711.4), "^IXIC": (23410.5, 23320.1), "^GSPC": (6890.2, 6872.4),
        "KRW=X": (1478.2, 1471.9), "BTC-USD": (45758, 47610)}


def rows_for(cfg, mock):
    out = []
    for sym, name, dec in cfg["ticker"]["symbols"]:
        price, prev = MOCK.get(sym, (100, 99)) if mock else fetch(sym)
        out.append({"name": name, "dec": dec, "price": price, "pct": (price / prev - 1) * 100})
    return out


def draw_ticker(cfg, rows, stamp):
    P = PAL[cfg["palette"]]
    n = len(rows)
    H = 40 + n * 30 + 6
    img = Image.new("RGBA", (170 * S, H * S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([0, 0, 170 * S - 1, H * S - 1], radius=12 * S, fill=P["panel"], outline=P["line"], width=S)
    d.text((12 * S, 24 * S), cfg["ticker"]["title"], font=font("ExtraBold", 10), fill=P["acc"], anchor="ls")
    d.text((158 * S, 24 * S), stamp, font=font("Medium", 10), fill=P["sub"], anchor="rs")
    y0 = 30
    for i, q in enumerate(rows):
        ry = y0 + i * 30
        if i:
            d.line([(12 * S, ry * S), (158 * S, ry * S)], fill=P["line"], width=S)
        d.text((12 * S, (ry + 9.5) * S), q["name"], font=font("Bold", 11), fill=P["ink"], anchor="lm")
        d.text((158 * S, (ry + 9.5) * S), "{:,.{d}f}".format(q["price"], d=q["dec"]), font=font("ExtraBold", 12.5), fill=P["ink"], anchor="rm")
        up = q["pct"] >= 0
        col = P["up"] if up else P["down"]
        txt = "{:.2f}%".format(abs(q["pct"]))
        f = font("Bold", 10.5)
        cy = (ry + 22.5) * S
        d.text((158 * S, cy), txt, font=f, fill=col, anchor="rm")
        tw = d.textlength(txt, font=f)
        tx = 158 * S - tw - 4 * S
        t = 3.4 * S
        tri = [(tx - 2 * t, cy + t * .7), (tx, cy + t * .7), (tx - t, cy - t * .9)] if up else [(tx - 2 * t, cy - t * .7), (tx, cy - t * .7), (tx - t, cy + t * .9)]
        d.polygon(tri, fill=col)
    return img.resize((340, H * 2), Image.LANCZOS), H



def draw_tiles(cfg, rows, stamp):
    """12/17: 타이틀 아래 가로 시세 띠 — 네이버 위젯은 가로 170px 까지라 170x52 조각 5개(라벨+지수 4개)로 나눔.
    위젯을 나란히 놓으면 한 줄 띠처럼 보이게 조각마다 위 굵은 줄·아래 가는 줄"""
    P = PAL[cfg["palette"]]
    W, H = 170, 52
    out = []
    for i in range(len(rows) + 1):
        img = Image.new("RGBA", (W * S, H * S), (255, 255, 255, 255))
        d = ImageDraw.Draw(img)
        d.rectangle([0, 0, W * S, 3 * S], fill="#111111")
        d.rectangle([0, (H - 1) * S, W * S, H * S], fill="#111111")
        if i == 0:
            d.rectangle([8 * S, 11 * S, (W - 8) * S, (H - 8) * S], fill=P["acc"])
            d.text((W / 2 * S, 22.5 * S), "실시간 시세", font=font("ExtraBold", 13), fill="#ffffff", anchor="mm")
            d.text((W / 2 * S, 36 * S), stamp + " 기준", font=font("Medium", 10.5), fill="#f3d9d6", anchor="mm")
        else:
            q = rows[i - 1]
            up = q["pct"] >= 0
            col = P["up"] if up else P["down"]
            d.text((12 * S, 19 * S), q["name"], font=font("Bold", 11.5), fill="#555555", anchor="lm")
            d.text(((W - 12) * S, 19 * S), ("▲ " if up else "▼ ") + "{:.2f}%".format(abs(q["pct"])), font=font("Bold", 11), fill=col, anchor="rm")
            ptxt = "{:,.{d}f}".format(q["price"], d=q["dec"])
            k = 17
            while k > 11 and d.textlength(ptxt, font=font("ExtraBold", k)) > (W - 24) * S:  # 값이 길면 줄임
                k -= 1
            d.text((12 * S, 36 * S), ptxt, font=font("ExtraBold", k), fill="#111111", anchor="lm")
        out.append(img.resize((W * 2, H * 2), Image.LANCZOS))
    return out

def main():
    args = sys.argv[1:]
    mock = "--mock" in args
    ids = [a for a in args if not a.startswith("--")]
    cdir = os.path.join(ROOT, "config")
    if not ids:
        ids = sorted(f[:-5] for f in os.listdir(cdir) if f.startswith("blog") and f.endswith(".json"))
    stamp = datetime.now(timezone(timedelta(hours=9))).strftime("%H:%M")
    bad = 0
    for bid in ids:
        try:
            cfg = json.load(open(os.path.join(cdir, bid + ".json"), encoding="utf-8"))
            rows = rows_for(cfg, mock)
            img, H = draw_ticker(cfg, rows, stamp)
            od = os.path.join(OUT, bid)
            os.makedirs(od, exist_ok=True)
            outs = [(img, "ticker.png")]
            if cfg["ticker"].get("wide"):
                outs += [(im, "ticker-wide-%d.png" % n) for n, im in enumerate(draw_tiles(cfg, rows, stamp))]
            for im, name in outs:
                fd, tmp = tempfile.mkstemp(suffix=".png", dir=od)
                os.close(fd)
                im.save(tmp)
                os.chmod(tmp, 0o644)
                os.replace(tmp, os.path.join(od, name))  # 한 번에 바꿔 끼움: 읽는 중에 깨진 파일이 보이지 않음
            print("%s: 완료%s (높이 %dpx)" % (bid, " (가짜 값)" if mock else "", H))
        except Exception as e:
            bad += 1
            print("%s: 실패 — %s (이전 이미지는 그대로 둡니다)" % (bid, e), file=sys.stderr)
    sys.exit(1 if bad else 0)


main()
