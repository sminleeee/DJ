import { scoreSong, targetBpms } from "./match.ts";
import { getSong, isDemo, songsByTempo } from "./provider.ts";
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
  const seed = await getSong(id);
  if (!seed) throw new Error("곡을 찾을 수 없습니다.");
  if (seed.bpm == null) throw new Error("이 곡은 BPM 정보가 없어 추천할 수 없습니다.");

  const settled = await pool(targetBpms(seed.bpm, tol, octave), 4, songsByTempo);
  if (settled.every((s) => s.status === "rejected")) {
    throw (settled[0] as PromiseRejectedResult).reason;
  }

  const same = (s: Song) =>
    s.id === seed.id ||
    (s.title.toLowerCase() === seed.title.toLowerCase() &&
      s.artist.toLowerCase() === seed.artist.toLowerCase());
  const byId = new Map<string, Song>();
  for (const s of settled) {
    if (s.status !== "fulfilled") continue;
    for (const song of s.value) if (!same(song)) byId.set(song.id, song);
  }

  const rank = (songs: Song[]) =>
    songs
      .map((c) => scoreSong(seed, c, tol, octave))
      .filter((r): r is Recommendation => !!r)
      .sort((a, b) => b.score - a.score || a.bpmDiff - b.bpmDiff);

  let ranked = rank([...byId.values()]).slice(0, 60);

  // 템포 목록에는 키·박자 정보가 빠져 있을 수 있어 상위 후보만 상세 조회로 보강한다.
  if (!isDemo) {
    const need = ranked.slice(0, 24).filter((r) => !r.key || !r.timeSig);
    const details = await pool(need, 4, (r) => getSong(r.id));
    details.forEach((d, i) => {
      if (d.status === "fulfilled" && d.value) {
        byId.set(need[i].id, { ...byId.get(need[i].id)!, ...d.value });
      }
    });
    ranked = rank(ranked.map((r) => byId.get(r.id)!));
  }

  return { seed, results: ranked.slice(0, 40) };
}
