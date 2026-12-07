import { NextRequest, NextResponse } from "next/server";
import { trackByIsrc } from "@/lib/deezer";

// 30초 미리듣기 주소. Deezer가 주는 주소는 시간이 지나면 만료되므로 저장하지 않고 매번 새로 받는다
// (Deezer 요청 한 번이라 빠르다).
export async function GET(req: NextRequest) {
  const isrc = req.nextUrl.searchParams.get("isrc") ?? "";
  if (!/^[A-Za-z0-9]{12}$/.test(isrc)) {
    return NextResponse.json({ error: "잘못된 곡 번호입니다." }, { status: 400 });
  }
  try {
    const track = await trackByIsrc(isrc);
    if (!track?.preview) {
      return NextResponse.json({ error: "미리듣기가 없는 곡입니다." }, { status: 404 });
    }
    return NextResponse.json({ url: track.preview }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "미리듣기를 가져오지 못했습니다." }, { status: 502 });
  }
}
