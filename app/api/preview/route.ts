import { NextRequest, NextResponse } from "next/server";
import { trackByIsrc } from "@/lib/deezer";
import { itunesPreview } from "@/lib/itunes";

// 30초 미리듣기 주소. Deezer가 주는 주소는 시간이 지나면 만료되므로 저장하지 않고 매번 새로 받는다
// (Deezer 요청 한 번이라 빠르다). Deezer에 없거나 재생이 막힌 곡은 제목·가수로 iTunes에서 찾는다.
export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const isrc = p.get("isrc") ?? "";
  const title = (p.get("title") ?? "").slice(0, 200);
  const artist = (p.get("artist") ?? "").slice(0, 200);
  if (!/^[A-Za-z0-9]{12}$/.test(isrc)) {
    return NextResponse.json({ error: "잘못된 곡 번호입니다." }, { status: 400 });
  }
  const found = (url: string) => NextResponse.json({ url }, { headers: { "Cache-Control": "no-store" } });
  let failed = false;
  try {
    const track = await trackByIsrc(isrc);
    if (track?.preview) return found(track.preview);
  } catch {
    failed = true;
  }
  if (title && artist) {
    try {
      const url = await itunesPreview(artist, title);
      if (url) return found(url);
    } catch {
      failed = true;
    }
  }
  return failed
    ? NextResponse.json({ error: "미리듣기를 가져오지 못했습니다." }, { status: 502 })
    : NextResponse.json({ error: "미리듣기가 없는 곡입니다." }, { status: 404 });
}
