import { NextRequest, NextResponse } from "next/server";
import { recommend } from "@/lib/recommend";

// 첫 조회는 외부 API를 수십 번 호출해 10~30초 걸릴 수 있다
export const maxDuration = 60;

// 같은 조회는 Vercel CDN이 하루 동안 기억해 두고 바로 응답한다
const CACHE = { "Cache-Control": "public, s-maxage=86400, stale-while-revalidate=604800" };

export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const id = p.get("id");
  if (!id) return NextResponse.json({ error: "id가 필요합니다." }, { status: 400 });
  const tol = Math.min(10, Math.max(0, parseInt(p.get("tol") ?? "3", 10) || 0));
  const octave = p.get("octave") !== "0";
  try {
    return NextResponse.json(await recommend(id, tol, octave), { headers: CACHE });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
