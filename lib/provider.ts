import { DEMO_SONGS } from "./demo-data.ts";
import { reccoSearch, reccoSong } from "./recco.ts";
import type { Song } from "./types.ts";

// GetSongBPM (https://getsongbpm.com/api) 클라이언트. 키가 없으면 데모 데이터 사용.
const BASE = process.env.GETSONGBPM_BASE_URL || "https://api.getsong.co";
const KEY = process.env.GETSONGBPM_API_KEY;

/**
 * 데이터 소스 선택: DATA_SOURCE=demo|recco|getsongbpm 으로 강제할 수 있고,
 * 지정하지 않으면 GetSongBPM 키가 있을 때만 GetSongBPM, 없으면 ReccoBeats(키 불필요).
 */
export type Source = "demo" | "recco" | "getsongbpm";
const forced = process.env.DATA_SOURCE as Source | undefined;
export const source: Source =
  forced === "demo" || forced === "recco" || (forced === "getsongbpm" && KEY)
    ? forced
    : KEY
      ? "getsongbpm"
      : "recco";
export const isDemo = source === "demo";

const cache = new Map<string, { at: number; data: unknown }>();
const TTL = 1000 * 60 * 60 * 6;

async function call(path: string, params: Record<string, string>): Promise<any> {
  const qs = new URLSearchParams(params).toString();
  const cacheKey = `${path}?${qs}`;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < TTL) return hit.data;

  const res = await fetch(`${BASE}/${path}/?${qs}&api_key=${encodeURIComponent(KEY!)}`, {
    headers: { "X-API-KEY": KEY!, Accept: "application/json" },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`GetSongBPM ${path} 요청 실패 (HTTP ${res.status})`);
  const data = await res.json();
  cache.set(cacheKey, { at: Date.now(), data });
  return data;
}

const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? ""));
  return Number.isFinite(n) && n > 0 ? n : null;
};

// 엔드포인트마다 필드명이 조금씩 달라서(id/song_id, title/song_title) 관대하게 읽는다.
function normalize(raw: any): Song | null {
  const id = raw?.id ?? raw?.song_id;
  const title = raw?.title ?? raw?.song_title;
  if (!id || !title) return null;
  const genres = raw.artist?.genres;
  return {
    id: String(id),
    title: String(title),
    artist: String(raw.artist?.name ?? ""),
    bpm: num(raw.tempo),
    key: raw.key_of ? String(raw.key_of) : null,
    timeSig: raw.time_sig ? String(raw.time_sig) : null,
    danceability: num(raw.danceability),
    genres: Array.isArray(genres) ? genres.map(String) : [],
    year: raw.album?.year ? String(raw.album.year) : null,
    img: raw.album?.img ?? raw.artist?.img ?? null,
  };
}

const list = (v: unknown): Song[] =>
  (Array.isArray(v) ? v : []).map(normalize).filter((s): s is Song => !!s);

export async function searchSongs(q: string): Promise<Song[]> {
  if (source === "recco") return reccoSearch(q);
  if (isDemo) {
    const s = q.toLowerCase();
    return DEMO_SONGS.filter((x) => `${x.title} ${x.artist}`.toLowerCase().includes(s));
  }
  const data = await call("search", { type: "song", lookup: q });
  return list(data?.search).slice(0, 20);
}

export async function getSong(id: string): Promise<Song | null> {
  if (source === "recco") return reccoSong(id);
  if (isDemo) return DEMO_SONGS.find((x) => x.id === id) ?? null;
  const data = await call("song", { id });
  return normalize(data?.song);
}

export async function songsByTempo(bpm: number): Promise<Song[]> {
  if (isDemo) return DEMO_SONGS.filter((x) => Math.round(x.bpm!) === bpm);
  const data = await call("tempo", { bpm: String(bpm), limit: "100" });
  return list(data?.tempo);
}
