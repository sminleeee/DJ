import { scoreSong, targetBpms } from "./match.ts";
import { getSong, source, songsByTempo } from "./provider.ts";
import { reccoCandidates } from "./recco.ts";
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

  const same = (s: Song) =>
    s.id === seed.id ||
    (s.title.toLowerCase() === seed.title.toLowerCase() &&
      s.artist.toLowerCase() === seed.artist.toLowerCase());
  const byId = new Map<string, Song>();

  if (source === "recco") {
    // 같은 템포, 두 배, 절반 근처에서 시드와 비슷한 곡을 모은다
    const wanted = [seed.bpm, ...(octave ? [seed.bpm * 2, seed.bpm / 2] : [])].filter(
      (b) => b >= 40 && b <= 220,
    );
    for (const song of await reccoCandidates(seed.id, wanted)) {
      if (!same(song)) byId.set(song.id, song);
    }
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

  // 점수가 비슷하면 더 알려진 곡을 앞에 둔다 (인기도 100 → 점수 12점 상당)
  const order = (r: Recommendation) => r.score + (r.popularity ?? 0) * 0.12;
  const rank = (songs: Song[]) =>
    songs
      .map((c) => scoreSong(seed, c, tol, octave))
      .filter((r): r is Recommendation => !!r)
      .sort((a, b) => order(b) - order(a) || a.bpmDiff - b.bpmDiff);

  let ranked = rank([...byId.values()]).slice(0, 60);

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

  return { seed, results: ranked.slice(0, 40) };
}
