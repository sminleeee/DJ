import { NextRequest, NextResponse } from "next/server";
import { source, searchSongs } from "@/lib/provider";

// 같은 조회는 Vercel CDN이 하루 동안 기억해 두고 바로 응답한다
const CACHE = { "Cache-Control": "public, s-maxage=86400, stale-while-revalidate=604800" };

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams.get("q")?.trim() ?? "";
  if (!q) return NextResponse.json({ songs: [], source });
  try {
    return NextResponse.json({ songs: await searchSongs(q), source }, { headers: CACHE });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
