import { createHash } from "node:crypto";

/**
 * 처음부터의 누적 사용 기록. Vercel Analytics 무료 플랜은 최근 한 달만 보여 주므로
 * 방문자 수·추천 횟수 등을 Upstash Redis(REST API)에 직접 쌓아 둔다.
 * 저장소가 연결되지 않았으면(로컬 개발 등) 아무것도 하지 않는다.
 *
 * 방문자는 IP와 브라우저 정보의 해시만 HyperLogLog에 넣어 "서로 다른 사람 수"를 센다.
 * HyperLogLog는 개수 추정용 요약값만 남기므로 IP나 해시 자체는 저장되지 않는다.
 */

const URL_ = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
export const statsEnabled = !!(URL_ && TOKEN);

export const EVENTS = ["visit", "recommend", "set_add"] as const;
export type StatEvent = (typeof EVENTS)[number];

const P = "dj:";
const BOT = /bot|crawl|spider|slurp|preview|headless|lighthouse|monitor|curl|wget|python|node-fetch/i;

/** 한국 시간 기준 날짜 (YYYY-MM-DD) */
const day = (d = new Date()) => d.toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });

async function pipeline(commands: (string | number)[][]): Promise<unknown[]> {
  const res = await fetch(`${URL_}/pipeline`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify(commands),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`stats store ${res.status}`);
  const data = (await res.json()) as { result?: unknown; error?: string }[];
  return data.map((d) => d.result);
}

export function isBot(userAgent: string) {
  return !userAgent || BOT.test(userAgent);
}

export function visitorId(ip: string, userAgent: string) {
  return createHash("sha256").update(`${ip}|${userAgent}`).digest("base64url").slice(0, 22);
}

export async function record(kind: StatEvent, visitor: string) {
  if (!statsEnabled) return;
  const d = day();
  const commands: (string | number)[][] = [
    ["INCR", `${P}count:${kind}`],
    ["INCR", `${P}count:${kind}:${d}`],
  ];
  if (kind === "visit") {
    commands.push(
      ["PFADD", `${P}visitors`, visitor],
      ["PFADD", `${P}visitors:${d}`, visitor],
      ["SET", `${P}since`, d, "NX"],
    );
  }
  await pipeline(commands);
}

export interface DayStats { date: string; visitors: number; visit: number; recommend: number; set_add: number }
export interface StatsSummary {
  since: string | null;
  totals: { visitors: number; visit: number; recommend: number; set_add: number };
  days: DayStats[];
}

export async function summary(dayCount = 30): Promise<StatsSummary | null> {
  if (!statsEnabled) return null;
  const now = Date.now();
  const dates = Array.from({ length: dayCount }, (_, i) => day(new Date(now - i * 86_400_000)));
  const commands: (string | number)[][] = [
    ["GET", `${P}since`],
    ["PFCOUNT", `${P}visitors`],
    ...EVENTS.map((e) => ["GET", `${P}count:${e}`]),
    ...dates.flatMap((d) => [
      ["PFCOUNT", `${P}visitors:${d}`],
      ...EVENTS.map((e) => ["GET", `${P}count:${e}:${d}`]),
    ]),
  ];
  const r = await pipeline(commands);
  const n = (v: unknown) => Number(v ?? 0) || 0;
  const [since, visitors, visit, recommend, setAdd] = r;
  const per = 1 + EVENTS.length;
  return {
    since: (since as string | null) ?? null,
    totals: { visitors: n(visitors), visit: n(visit), recommend: n(recommend), set_add: n(setAdd) },
    days: dates.map((date, i) => {
      const o = 2 + EVENTS.length + i * per;
      return { date, visitors: n(r[o]), visit: n(r[o + 1]), recommend: n(r[o + 2]), set_add: n(r[o + 3]) };
    }),
  };
}
