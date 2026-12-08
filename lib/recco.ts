import { coverByIsrc, findIsrc, genresByIsrc, searchTracks, similarArtists, trackByIsrc, type Hit } from "./deezer.ts";
import { listenedTogether } from "./listenbrainz.ts";
import { isCoverVersion, isSameSong } from "./match.ts";
import { persisted, WEEK } from "./persist.ts";
import { analyzePreview } from "./preview.ts";
import { itunesInfo } from "./itunes.ts";
import { spotifyEnabled, spotifySearch } from "./spotify.ts";
import type { Song } from "./types.ts";

// ReccoBeats (https://reccobeats.com) 클라이언트. API 키가 필요 없다.
const BASE = "https://api.reccobeats.com/v1";
const TTL = 1000 * 60 * 60 * 6;
const cache = new Map<string, { at: number; data: unknown }>();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// 무료 서비스에 부담을 주지 않도록 동시 요청을 4개로 제한한다 (6개일 때 요청 한도 429에 자주 걸렸다).
let active = 0;
const waiting: (() => void)[] = [];
async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= 4) await new Promise<void>((r) => waiting.push(r));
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
    instrumental: pct(f?.instrumentalness),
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
  let hits: Hit[] = [];
  let fromSpotify = false;
  if (spotifyEnabled) {
    try {
      hits = await spotifySearch(q);
      if (hits.length) {
        const data = await call(`/track?ids=${hits.map((h) => h.spotifyId).join(",")}`);
        const bySpotifyId = new Map<string, any>();
        for (const t of data?.content ?? []) bySpotifyId.set(spotifyIdOf(t.href), t);
        tracks = hits.map((h) => bySpotifyId.get(h.spotifyId!)).filter(Boolean);
        fromSpotify = true;
      }
    } catch {
      // Spotify가 안 되면 아래 Deezer 검색으로 대체
      hits = [];
    }
  }
  if (!hits.length) try {
    hits = await searchTracks(q);
    if (hits.length) {
      const data = await call(`/track?ids=${hits.map((h) => h.isrc).join(",")}`);
      const byIsrc = new Map<string, any>();
      // 같은 ISRC로 중복 레코드가 여럿 있어서, 가장 인기 있는(대표) 레코드를 고른다
      for (const t of data?.content ?? []) {
        const prev = byIsrc.get(t.isrc);
        if (!prev || (t.popularity ?? 0) > (prev.popularity ?? 0)) byIsrc.set(t.isrc, t);
      }
      tracks = hits.map((h) => byIsrc.get(h.isrc)).filter(Boolean);
    }
  } catch {
    // Deezer가 안 되면 아래 제목 검색으로 대체
    hits = [];
  }
  if (!hits.length) {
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

  // 검색 상위에 나왔지만 ReccoBeats에 없는 곡(주로 신곡)도 고를 수 있게 넣는다.
  // 이런 곡은 기준 곡으로 고를 때 미리듣기 음원을 분석해 BPM을 구한다 (reccoSong 참고).
  const inRecco = new Set(tracks.flatMap((t) => [t.isrc, spotifyIdOf(t.href)]));
  const position = (s: Song) => {
    const i = hits.findIndex((h) =>
      s.id.startsWith("isrc:") ? h.isrc === s.isrc : h.spotifyId === spotifyIdOf(s.url),
    );
    return i < 0 ? hits.length : i;
  };
  const stubs = hits
    .slice(0, fromSpotify ? 5 : 3)
    .filter((h) => h.isrc && !inRecco.has(h.isrc) && !inRecco.has(h.spotifyId))
    .filter((h) => !isCoverVersion(h.title, h.artist))
    .map(stubSong)
    .filter((stub, i, all) => all.findIndex((x) => isSameSong(x, stub)) === i)
    .filter((stub) => !songs.some((s) => isSameSong(s, stub)));
  // 검색 결과에 딸려 온 앨범 커버를 붙인다
  songs = songs.map((s) => {
    const hit = hits.find((h) => h.spotifyId === spotifyIdOf(s.url)) ?? hits.find((h) => h.isrc === s.isrc);
    return hit?.img ? { ...s, img: hit.img } : s;
  });
  if (stubs.length) {
    songs = fromSpotify
      ? [...songs, ...stubs].sort((a, b) => position(a) - position(b))
      : [...stubs, ...songs];
  }

  songs = songs.slice(0, 20);
  for (const s of songs) songCache.set(s.id, s);
  return songs;
}

const spotifyIdOf = (href: unknown) => String(href ?? "").split("/").pop() ?? "";

/** ReccoBeats에 없는 곡의 임시 항목. BPM 등은 기준 곡으로 고를 때 채운다. */
const stubSong = (h: { isrc: string; title: string; artist: string; url: string | null; popularity?: number | null; img?: string | null }): Song => ({
  id: `isrc:${h.isrc}`,
  title: h.title,
  artist: h.artist,
  bpm: null,
  key: null,
  timeSig: null,
  danceability: null,
  energy: null,
  valence: null,
  popularity: h.popularity ?? null,
  genres: [],
  url: h.url,
  isrc: h.isrc,
  img: h.img ?? null,
});

// 검색 결과에서 고른 곡을 추천 때 다시 조회하지 않도록 기억해 둔다
const songCache = new Map<string, Song>();

export async function reccoSong(id: string): Promise<Song | null> {
  const cached = songCache.get(id);
  if (cached?.bpm != null) return cached;
  if (id.startsWith("isrc:")) return analyzedSong(id.slice(5), cached);
  if (cached) return cached;
  const data = await call(`/track?ids=${encodeURIComponent(id)}`);
  const track = data?.content?.[0];
  return track ? (await withFeatures([track]))[0] : null;
}

/** ReccoBeats에 없는 곡: Deezer의 30초 미리듣기를 분석해 BPM·에너지 등을 채운다. */
async function analyzedSong(isrc: string, stub?: Song): Promise<Song | null> {
  if (!/^[A-Za-z0-9]{12}$/.test(isrc)) return null;
  const track = await trackByIsrc(isrc);
  if (!track && !stub) return null;
  if (!track?.preview) throw new Error("이 곡은 미리듣기 음원이 없어 BPM을 분석할 수 없습니다.");
  const features = await analyzePreview(track.preview);
  if (!features) throw new Error("이 곡의 BPM을 분석하지 못했습니다.");
  const song: Song = {
    ...(stub ?? stubSong({ isrc, title: track.title, artist: track.artist, url: track.url, img: track.img })),
    ...features,
    analyzed: true,
  };
  songCache.set(song.id, song);
  return song;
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

/** 한 번의 추천에서 iTunes(예비 출처)를 부르는 최대 곡 수. iTunes 한도가 분당 약 20회다. */
const ITUNES_PER_CALL = 10;

/** Deezer에서 못 찾은 곡을 iTunes에서 찾는다. 이번 호출의 몫(budget)을 다 쓰면 찾지 않는다. */
function itunesFallback(s: Song, budget: { left: number }) {
  if (budget.left <= 0) return null;
  budget.left--;
  return itunesInfo(s.artist, s.title).catch(() => null);
}

/**
 * 앨범 커버가 없는 곡에 Deezer에서 찾은 커버를 붙인다 (ReccoBeats에는 이미지가 없다).
 * Deezer에 없는 곡은 iTunes에서 찾는다.
 * 커버 때문에 추천이 늦어지지 않도록 4초 안에 못 찾은 곡은 커버 없이 둔다.
 */
export async function withCovers<T extends Song>(songs: T[]): Promise<T[]> {
  const giveUp = new Promise<null>((r) => setTimeout(() => r(null), 4000));
  const budget = { left: ITUNES_PER_CALL };
  const find = async (s: T) => {
    const img = s.isrc ? await coverByIsrc(s.isrc) : null;
    return img ?? (await itunesFallback(s, budget))?.img ?? null;
  };
  return Promise.all(
    songs.map(async (s) => {
      if (s.img) return s;
      const img = await Promise.race([find(s), giveUp]);
      return img ? { ...s, img } : s;
    }),
  );
}

/**
 * Deezer 앨범 장르를 붙인다. Deezer에 없거나 장르가 비어 있는 곡은 iTunes 장르를 쓴다.
 * 그래도 못 찾은 곡은 그대로(장르 모름) 둔다.
 */
export async function withGenres<T extends Song>(songs: T[], maxWaitMs?: number): Promise<T[]> {
  // 여러 곡을 한꺼번에 볼 때는 정해진 시간 안에 못 찾은 곡을 장르 없이 둔다
  const giveUp = maxWaitMs
    ? new Promise<string[]>((r) => setTimeout(() => r([]), maxWaitMs))
    : null;
  const budget = { left: ITUNES_PER_CALL };
  const find = async (s: T): Promise<string[]> => {
    const deezer = s.isrc ? await genresByIsrc(s.isrc) : [];
    if (deezer.length) return deezer;
    return (await itunesFallback(s, budget))?.genres ?? [];
  };
  return Promise.all(
    songs.map(async (s) => {
      if (s.genres.length) return s;
      const genres = await (giveUp ? Promise.race([find(s), giveUp]) : find(s));
      return genres.length ? { ...s, genres } : s;
    }),
  );
}

/**
 * 비슷한 아티스트(Deezer 기준, 8팀)의 곡을 ReccoBeats에서 모은다.
 * 추천 API는 장르를 가리지 않아서, 같은 장르·분위기의 후보는 이쪽에서 확보한다.
 */
export async function similarArtistSongs(seed: Song): Promise<Song[]> {
  if (!seed.isrc) return [];
  const names = await similarArtists(seed.isrc, 8).catch((): string[] => []);
  const lists = await pool(names, 6, (name) =>
    // 시드 아티스트와 가장 비슷한 3팀은 100곡, 나머지는 50곡만 본다
    artistSongs(name, names.indexOf(name) < 4 ? 2 : 1),
  );
  const byId = new Map<string, Song>();
  for (const l of lists) for (const s of l) byId.set(s.id, s);
  return [...byId.values()].map((s) => ({ ...s, related: true }));
}

/**
 * 한 아티스트의 곡(BPM 등 특성 포함)을 가져온다. 아티스트 단위로 일주일간 저장해 두어서,
 * 다른 기준 곡을 조회할 때 같은 아티스트가 겹치면 ReccoBeats에 다시 묻지 않는다.
 */
function artistSongs(name: string, pageCount: number): Promise<Song[]> {
  return persisted(`recco:artist-songs:v1:${name.toLowerCase()}:${pageCount}`, WEEK, async () => {
    const found = await call(`/artist/search?searchText=${encodeURIComponent(name)}&size=5`);
    const artist = (found?.content ?? []).find(
      (a: any) => String(a.name).toLowerCase() === name.toLowerCase(),
    );
    if (!artist) return [];
    const pages = await Promise.all(
      Array.from({ length: pageCount }, (_, p) => call(`/artist/${artist.id}/track?size=50&page=${p}`)),
    );
    const tracks = known(pages.flatMap((p) => p?.content ?? []));
    const songs = await withFeatures(tracks);
    // 특성 조회가 일부 실패했으면(BPM 없는 곡이 많으면) 불완전한 결과가 저장되지 않게 실패로 처리한다
    if (songs.length && songs.filter((s) => s.bpm == null).length > songs.length / 2) {
      throw new Error(`ReccoBeats 특성 조회 실패: ${name}`);
    }
    return songs;
  }).then((songs) =>
    // 저장해 둔 목록은 필터 규칙이 바뀌기 전 것일 수 있으므로 꺼낼 때도 다시 거른다
    songs.filter((s) => !isCoverVersion(s.title, s.artist)),
  );
}

/**
 * 사람들이 기준 곡과 함께 듣는 곡(ListenBrainz 기준)을 ReccoBeats에서 찾아 온다.
 * ListenBrainz는 제목·가수만 알려주므로 Deezer에서 ISRC를 찾고, 그 ISRC로 ReccoBeats 곡을 조회한다.
 */
export async function listenedTogetherSongs(seed: Song): Promise<Song[]> {
  if (!seed.isrc) return [];
  const similar = await listenedTogether(seed.isrc, 30);
  const isrcs = [...new Set(await pool(similar, 5, (t) => findIsrc(t.artist, t.title)))].filter(
    (i): i is string => !!i,
  );
  if (!isrcs.length) return [];
  const data = await call(`/track?ids=${isrcs.slice(0, 40).join(",")}`);
  // 같은 ISRC로 중복 레코드가 여럿 있으면 가장 인기 있는(대표) 레코드를 고른다
  const byIsrc = new Map<string, any>();
  for (const t of data?.content ?? []) {
    const prev = byIsrc.get(t.isrc);
    if (!prev || (t.popularity ?? 0) > (prev.popularity ?? 0)) byIsrc.set(t.isrc, t);
  }
  const tracks = [...byIsrc.values()].filter(original);
  return (await withFeatures(tracks)).map((s) => ({ ...s, together: true }));
}
