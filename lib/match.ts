import type { BpmRelation, Recommendation, Song } from "./types.ts";

// 매칭 점수의 가중치: BPM과 비트가 가장 중요, 장르·키는 "느낌" 보조. 이 점수로 곡을 추린다.
export const WEIGHTS = { bpm: 0.42, beat: 0.28, genre: 0.18, key: 0.12 };
// 추린 곡을 정렬할 때 매칭 점수에 인기도를 이만큼 섞는다 (매칭 85 : 인기 15).
export const POPULARITY_WEIGHT = 0.15;

/** 시드 BPM 기준으로 조회해야 할 정수 BPM 목록 (±tol, 그리고 그 두 배/절반). */
export function targetBpms(seed: number, tol: number, octave: boolean): number[] {
  const out = new Set<number>();
  const s = Math.round(seed);
  for (let d = -tol; d <= tol; d++) {
    out.add(s + d);
    if (octave) {
      // 두 배 템포에서는 허용 폭도 두 배가 되므로 그 사이 정수를 모두 포함
      out.add(2 * (s + d));
      if (d < tol) out.add(2 * (s + d) + 1);
      out.add(Math.floor((s + d) / 2));
      out.add(Math.ceil((s + d) / 2));
    }
  }
  return [...out].filter((b) => b >= 40 && b <= 220).sort((a, b) => a - b);
}

/** 후보 템포가 시드와 같은/두 배/절반 중 어디에 가장 가까운지와, 시드 스케일로 환산한 차이. */
export function bpmMatch(seed: number, cand: number): { diff: number; relation: BpmRelation } {
  const opts: [BpmRelation, number][] = [
    ["same", Math.abs(cand - seed)],
    ["double", Math.abs(cand - seed * 2) / 2],
    ["half", Math.abs(cand - seed / 2) * 2],
  ];
  opts.sort((a, b) => a[1] - b[1]);
  return { relation: opts[0][0], diff: opts[0][1] };
}

const PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** "C♯m" → { n: 12, minor: true } (Camelot 12A) */
export function parseKey(key: string | null): { n: number; minor: boolean } | null {
  if (!key) return null;
  const m = key.trim().match(/^([A-Ga-g])\s*([#♯b♭]?)\s*(m(?!aj)|min)?/);
  if (!m) return null;
  let pc = PC[m[1].toUpperCase()];
  if (m[2] === "#" || m[2] === "♯") pc += 1;
  if (m[2] === "b" || m[2] === "♭") pc += 11;
  const minor = !!m[3];
  const majorPc = (pc + (minor ? 3 : 0)) % 12;
  return { n: ((majorPc * 7 + 7) % 12) + 1, minor };
}

export function camelot(key: string | null): string | null {
  const k = parseKey(key);
  return k ? `${k.n}${k.minor ? "A" : "B"}` : null;
}

/** 하모닉 믹싱 호환도 0–1. 정보가 없으면 중립값 0.5. */
export function keyScore(a: string | null, b: string | null): number {
  const x = parseKey(a);
  const y = parseKey(b);
  if (!x || !y) return 0.5;
  const d = Math.min((x.n - y.n + 12) % 12, (y.n - x.n + 12) % 12);
  if (d === 0) return x.minor === y.minor ? 1 : 0.8;
  if (x.minor !== y.minor) return 0;
  if (d === 1) return 0.8;
  if (d === 2) return 0.4;
  return 0;
}

const FAMILIES: Record<string, string[]> = {
  hiphop: ["hip hop", "hip-hop", "hiphop", "rap", "trap", "drill", "crunk", "grime"],
  rnb: ["r&b", "rnb", "soul", "funk", "new jack", "motown"],
  dance: ["house", "edm", "dance", "electro", "techno", "disco", "garage", "trance", "drum", "dubstep"],
  pop: ["pop"],
  afro: ["afro", "dancehall", "reggae", "latin", "reggaeton", "amapiano"],
  rock: ["rock", "metal", "punk", "indie", "alternative"],
  country: ["country", "folk"],
  asian: ["k-pop", "j-pop", "asian"],
};

const NEIGHBORS: [string, string][] = [
  ["hiphop", "rnb"],
  ["rnb", "pop"],
  ["dance", "pop"],
  ["afro", "hiphop"],
  ["afro", "rnb"],
];

export function genreFamilies(genres: string[]): string[] {
  const out = new Set<string>();
  for (const g of genres) {
    const s = g.toLowerCase();
    for (const [fam, words] of Object.entries(FAMILIES)) {
      if (words.some((w) => s.includes(w))) out.add(fam);
    }
  }
  return [...out];
}

export function genreScore(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0.4;
  const la = a.map((g) => g.toLowerCase());
  const lb = b.map((g) => g.toLowerCase());
  if (la.some((g) => lb.includes(g))) return 1;
  const fa = genreFamilies(a);
  const fb = genreFamilies(b);
  if (fa.some((f) => fb.includes(f))) return 0.7;
  // 셋에서 자주 섞어 트는 인접 장르
  if (NEIGHBORS.some(([x, y]) => (fa.includes(x) && fb.includes(y)) || (fa.includes(y) && fb.includes(x)))) {
    return 0.3;
  }
  return 0;
}

/**
 * 비트 느낌: 그루브(댄서빌리티)·에너지 근접도 + 박자표 일치.
 * 차이가 커질수록 점수가 빠르게 떨어지고(제곱), 둘 중 하나만 크게 어긋나도
 * 평균에 묻히지 않도록 더 나쁜 쪽을 절반 반영한다.
 */
export function beatScore(seed: Song, cand: Song): number {
  const feel = [
    beatCloseness(seed.danceability, cand.danceability),
    beatCloseness(seed.energy, cand.energy),
  ].filter((x): x is number => x != null);
  let score = 0.5;
  if (feel.length) {
    const avg = feel.reduce((a, b) => a + b, 0) / feel.length;
    score = 0.5 * avg + 0.5 * Math.min(...feel);
  }
  // 박자표가 다르면(예: 4/4 vs 3/4) 섞기 어려우므로 크게 감점
  if (seed.timeSig && cand.timeSig && seed.timeSig !== cand.timeSig) score *= 0.3;
  return score;
}

/** 차이 0 → 1, 10 → 0.51, 20 → 0.18, 35 이상 → 0 */
function beatCloseness(a?: number | null, b?: number | null): number | null {
  return a != null && b != null ? Math.max(0, 1 - Math.abs(a - b) / 35) ** 2 : null;
}

/** 0–100 값 두 개가 얼마나 가까운지 0–1. 40 이상 차이나면 0. */
function closeness(a?: number | null, b?: number | null): number | null {
  return a != null && b != null ? Math.max(0, 1 - Math.abs(a - b) / 40) : null;
}

/** 느낌: 장르 정보가 있으면 장르 겹침, 없으면 분위기(밝기) 근접도. */
export function feelScore(seed: Song, cand: Song): number {
  // 비슷한 아티스트의 곡이거나, 사람들이 기준 곡과 함께 듣는 곡이면 느낌이 맞는 것으로 본다
  if (cand.related || cand.together) return 1;
  if (seed.genres.length && cand.genres.length) return genreScore(seed.genres, cand.genres);
  // 시드 장르는 아는데 후보 장르를 모르면, 장르가 확인된 곡보다 앞서지 않게 낮은 중립값
  if (seed.genres.length) return 0.3;
  return closeness(seed.valence, cand.valence) ?? 0.4;
}

/**
 * BPM 허용 범위를 벗어나면 null.
 * match는 곡을 추릴 때 쓰는 매칭 점수, score는 여기에 인기도를 섞은 정렬용 점수.
 */
/** 기준 곡과 가수가 한 명이라도 겹치면(피처링 포함) 매칭 점수에 곱하는 값 */
export const SAME_ARTIST_FACTOR = 0.6;

const artistSet = (artist: string) =>
  artist.split(",").map((a) => a.trim().toLowerCase()).filter(Boolean);
export const sharesArtist = (a: { artist: string }, b: { artist: string }) => {
  const names = artistSet(b.artist);
  return artistSet(a.artist).some((n) => names.includes(n));
};

/** 연주곡으로 보는 기준 (ReccoBeats의 instrumentalness, 0~100) */
export const INSTRUMENTAL_MIN = 70;
const isInstrumental = (s: Song) => (s.instrumental ?? 0) >= INSTRUMENTAL_MIN;

/** 장르가 같다고 확인되지 않은 후보에 곱하는 값 */
export const GENRE_NEIGHBOR_FACTOR = 0.85;
export const GENRE_MISMATCH_FACTOR = 0.7;

/**
 * 기준 곡 장르를 알 때, 장르가 맞지 않거나 확인되지 않은 후보의 매칭 점수에 곱하는 값.
 * 인접 장르(R&B↔힙합 등)와 장르를 모르는 곡은 0.85, 전혀 다른 장르는 0.7.
 * 장르를 모르는 곡이 장르가 다르다고 확인된 곡보다 유리해지지 않게 하려는 것이다.
 * 비슷한 아티스트·함께 듣는 곡은 깎지 않는다.
 */
export function genreMismatchFactor(seed: Song, cand: Song, feel: number): number {
  if (cand.related || cand.together || !seed.genres.length) return 1;
  if (!cand.genres.length) return GENRE_NEIGHBOR_FACTOR;
  return feel >= 0.7 ? 1 : feel > 0 ? GENRE_NEIGHBOR_FACTOR : GENRE_MISMATCH_FACTOR;
}

export function scoreSong(
  seed: Song,
  cand: Song,
  tol: number,
  octave: boolean,
): Recommendation | null {
  if (seed.bpm == null || cand.bpm == null) return null;
  const { diff, relation } = bpmMatch(seed.bpm, cand.bpm);
  if (diff > tol + 1e-9) return null;
  if (!octave && relation !== "same") return null;
  // 가사 없는 연주곡은 뺀다. 기준 곡이 연주곡이면 연주곡끼리 이어 틀 수 있으니 그대로 둔다
  if (isInstrumental(cand) && !isInstrumental(seed)) return null;

  // 차이 0 → 1.0, 허용 한계 → 0.4. 두 배/절반 관계는 약간 감점.
  const bpm = (1 - 0.6 * (diff / Math.max(tol, 1))) * (relation === "same" ? 1 : 0.92);
  const parts = {
    bpm,
    beat: beatScore(seed, cand),
    genre: feelScore(seed, cand),
    key: keyScore(seed.key, cand.key),
    // 인기도 정보가 없는 데이터 소스에서는 이 항목을 빼고 나머지로만 계산한다
    popularity: cand.popularity != null ? cand.popularity / 100 : null,
  };
  const match =
    100 *
    (WEIGHTS.bpm * parts.bpm +
      WEIGHTS.beat * parts.beat +
      WEIGHTS.genre * parts.genre +
      WEIGHTS.key * parts.key) *
    // 같은 가수의 곡은 보통 이어 틀지 않으므로 크게 감점한다
    (sharesArtist(seed, cand) ? SAME_ARTIST_FACTOR : 1) *
    // 장르가 확인됐는데 다르면, BPM·키가 잘 맞아도 위로 올라오지 못하게 전체 점수를 깎는다
    genreMismatchFactor(seed, cand, parts.genre);
  const score =
    parts.popularity != null
      ? (1 - POPULARITY_WEIGHT) * match + POPULARITY_WEIGHT * 100 * parts.popularity
      : match;
  return {
    ...cand,
    score: Math.round(score),
    match: Math.round(match * 10) / 10,
    bpmDiff: Math.round(diff * 10) / 10,
    relation,
    camelot: camelot(cand.key),
    keyCompatible: parts.key >= 0.8,
    parts,
  };
}

const COVER_TITLE =
  /\b(karaoke|tribute|originally performed|made famous|in the style of|rendition|nightcore|lullab(y|ies) (version|rendition)|\d+d audio|cover version)\b/i;
// "cover", "live" 등은 "Cover Me", "Live Forever" 같은 원곡 제목에도 나오므로
// "- Live", "(Sped Up Version)" 같은 버전 표기 자리에 있을 때만 본다.
// 라이브는 "MTV Unplugged", "Ao Vivo"(포르투갈어), "En Vivo"/"En Directo"(스페인어), "Dal Vivo"(이탈리아어),
// "Tiny Desk Concert", "Live Lounge", "BBC Session", "Recorded at Spotify Studios" 같은 표기도 있다
const COVER_SUFFIX = /(\s-\s|[(\[])[^)\]]*\b(cover(ed)?|live|unplugged|ao vivo|en vivo|en directo|dal vivo|en concierto|in concert|concert|sessions?|tiny desk|recorded at|sped[\s-]?up|speed[\s-]?up|slowed|acoustic|instrumental|vocals?( only)?|a\s?cappella|acapella)\b/i;
const COVER_ARTIST = /\b(karaoke|tribute|string quartet|nightcore|lullab(y|ies)|cover band)\b/i;

/** 커버·가라오케·트리뷰트·라이브·스페드업·어쿠스틱·인스트루멘털처럼 원곡 음원이 아닌 버전인지 제목과 아티스트 이름으로 판단한다. */
export function isCoverVersion(title: string, artist: string): boolean {
  return COVER_TITLE.test(title) || COVER_SUFFIX.test(title) || COVER_ARTIST.test(artist);
}

/** "Kill Bill (feat. Doja Cat) - Remix" → "kill bill". 괄호와 " - " 뒤의 버전·피처링 표기를 뗀 제목. */
export function baseTitle(title: string): string {
  return title
    .replace(/\s*[(\[][^)\]]*[)\]]/g, "")
    .replace(/\s+-\s+.*$/, "")
    .replace(/\s+(feat\.?|ft\.?|with)\s+.*$/i, "")
    .trim()
    .toLowerCase();
}

const artistNames = (artist: string) =>
  artist.split(",").map((a) => a.trim().toLowerCase()).filter(Boolean);

/** 제목(버전 표기 제외)이 같고 아티스트가 한 명이라도 겹치면 같은 곡으로 본다. */
export function isSameSong(a: { title: string; artist: string }, b: { title: string; artist: string }): boolean {
  const ta = baseTitle(a.title);
  if (!ta || ta !== baseTitle(b.title)) return false;
  const names = artistNames(b.artist);
  return artistNames(a.artist).some((n) => names.includes(n));
}
