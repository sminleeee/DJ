import { scoreSong, targetBpms } from "./match.ts";
import { getSong, source, songsByTempo } from "./provider.ts";
import { reccoCandidates, similarArtistSongs, withGenres } from "./recco.ts";
import type { Recommendation, Song } from "./types.ts";

async function pool<T, R>(items: T[], size: number, fn: (x: T) => Promise<R>) {
  const out: PromiseSettledResult<R>[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++;
        try {
          out[idx] = { status: "fulfilled", value: await fn(items[idx]) };
        } catch (reason) {
          out[idx] = { status: "rejected", reason };
        }
      }
    }),
  );
  return out;
}

export async function recommend(
  id: string,
  tol: number,
  octave: boolean,
): Promise<{ seed: Song; results: Recommendation[] }> {
  const found = await getSong(id);
  if (!found) throw new Error("곡을 찾을 수 없습니다.");
  let seed: Song = found;
  if (seed.bpm == null) throw new Error("이 곡은 BPM 정보가 없어 추천할 수 없습니다.");

  const same = (s: Song) =>
    s.id === seed.id ||
    (s.title.toLowerCase() === seed.title.toLowerCase() &&
      s.artist.toLowerCase() === seed.artist.toLowerCase());
  const byId = new Map<string, Song>();
  let scoringSeed: Song | null = null;

  if (source === "recco") {
    // 느낌이 맞는 곡만 남기므로, 후보는 비슷한 아티스트의 곡에서 모은다
    const [similar, seeded] = await Promise.all([
      similarArtistSongs(seed).catch(() => []),
      withGenres([seed]),
    ]);
    seed = seeded[0];
    let candidates = similar;
    if (!candidates.length) {
      // 비슷한 아티스트를 못 찾은 곡은 느낌을 판단할 근거가 없어, 템포 기준 추천으로 대신한다
      const wanted = [seed.bpm!, ...(octave ? [seed.bpm! * 2, seed.bpm! / 2] : [])].filter(
        (b) => b >= 40 && b <= 220,
      );
      candidates = await reccoCandidates(seed.id, wanted);
      scoringSeed = { ...seed, genres: [] };
    } else {
      scoringSeed = seed;
    }
    for (const song of candidates) if (!same(song)) byId.set(song.id, song);
  } else {
    const settled = await pool(targetBpms(seed.bpm, tol, octave), 4, songsByTempo);
    if (settled.every((s) => s.status === "rejected")) {
      throw (settled[0] as PromiseRejectedResult).reason;
    }
    for (const s of settled) {
      if (s.status !== "fulfilled") continue;
      for (const song of s.value) if (!same(song)) byId.set(song.id, song);
    }
  }

  const rank = (songs: Song[]) =>
    songs
      .map((c) => scoreSong(scoringSeed ?? seed, c, tol, octave))
      .filter((r): r is Recommendation => !!r)
      .sort((a, b) => b.score - a.score || a.bpmDiff - b.bpmDiff);

  let ranked = rank([...byId.values()]).slice(0, 200);

  // 템포 목록에는 키·박자 정보가 빠져 있을 수 있어 상위 후보만 상세 조회로 보강한다.
  if (source === "getsongbpm") {
    const need = ranked.slice(0, 24).filter((r) => !r.key || !r.timeSig);
    const details = await pool(need, 4, (r) => getSong(r.id));
    details.forEach((d, i) => {
      if (d.status === "fulfilled" && d.value) {
        byId.set(need[i].id, { ...byId.get(need[i].id)!, ...d.value });
      }
    });
    ranked = rank(ranked.map((r) => byId.get(r.id)!));
  }

  // 같은 곡의 다른 버전(앨범·재발매)은 순위가 높은 하나만 남긴다
  const seen = new Set<string>();
  const results = ranked.filter((r) => {
    const k = `${r.title.toLowerCase()}|${r.artist.toLowerCase()}`;
    if (seen.has(k) || (r.isrc && seen.has(r.isrc))) return false;
    seen.add(k);
    if (r.isrc) seen.add(r.isrc);
    return true;
  });
  return { seed, results: results.slice(0, 60) };
}
