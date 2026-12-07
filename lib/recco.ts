import { genresByIsrc, searchIsrcs, similarArtists } from "./deezer.ts";
import { isCoverVersion } from "./match.ts";
import { spotifyEnabled, spotifySearchIds } from "./spotify.ts";
import type { Song } from "./types.ts";

// ReccoBeats (https://reccobeats.com) 클라이언트. API 키가 필요 없다.
const BASE = "https://api.reccobeats.com/v1";
const TTL = 1000 * 60 * 60 * 6;
const cache = new Map<string, { at: number; data: unknown }>();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// 무료 서비스에 부담을 주지 않도록 동시 요청을 6개로 제한한다.
let active = 0;
const waiting: (() => void)[] = [];
async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= 6) await new Promise<void>((r) => waiting.push(r));
  active++;
  try {
    return await fn();
  } finally {
    active--;
    waiting.shift()?.();
  }
}

async function call(path: string): Promise<any> {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < TTL) return hit.data;
  for (let attempt = 0; ; attempt++) {
    const res = await slot(() =>
      fetch(`${BASE}${path}`, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(20000),
      }),
    );
    if (res.ok) {
      const data = await res.json();
      cache.set(path, { at: Date.now(), data });
      return data;
    }
    // 요청 한도(429)나 일시 오류는 잠깐 쉬었다가 두 번까지 재시도
    if ((res.status === 429 || res.status >= 500) && attempt < 2) {
      const wait = Number(res.headers.get("retry-after")) || 1.5 * (attempt + 1);
      await sleep(Math.min(wait, 5) * 1000);
      continue;
    }
    console.warn(`ReccoBeats ${res.status}: ${path.slice(0, 80)}`);
    throw new Error(`ReccoBeats 요청 실패 (HTTP ${res.status})`);
  }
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
    isrc: track.isrc ?? null,
  };
}

/** 트랙 목록에 BPM·키 등 오디오 특성을 붙인다 (한 번에 40개까지 조회 가능). */
async function withFeatures(tracks: any[]): Promise<Song[]> {
  const chunks: any[][] = [];
  for (let i = 0; i < tracks.length; i += 40) chunks.push(tracks.slice(i, i + 40));
  const feats = new Map<string, any>();
  const results = await pool(chunks, 6, (c) =>
    call(`/audio-features?ids=${c.map((t) => t.id).join(",")}`),
  );
  for (const r of results) for (const f of r?.content ?? []) feats.set(f.id, f);
  return tracks.map((t) => toSong(t, feats.get(t.id)));
}

// ReccoBeats 자체 검색은 제목만 맞춰서 "제목 + 아티스트" 검색이 안 된다.
// Spotify 키가 있으면 Spotify 검색을 쓰고(ReccoBeats는 Spotify ID로 조회 가능),
// 없으면 Deezer 검색으로 곡을 찾아 ISRC로 ReccoBeats 곡을 조회한다.
export async function reccoSearch(q: string): Promise<Song[]> {
  let tracks: any[] = [];
  let fromSpotify = false;
  if (spotifyEnabled) {
    try {
      const ids = await spotifySearchIds(q);
      if (ids.length) {
        const data = await call(`/track?ids=${ids.join(",")}`);
        const bySpotifyId = new Map<string, any>();
        for (const t of data?.content ?? []) {
          bySpotifyId.set(String(t.href ?? "").split("/").pop() ?? "", t);
        }
        tracks = ids.map((i) => bySpotifyId.get(i)).filter(Boolean);
        fromSpotify = tracks.length > 0;
      }
    } catch {
      // Spotify가 안 되면 아래 Deezer 검색으로 대체
    }
  }
  if (!tracks.length) try {
    const isrcs = await searchIsrcs(q);
    if (isrcs.length) {
      const data = await call(`/track?ids=${isrcs.join(",")}`);
      const byIsrc = new Map<string, any>();
      // 같은 ISRC로 중복 레코드가 여럿 있어서, 가장 인기 있는(대표) 레코드를 고른다
      for (const t of data?.content ?? []) {
        const prev = byIsrc.get(t.isrc);
        if (!prev || (t.popularity ?? 0) > (prev.popularity ?? 0)) byIsrc.set(t.isrc, t);
      }
      tracks = isrcs.map((i) => byIsrc.get(i)).filter(Boolean);
    }
  } catch {
    // Deezer가 안 되면 아래 제목 검색으로 대체
  }
  if (!tracks.length) {
    const data = await call(`/track/search?searchText=${encodeURIComponent(q)}&size=20`);
    tracks = data?.content ?? [];
  }
  // 커버·가라오케 등 원곡이 아닌 버전은 뺀다
  let picked = tracks.filter(original);
  // 인기도 10 미만은 대부분 이름에 표시가 없는 커버·무명 버전이라, 다른 결과가 있으면 뺀다
  const popular = picked.filter((t) => (t.popularity ?? 0) >= 10);
  if (popular.length) picked = popular;
  // 같은 곡이 앨범·싱글별로 따로 등록돼 있으면 가장 인기 있는 하나만, 처음 나온 자리에 남긴다
  const best = new Map<string, any>();
  for (const t of picked) {
    const k = versionKey(t);
    const prev = best.get(k);
    if (!prev || (t.popularity ?? 0) > (prev.popularity ?? 0)) best.set(k, t);
  }
  const seen = new Set<string>();
  picked = picked.flatMap((t) => {
    const k = versionKey(t);
    if (seen.has(k)) return [];
    seen.add(k);
    return [best.get(k)];
  });
  let songs = await withFeatures(picked);
  // Spotify 검색은 관련도 순서를 그대로 쓰고, 그 외에는 인기순으로 정렬한다
  if (!fromSpotify) songs.sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0));
  songs = songs.slice(0, 20);
  for (const s of songs) songCache.set(s.id, s);
  return songs;
}

// 검색 결과에서 고른 곡을 추천 때 다시 조회하지 않도록 기억해 둔다
const songCache = new Map<string, Song>();

export async function reccoSong(id: string): Promise<Song | null> {
  const cached = songCache.get(id);
  if (cached) return cached;
  const data = await call(`/track?ids=${encodeURIComponent(id)}`);
  const track = data?.content?.[0];
  return track ? (await withFeatures([track]))[0] : null;
}

/**
 * 시드 곡과 비슷한 곡을 원하는 템포 근처에서 모은다.
 * 추천 API의 tempo 목표값은 실제 결과보다 낮게 나오는 경향이 있어(실측),
 * 원하는 템포의 1.25배를 목표로 준다 (목표 120 → 실제 중앙값 약 94).
 * popularity 목표를 줘서 너무 생소한 곡만 나오지 않게 한다.
 */
export async function reccoCandidates(seedId: string, wanted: number[]): Promise<Song[]> {
  const targets = new Set<number>();
  for (const w of wanted) targets.add(Math.round(w * 1.25));
  const lists = await pool([...targets], 6, (t) =>
    call(`/track/recommendation?size=100&seeds=${encodeURIComponent(seedId)}&tempo=${t}&popularity=70`),
  );
  if (!lists.length) throw new Error("ReccoBeats에서 추천 후보를 가져오지 못했습니다.");
  const byId = new Map<string, any>();
  for (const l of lists) for (const t of l?.content ?? []) byId.set(t.id, t);
  return withFeatures(known([...byId.values()]));
}

/** 제목과 아티스트 구성이 같으면 같은 곡으로 본다. */
const versionKey = (t: any) =>
  `${String(t.trackTitle ?? "").trim().toLowerCase()}|${(t.artists ?? [])
    .map((a: any) => String(a.name).toLowerCase())
    .sort()
    .join(",")}`;

const original = (t: any) =>
  !isCoverVersion(String(t.trackTitle ?? ""), (t.artists ?? []).map((a: any) => a.name).join(", "));

/** 무명 곡과 커버·가라오케 버전은 BPM 조회 전에 걸러 호출 수를 줄인다. */
const known = (tracks: any[]) => tracks.filter((t) => (t.popularity ?? 0) >= 15 && original(t));

/** Deezer 앨범 장르를 붙인다. ISRC가 없거나 조회에 실패한 곡은 그대로 둔다. */
export async function withGenres<T extends Song>(songs: T[]): Promise<T[]> {
  return Promise.all(
    songs.map(async (s) =>
      s.isrc && !s.genres.length ? { ...s, genres: await genresByIsrc(s.isrc) } : s,
    ),
  );
}

/**
 * 비슷한 아티스트(Deezer 기준)의 곡을 ReccoBeats에서 모은다.
 * 추천 API는 장르를 가리지 않아서, 같은 장르·분위기의 후보는 이쪽에서 확보한다.
 */
export async function similarArtistSongs(seed: Song): Promise<Song[]> {
  if (!seed.isrc) return [];
  const names = await similarArtists(seed.isrc, 7).catch((): string[] => []);
  const lists = await pool(names, 6, async (name) => {
    // 시드 아티스트와 가장 비슷한 3팀은 100곡, 나머지는 50곡만 본다
    const pageCount = names.indexOf(name) < 4 ? 2 : 1;
    const found = await call(`/artist/search?searchText=${encodeURIComponent(name)}&size=5`);
    const artist = (found?.content ?? []).find(
      (a: any) => String(a.name).toLowerCase() === name.toLowerCase(),
    );
    if (!artist) return [];
    const pages = await pool(Array.from({ length: pageCount }, (_, i) => i), 2, (p) =>
      call(`/artist/${artist.id}/track?size=50&page=${p}`),
    );
    return pages.flatMap((p) => p?.content ?? []);
  });
  const byId = new Map<string, any>();
  for (const l of lists) for (const t of l) byId.set(t.id, t);
  return (await withFeatures(known([...byId.values()]))).map((s) => ({ ...s, related: true }));
}
