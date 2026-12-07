"use client";

import { useEffect, useMemo, useState } from "react";
import { camelot, genreFamilies } from "@/lib/match";
import type { Recommendation, Song } from "@/lib/types";

const FAMILY_LABEL: Record<string, string> = {
  hiphop: "힙합", rnb: "R&B·소울", dance: "하우스·댄스", pop: "팝", afro: "아프로·라틴", rock: "록·인디", country: "컨트리·포크", asian: "K-POP·아시아",
};
const REL_LABEL = { same: "", double: "×2 템포", half: "½ 템포" } as const;

async function getJson(url: string) {
  const res = await fetch(url);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? "요청에 실패했습니다.");
  return data;
}

const listenUrl = (s: Song) =>
  s.url ??
  `https://www.youtube.com/results?search_query=${encodeURIComponent(`${s.artist} ${s.title}`)}`;

export default function Home() {
  const [q, setQ] = useState("");
  const [songs, setSongs] = useState<Song[] | null>(null);
  const [source, setSource] = useState("");
  const [seedId, setSeedId] = useState<string | null>(null);
  const [seed, setSeed] = useState<Song | null>(null);
  const [recs, setRecs] = useState<Recommendation[]>([]);
  const [tol, setTol] = useState(3);
  const [octave, setOctave] = useState(true);
  const [family, setFamily] = useState("");
  const [keyOnly, setKeyOnly] = useState(false);
  const [relatedOnly, setRelatedOnly] = useState(false);
  const [sort, setSort] = useState<"match" | "pop">("match");
  const [minPop, setMinPop] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    getJson("/api/search").then((d) => setSource(d.source)).catch(() => {});
  }, []);

  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (!q.trim()) return;
    setLoading(true);
    setError("");
    setSeedId(null);
    setSeed(null);
    try {
      const d = await getJson(`/api/search?q=${encodeURIComponent(q.trim())}`);
      setSongs(d.songs);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!seedId) return;
    let stale = false;
    setLoading(true);
    setError("");
    getJson(`/api/recommend?id=${encodeURIComponent(seedId)}&tol=${tol}&octave=${octave ? 1 : 0}`)
      .then((d) => {
        if (stale) return;
        setSeed(d.seed);
        setRecs(d.results);
      })
      .catch((err) => !stale && setError(err.message))
      .finally(() => !stale && setLoading(false));
    return () => {
      stale = true;
    };
  }, [seedId, tol, octave]);

  const families = useMemo(
    () => [...new Set(recs.flatMap((r) => genreFamilies(r.genres)))],
    [recs],
  );
  const filtered = recs.filter(
    (r) =>
      (!family || genreFamilies(r.genres).includes(family)) &&
      (!keyOnly || r.keyCompatible) &&
      (!relatedOnly || r.related) &&
      (r.popularity ?? 0) >= minPop,
  );
  // 서버가 준 순서는 매칭순(점수 + 약간의 인기 가산). 인기순은 인기도가 같으면 점수로 정렬.
  const shown = (
    sort === "pop"
      ? [...filtered].sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0) || b.score - a.score)
      : filtered
  ).slice(0, 40);

  return (
    <main>
      <h1>DJ Set Finder</h1>
      <p className="sub">곡을 고르면 BPM·비트·느낌이 비슷한, 이어 틀기 좋은 곡을 찾아줍니다.</p>

      {source === "demo" && (
        <div className="notice">
          데모 모드: API 키가 없어 내장 샘플 곡(약 55곡, BPM은 대략값)으로 동작 중입니다.
          예: “Drake”, “SZA”, “Daft Punk”
        </div>
      )}

      <form className="search" onSubmit={search}>
        <input
          type="text"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="곡 제목 또는 아티스트로 검색"
          aria-label="곡 검색"
        />
        <button className="primary" disabled={loading}>검색</button>
      </form>

      {error && <div className="notice error" style={{ marginTop: 16 }}>{error}</div>}

      {!seedId && songs && (
        <>
          <h2>검색 결과 — 기준이 될 곡을 고르세요</h2>
          {songs.length === 0 && <p className="empty">결과가 없습니다.</p>}
          <ul>
            {songs.map((s) => (
              <li key={s.id}>
                <button className="row" onClick={() => setSeedId(s.id)}>
                  <div className="info">
                    <div className="title">{s.title}</div>
                    <div className="artist">{s.artist}</div>
                  </div>
                  {s.popularity != null && <span className="tag">인기 {s.popularity}</span>}
                  {s.bpm && <span className="tag bpm">{s.bpm} BPM</span>}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      {seedId && !seed && loading && (
        <p className="empty">비슷한 곡을 찾는 중… 처음 조회하는 곡은 10초쯤 걸립니다.</p>
      )}

      {seedId && seed && (
        <>
          <h2>기준 곡</h2>
          <div className="row seed">
            <div className="info">
              <div className="title">{seed.title}</div>
              <div className="artist">{seed.artist}</div>
              <div className="tags">
                <span className="tag bpm">{seed.bpm} BPM</span>
                {seed.key && <span className="tag">{seed.key} · {camelot(seed.key)}</span>}
                {seed.timeSig && <span className="tag">{seed.timeSig}</span>}
                {seed.genres.map((g) => <span className="tag" key={g}>{g}</span>)}
                {seed.energy != null && <span className="tag">에너지 {seed.energy}</span>}
              </div>
            </div>
            <button onClick={() => { setSeedId(null); setSeed(null); }}>다른 곡</button>
          </div>

          <div className="controls">
            <label>
              BPM 허용 범위
              <select value={tol} onChange={(e) => setTol(+e.target.value)}>
                {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>±{n}</option>)}
              </select>
            </label>
            <label>
              <input type="checkbox" checked={octave} onChange={(e) => setOctave(e.target.checked)} />
              두 배·절반 템포 포함
            </label>
            <label>
              <input type="checkbox" checked={keyOnly} onChange={(e) => setKeyOnly(e.target.checked)} />
              키가 어울리는 곡만
            </label>
            {recs.some((r) => r.popularity != null) && (
              <>
                <label>
                  정렬
                  <select value={sort} onChange={(e) => setSort(e.target.value as "match" | "pop")}>
                    <option value="match">매칭순</option>
                    <option value="pop">인기순</option>
                  </select>
                </label>
                <label>
                  인기도
                  <select value={minPop} onChange={(e) => setMinPop(+e.target.value)}>
                    <option value={0}>전체</option>
                    <option value={40}>40 이상</option>
                    <option value={60}>60 이상</option>
                    <option value={75}>75 이상</option>
                  </select>
                </label>
              </>
            )}
            {recs.some((r) => r.related) && (
              <label>
                <input type="checkbox" checked={relatedOnly} onChange={(e) => setRelatedOnly(e.target.checked)} />
                비슷한 아티스트만
              </label>
            )}
            {families.length > 0 && (
              <label>
                장르
                <select value={family} onChange={(e) => setFamily(e.target.value)}>
                  <option value="">전체</option>
                  {families.map((f) => <option key={f} value={f}>{FAMILY_LABEL[f] ?? f}</option>)}
                </select>
              </label>
            )}
          </div>

          <h2>추천 곡 {loading ? "찾는 중… (처음엔 10초쯤 걸립니다)" : `${shown.length}곡`}</h2>
          {!loading && shown.length === 0 && (
            <p className="empty">조건에 맞는 곡이 없습니다. BPM 허용 범위를 넓혀 보세요.</p>
          )}
          <ul>
            {shown.map((r) => (
              <li className="row" key={r.id}>
                <div className="info">
                  <div className="title">{r.title}</div>
                  <div className="artist">{r.artist}</div>
                  <div className="tags">
                    <span className="tag bpm">
                      {r.bpm} BPM{REL_LABEL[r.relation] && ` · ${REL_LABEL[r.relation]}`}
                    </span>
                    {r.key && (
                      <span className={`tag ${r.keyCompatible ? "ok" : ""}`}>
                        {r.key} · {r.camelot}
                      </span>
                    )}
                    {r.related && <span className="tag ok">비슷한 아티스트</span>}
                    {r.genres.slice(0, 3).map((g) => <span className="tag" key={g}>{g}</span>)}
                    {r.energy != null && <span className="tag">에너지 {r.energy}</span>}
                    {r.popularity != null && <span className="tag">인기 {r.popularity}</span>}
                  </div>
                </div>
                <a className="listen" href={listenUrl(r)} target="_blank" rel="noreferrer">듣기 ↗</a>
                <div className="score">
                  <b>{r.score}</b>
                  <span>{r.bpmDiff === 0 ? "BPM 일치" : `BPM 차 ${r.bpmDiff}`}</span>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      <footer>
        점수 = BPM 45% + 비트(그루브·에너지) 20% + 느낌(비슷한 아티스트·장르) 20% + 키 호환 15%.
        {" "}데이터: <a href="https://reccobeats.com">ReccoBeats</a> ·{" "}
        <a href="https://getsongbpm.com">GetSongBPM.com</a>
      </footer>
    </main>
  );
}
