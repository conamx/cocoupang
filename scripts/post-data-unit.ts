/** 생필품 단위가격 글용 집계 — 읽기만 함. 상품명에 적힌 용량·개수로 단위가격 계산(사이트와 같은 unitPrice) */
import { sql } from 'drizzle-orm';
import { db } from '@/db/client';
import { unitPrice } from '@/lib/unit-price';

const GROUPS: Record<string, [string, string]> = {
  생수: ['생수|먹는샘물|삼다수|아이시스|백산수', '생수병|가습기|펌프|거치대|디스펜서|정수기|케이스|커버|탄산수'],
  화장지: ['화장지|두루마리|롤휴지|3겹|4겹', '물티슈|키친|각티슈|미용티슈|휴지통|홀더|케이스|걸이|커버|거치대|티슈케이스'],
  물티슈: ['물티슈', '캡|케이스|워머|뚜껑|홀더|커버|거치대'],
  기저귀: ['기저귀', '가방|교환대|휴지통|크림|파우치|매트|밴드|봉투|정리|수납|커버|홀더'],
  세탁세제: ['세탁세제|세탁용 세제|액체세제|캡슐세제|세탁 세제', '주방|식기|섬유유연제만|세제통|용기|디스펜서|볼'],
  커피믹스: ['커피믹스|믹스커피|모카골드|화이트골드', '머신|컵|잔|스푼|거치대|보관'],
  라면: ['라면|짜파게티|너구리|불닭볶음면|진라면|안성탕면', '냄비|그릇|포트|기계|조리기|용기|봉지라면 거치'],
  키친타월: ['키친타월|키친타올|키친 타월|키친 타올', '홀더|거치대|걸이|케이스'],
  계란: ['계란|달걀|대란|특란|왕란', '찜기|틀|보관|트레이|케이스|삶는|커터|후라이'],
};

type Row = { id: string; name: string; rank: number | null; now: number; low: number; high: number; avg: number; n: number; rocket: boolean };

export async function postDataUnit() {
  const out: Record<string, unknown> = {};
  for (const [g, [inc, exc]] of Object.entries(GROUPS)) {
    const rows = (await db().execute(sql`
      SELECT p.id, p.name, p.rank, p.current_price AS now, p.lowest_price AS low, p.highest_price AS high, p.is_rocket AS rocket,
        round(avg(h.price))::int AS avg, count(*) FILTER (WHERE h.price <> h.prev)::int AS n
      FROM products p JOIN (SELECT product_id, price, lag(price) OVER (PARTITION BY product_id ORDER BY observed_at) AS prev FROM price_history) h ON h.product_id = p.id
      WHERE p.name ~* ${inc} AND p.name !~* ${exc} AND p.updated_at > now() - interval '4 days'
      GROUP BY p.id`)) as unknown as Row[];
    const withUnit = rows
      .map((r) => ({ ...r, u: unitPrice(r.name, r.now), ul: unitPrice(r.name, r.low) }))
      .filter((r) => r.u);
    const byLabel: Record<string, typeof withUnit> = {};
    for (const r of withUnit) (byLabel[r.u!.label] ??= []).push(r);
    const label = Object.entries(byLabel).sort((a, b) => b[1].length - a[1].length)[0]?.[0];
    const main = (label ? byLabel[label] : []).sort((a, b) => a.u!.price - b.u!.price);
    const med = main.length ? main[Math.floor(main.length / 2)].u!.price : null;
    const pick = (r: (typeof main)[number]) => ({
      id: r.id, name: r.name.slice(0, 60), now: r.now, unit: r.u!.price, unitLow: r.ul?.price, low: r.low, high: r.high, avg: r.avg, n: r.n, rank: r.rank, rocket: r.rocket,
    });
    out[g] = {
      products: rows.length, withUnit: withUnit.length, labels: Object.fromEntries(Object.entries(byLabel).map(([k, v]) => [k, v.length])),
      label, count: main.length, median: med, p10: main[Math.floor(main.length * 0.1)]?.u!.price ?? null, p90: main[Math.floor(main.length * 0.9)]?.u!.price ?? null,
      atLow: main.filter((r) => r.now <= r.low && r.high > r.low).length,
      changed: main.filter((r) => r.n > 0).length, avgChanges: main.length ? +(main.reduce((s, r) => s + r.n, 0) / main.length).toFixed(2) : 0,
      rocketMedian: (() => { const x = main.filter((r) => r.rocket); return x.length ? x[Math.floor(x.length / 2)].u!.price : null; })(),
      cheapest: main.slice(0, 10).map(pick),
      popular: main.filter((r) => r.rank != null).sort((a, b) => a.rank! - b.rank!).slice(0, 8).map(pick),
      gap: main.filter((r) => r.n >= 2).sort((a, b) => (b.high - b.low) / b.high - (a.high - a.low) / a.high).slice(0, 5).map(pick),
    };
  }
  return out;
}
