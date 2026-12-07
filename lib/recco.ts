import type { Song } from "./types.ts";

// ReccoBeats (https://reccobeats.com) 클라이언트. API 키가 필요 없다.
const BASE = "https://api.reccobeats.com/v1";
const TTL = 1000 * 60 * 60 * 6;
const cache = new Map<string, { at: number; data: unknown }>();

async function call(path: string): Promise<any> {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < TTL) return hit.data;
  const res = await fetch(`${BASE}${path}`, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`ReccoBeats 요청 실패 (HTTP ${res.status})`);
  const data = await res.json();
  cache.set(path, { at: Date.now(), data });
  return data;
}

async function pool<T, R>(items: T[], size: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++;
        try {
          out[idx] = await fn(items[idx]);
        } catch {
          // 일부 요청 실패는 건너뛴다
        }
      }
    }),
  );
  return out.filter((x) => x !== undefined);
}

const NOTES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
const pct = (v: unknown) => (typeof v === "number" ? Math.round(v * 100) : null);

function toSong(track: any, f: any): Song {
  const tempo = typeof f?.tempo === "number" && f.tempo > 0 ? Math.round(f.tempo * 10) / 10 : null;
  const key =
    typeof f?.key === "number" && f.key >= 0 && f.key < 12
      ? NOTES[f.key] + (f.mode === 0 ? "m" : "")
      : null;
  return {
    id: String(track.id),
    title: String(track.trackTitle ?? ""),
    artist: (track.artists ?? []).map((a: any) => a.name).join(", "),
    bpm: tempo,
    key,
    timeSig: null,
    danceability: pct(f?.danceability),
    energy: pct(f?.energy),
    valence: pct(f?.valence),
    popularity: typeof track.popularity === "number" ? track.popularity : null,
    genres: [],
    url: track.href ?? null,
  };
}

/** 트랙 목록에 BPM·키 등 오디오 특성을 붙인다 (한 번에 40개까지 조회 가능). */
async function withFeatures(tracks: any[]): Promise<Song[]> {
  const chunks: any[][] = [];
  for (let i = 0; i < tracks.length; i += 40) chunks.push(tracks.slice(i, i + 40));
  const feats = new Map<string, any>();
  const results = await pool(chunks, 4, (c) =>
    call(`/audio-features?ids=${c.map((t) => t.id).join(",")}`),
  );
  for (const r of results) for (const f of r?.content ?? []) feats.set(f.id, f);
  return tracks.map((t) => toSong(t, feats.get(t.id)));
}

/**
 * ReccoBeats 자체 검색은 제목만 맞춰서 "제목 + 아티스트" 검색이 안 된다.
 * 그래서 Deezer 공개 검색(키 불필요)으로 곡을 찾고, ISRC로 ReccoBeats 곡을 조회한다.
 */
async function deezerIsrcs(q: string): Promise<string[]> {
  const res = await fetch(
    `https://api.deezer.com/search?limit=20&q=${encodeURIComponent(q)}`,
    { signal: AbortSignal.timeout(10000) },
  );
  if (!res.ok) throw new Error(`Deezer 검색 실패 (HTTP ${res.status})`);
  const data = await res.json();
  const isrcs = (data?.data ?? []).map((t: any) => t.isrc).filter(Boolean);
  return [...new Set<string>(isrcs)];
}

export async function reccoSearch(q: string): Promise<Song[]> {
  let tracks: any[] = [];
  try {
    const isrcs = await deezerIsrcs(q);
    if (isrcs.length) {
      const data = await call(`/track?ids=${isrcs.join(",")}`);
      const byIsrc = new Map<string, any>();
      for (const t of data?.content ?? []) if (!byIsrc.has(t.isrc)) byIsrc.set(t.isrc, t);
      tracks = isrcs.map((i) => byIsrc.get(i)).filter(Boolean);
    }
  } catch {
    // Deezer가 안 되면 아래 제목 검색으로 대체
  }
  if (!tracks.length) {
    const data = await call(`/track/search?searchText=${encodeURIComponent(q)}&size=20`);
    tracks = data?.content ?? [];
  }
  return withFeatures(tracks);
}

export async function reccoSong(id: string): Promise<Song | null> {
  const data = await call(`/track?ids=${encodeURIComponent(id)}`);
  const track = data?.content?.[0];
  return track ? (await withFeatures([track]))[0] : null;
}

/**
 * 시드 곡과 비슷한 곡을 원하는 템포 근처에서 모은다.
 * 추천 API의 tempo 목표값은 실제 결과보다 낮게 나오는 경향이 있어(실측),
 * 목표를 1배·1.15배·1.3배로 나눠 여러 번 요청해 후보를 넓게 확보한다.
 * popularity 목표를 줘서 너무 생소한 곡만 나오지 않게 한다.
 */
export async function reccoCandidates(seedId: string, wanted: number[]): Promise<Song[]> {
  const targets = new Set<number>();
  for (const w of wanted) for (const m of [1, 1.15, 1.3]) targets.add(Math.round(w * m));
  const lists = await pool([...targets], 4, (t) =>
    call(`/track/recommendation?size=100&seeds=${encodeURIComponent(seedId)}&tempo=${t}&popularity=70`),
  );
  if (!lists.length) throw new Error("ReccoBeats에서 추천 후보를 가져오지 못했습니다.");
  const byId = new Map<string, any>();
  for (const l of lists) for (const t of l?.content ?? []) byId.set(t.id, t);
  return withFeatures([...byId.values()]);
}
