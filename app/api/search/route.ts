import { NextRequest, NextResponse } from "next/server";
import { source, searchSongs } from "@/lib/provider";

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams.get("q")?.trim() ?? "";
  if (!q) return NextResponse.json({ songs: [], source });
  try {
    return NextResponse.json({ songs: await searchSongs(q), source });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
