import { NextRequest, NextResponse } from "next/server";
import { EVENTS, isBot, record, summary, visitorId, type StatEvent } from "@/lib/stats";

// 사용 기록 한 건을 남긴다. 기록이 실패해도 사이트 사용에는 영향이 없도록 항상 204로 답한다.
export async function POST(req: NextRequest) {
  try {
    const { kind } = JSON.parse(await req.text());
    const ua = req.headers.get("user-agent") ?? "";
    if (EVENTS.includes(kind) && !isBot(ua)) {
      const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim();
      await record(kind as StatEvent, visitorId(ip, ua));
    }
  } catch {
    // 잘못된 요청이나 저장소 오류는 무시한다
  }
  return new NextResponse(null, { status: 204 });
}

// 누적·일별 집계
export async function GET() {
  try {
    const data = await summary();
    return NextResponse.json(data ?? { error: "저장소가 연결되지 않았습니다." }, {
      status: data ? 200 : 503,
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return NextResponse.json({ error: "집계를 불러오지 못했습니다." }, { status: 502 });
  }
}
