import { NextRequest, NextResponse } from "next/server";
import { recommend } from "@/lib/recommend";

export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const id = p.get("id");
  if (!id) return NextResponse.json({ error: "id가 필요합니다." }, { status: 400 });
  const tol = Math.min(6, Math.max(0, parseInt(p.get("tol") ?? "3", 10) || 0));
  const octave = p.get("octave") !== "0";
  try {
    return NextResponse.json(await recommend(id, tol, octave));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
