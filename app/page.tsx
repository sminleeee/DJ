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

// 앨범 커버. 이미지가 없는 곡은 같은 크기의 빈 칸으로 자리를 맞춘다
const Cover = ({ song }: { song: Song }) =>
  song.img ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img className="cover" src={song.img} alt="" width={48} height={48} loading="lazy" />
  ) : (
    <div className="cover" aria-hidden="true" />
  );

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
        // 검색 결과에서 고른 곡은 검색 때 보인 커버(Spotify)를 그대로 쓴다
        const picked = songs?.find((x) => x.id === seedId);
        setSeed(picked?.img ? { ...d.seed, img: picked.img } : d.seed);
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
  // 서버가 매칭 점수로 추린 뒤 인기도를 섞은 점수 순으로 정렬해서 준다
  const shown = recs
    .filter(
      (r) =>
        (!family || genreFamilies(r.genres).includes(family)) &&
        (!keyOnly || r.keyCompatible),
    )
    .slice(0, 40);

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
                  <Cover song={s} />
                  <div className="info">
                    <div className="title">{s.title}</div>
                    <div className="artist">{s.artist}</div>
                  </div>
                  {s.popularity != null && <span className="tag">인기 {s.popularity}</span>}
                  {s.bpm && <span className="tag bpm">{s.bpm} BPM</span>}
                  {!s.bpm && s.id.startsWith("isrc:") && <span className="tag">고르면 BPM 분석</span>}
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
            <Cover song={seed} />
            <div className="info">
              <div className="title">{seed.title}</div>
              <div className="artist">{seed.artist}</div>
              <div className="tags">
                <span className="tag bpm">{seed.bpm} BPM</span>
                {seed.analyzed && <span className="tag">미리듣기로 분석 · 키 정보 없음</span>}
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
                {[1, 2, 3, 4, 5, 6, 8, 10].map((n) => <option key={n} value={n}>±{n}</option>)}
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
                <Cover song={r} />
                <div className="info">
                  <div className="title">{r.title}</div>
                  <div className="artist">{r.artist}</div>
                  <div className="tags">
                    {r.key && (
                      <span className={`tag ${r.keyCompatible ? "ok" : ""}`}>
                        {r.key} · {r.camelot}
                      </span>
                    )}
                    {r.together && <span className="tag ok">함께 듣는 곡</span>}
                    {r.related && <span className="tag ok">비슷한 아티스트</span>}
                    {r.genres.slice(0, 3).map((g) => <span className="tag" key={g}>{g}</span>)}
                    {r.energy != null && <span className="tag">에너지 {r.energy}</span>}
                    {r.popularity != null && <span className="tag">인기 {r.popularity}</span>}
                  </div>
                </div>
                <a className="listen" href={listenUrl(r)} target="_blank" rel="noreferrer">듣기 ↗</a>
                <div className="score">
                  <b>{r.bpm}</b>
                  <span>BPM{REL_LABEL[r.relation] && ` · ${REL_LABEL[r.relation]}`}</span>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      <footer>
        BPM·비트·느낌·키가 잘 맞는 순으로 40곡을 추린 뒤, 인기도를 조금 반영해 정렬합니다.
        {" "}데이터: <a href="https://reccobeats.com">ReccoBeats</a> ·{" "}
        <a href="https://getsongbpm.com">GetSongBPM.com</a>
      </footer>
    </main>
  );
}
