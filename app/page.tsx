"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { camelot, genreFamilies, keyScore } from "@/lib/match";
import type { Recommendation, Song } from "@/lib/types";

const FAMILY_LABEL: Record<string, string> = {
  hiphop: "힙합", rnb: "R&B·소울", dance: "하우스·댄스", pop: "팝", afro: "아프로·라틴", rock: "록·인디", country: "컨트리·포크", asian: "K-POP·아시아",
};
const REL_LABEL = { same: "", double: "×2 템포", half: "½ 템포" } as const;

const HISTORY_KEY = "dj-set-finder:history";
const HISTORY_MAX = 8;

// 추천 진행 단계. 서버가 진행 상황을 알려주지 않아, 실측한 단계별 시간으로 어림해 보여준다.
const STEPS = [
  { at: 0, text: "후보 곡 모으는 중" },
  { at: 7, text: "장르 확인하는 중" },
  { at: 11, text: "점수 계산하고 정렬하는 중" },
];

async function getJson(url: string) {
  const res = await fetch(url);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? "요청에 실패했습니다.");
  return data;
}

type PlayState = "idle" | "loading" | "playing";

// 앨범 커버. 미리듣기가 가능한 곡은 누르면 30초 미리듣기를 재생한다.
function Cover({ song, state, onPlay }: { song: Song; state?: PlayState; onPlay?: () => void }) {
  const img = song.img ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img className="cover" src={song.img} alt="" width={48} height={48} loading="lazy" />
  ) : (
    <div className="cover" aria-hidden="true" />
  );
  if (!onPlay) return img;
  return (
    <button
      type="button"
      className={`cover-btn ${state ?? "idle"}`}
      onClick={onPlay}
      aria-label={state === "playing" ? `${song.title} 미리듣기 멈추기` : `${song.title} 30초 미리듣기`}
    >
      {img}
      <span className="cover-icon" aria-hidden="true">
        {state === "playing" ? "❚❚" : state === "loading" ? "" : "▶"}
      </span>
    </button>
  );
}

// 그루브(댄서빌리티)·에너지 막대. 기준 곡 값이 있으면 같은 막대 위에 세로선으로 표시한다.
function Meter({ label, value, mark }: { label: string; value: number | null | undefined; mark?: number | null }) {
  if (value == null) return null;
  return (
    <span className="meter" title={`${label} ${value}${mark != null ? ` (기준 곡 ${mark})` : ""}`}>
      {label}
      <span className="meter-track">
        <span className="meter-fill" style={{ width: `${value}%` }} />
        {mark != null && <span className="meter-mark" style={{ left: `${mark}%` }} />}
      </span>
    </span>
  );
}

function Skeleton({ rows }: { rows: number }) {
  return (
    <ul aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => (
        <li className="row skeleton" key={i}>
          <div className="cover" />
          <div className="info">
            <div className="bar w60" />
            <div className="bar w35" />
          </div>
          <div className="bar w12" />
        </li>
      ))}
    </ul>
  );
}

function Progress({ elapsed, analyze }: { elapsed: number; analyze: boolean }) {
  // 데이터가 없어 미리듣기를 분석하는 곡은 그 단계가 앞에 붙고 나머지가 몇 초씩 밀린다
  const steps = analyze
    ? [{ at: 0, text: "미리듣기로 BPM 분석하는 중" }, ...STEPS.map((s) => ({ ...s, at: s.at + 4 }))]
    : STEPS;
  const current = steps.reduce((cur, s, i) => (elapsed >= s.at ? i : cur), 0);
  return (
    <div className="progress" role="status" aria-live="polite">
      <ol>
        {steps.map((s, i) => (
          <li key={s.text} className={i < current ? "done" : i === current ? "now" : ""}>
            {s.text}
          </li>
        ))}
      </ol>
      <p>{Math.floor(elapsed)}초 · 처음 조회하는 곡은 15초쯤 걸리고, 한 번 본 곡은 바로 나옵니다.</p>
    </div>
  );
}

/** 기준 곡 템포에 맞췄을 때의 BPM 차이 (두 배·절반 곡은 환산해서 비교) */
function bpmOffset(r: Recommendation, seedBpm: number) {
  const effective = r.relation === "double" ? r.bpm! / 2 : r.relation === "half" ? r.bpm! * 2 : r.bpm!;
  const d = Math.round((effective - seedBpm) * 10) / 10;
  const abs = Math.abs(d);
  return {
    text: d === 0 ? "±0" : `${d > 0 ? "+" : "−"}${abs}`,
    cls: abs <= 1 ? "good" : abs <= 3 ? "ok" : "far",
  };
}

/** 기준 곡과 키가 얼마나 어울리는지 (하모닉 믹싱 기준) */
function keyMatch(seedKey: string | null, key: string | null) {
  if (!seedKey || !key) return null;
  const s = keyScore(seedKey, key);
  if (s === 1) return { text: "같은 키", cls: "ok" };
  if (s >= 0.8) return { text: "어울리는 키", cls: "ok" };
  if (s >= 0.4) return { text: "키 조금 다름", cls: "warn" };
  return { text: "키 안 맞음", cls: "bad" };
}

const listenUrl = (s: Song) =>
  s.url ??
  `https://www.youtube.com/results?search_query=${encodeURIComponent(`${s.artist} ${s.title}`)}`;

export default function Home() {
  const [q, setQ] = useState("");
  const [songs, setSongs] = useState<Song[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [source, setSource] = useState("");
  const [seedId, setSeedId] = useState<string | null>(null);
  const [seed, setSeed] = useState<Song | null>(null);
  const [recs, setRecs] = useState<Recommendation[]>([]);
  const [tol, setTol] = useState(3);
  const [octave, setOctave] = useState(true);
  const [family, setFamily] = useState("");
  const [keyOnly, setKeyOnly] = useState(false);
  const [loading, setLoading] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState("");

  // 검색 기록 (이 브라우저에만 저장)
  const [history, setHistory] = useState<string[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [active, setActive] = useState(-1);

  // 미리듣기: 한 번에 한 곡만 재생한다
  const audio = useRef<HTMLAudioElement | null>(null);
  const request = useRef(0);
  const [playing, setPlaying] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [noPreview, setNoPreview] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    getJson("/api/search").then((d) => setSource(d.source)).catch(() => {});
    try {
      const saved = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? "[]");
      if (Array.isArray(saved)) setHistory(saved.filter((x) => typeof x === "string"));
    } catch {
      // 저장된 기록이 깨졌으면 무시한다
    }
    return () => audio.current?.pause();
  }, []);

  function saveHistory(list: string[]) {
    setHistory(list);
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(list));
    } catch {
      // 저장 공간을 쓸 수 없으면 이번 방문 동안만 기억한다
    }
  }

  const suggestions = useMemo(() => {
    const s = q.trim().toLowerCase();
    return history.filter((h) => h.toLowerCase().includes(s));
  }, [history, q]);
  const showHistory = historyOpen && suggestions.length > 0;

  async function runSearch(query: string) {
    const text = query.trim();
    if (!text) return;
    setQ(text);
    setHistoryOpen(false);
    setActive(-1);
    saveHistory([text, ...history.filter((h) => h.toLowerCase() !== text.toLowerCase())].slice(0, HISTORY_MAX));
    setSearching(true);
    setError("");
    setSeedId(null);
    setSeed(null);
    try {
      const d = await getJson(`/api/search?q=${encodeURIComponent(text)}`);
      setSongs(d.songs);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSearching(false);
    }
  }

  function onSearchKey(e: React.KeyboardEvent<HTMLInputElement>) {
    if (!showHistory) {
      if (e.key === "ArrowDown") setHistoryOpen(true);
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => (i + 1) % suggestions.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
    } else if (e.key === "Enter" && active >= 0) {
      e.preventDefault();
      runSearch(suggestions[active]);
    } else if (e.key === "Escape") {
      setHistoryOpen(false);
      setActive(-1);
    }
  }

  async function togglePlay(s: Song) {
    if (!s.isrc) return;
    const el = audio.current ?? (audio.current = new Audio());
    // 재생 중이거나 불러오는 중인 곡을 다시 누르면 멈춘다
    if (playing === s.id || pending === s.id) {
      request.current++;
      el.pause();
      setPlaying(null);
      setPending(null);
      return;
    }
    // 누를 때마다 번호를 매겨, 기다리는 사이에 다른 곡을 눌렀으면 이전 요청은 결과를 버린다
    const mine = ++request.current;
    const current = () => mine === request.current;
    const markMissing = () => setNoPreview((prev) => new Set(prev).add(s.id));
    el.pause();
    setPlaying(null);
    setPending(s.id);
    try {
      let url: string;
      try {
        ({ url } = await getJson(`/api/preview?isrc=${encodeURIComponent(s.isrc)}`));
      } catch {
        if (current()) markMissing();
        return;
      }
      if (!current()) return;
      el.src = url;
      el.onended = () => setPlaying((cur) => (cur === s.id ? null : cur));
      try {
        await el.play();
        if (current()) setPlaying(s.id);
      } catch (e) {
        // 다른 곡으로 넘어가 중단된 것(AbortError)은 문제가 아니다. 음원을 못 여는 경우만 미리듣기 없음으로 본다
        if (current() && (e as DOMException).name === "NotSupportedError") markMissing();
      }
    } finally {
      if (current()) setPending(null);
    }
  }

  const playProps = (s: Song) =>
    s.isrc && !noPreview.has(s.id)
      ? {
          state: (playing === s.id ? "playing" : pending === s.id ? "loading" : "idle") as PlayState,
          onPlay: () => togglePlay(s),
        }
      : {};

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

  // 기다리는 동안 몇 초가 지났는지 (진행 단계 표시용)
  useEffect(() => {
    if (!loading) return;
    const started = Date.now();
    setElapsed(0);
    const timer = setInterval(() => setElapsed((Date.now() - started) / 1000), 500);
    return () => clearInterval(timer);
  }, [loading]);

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
  const analyzing = !!seedId?.startsWith("isrc:");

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

      <form
        className="search"
        onSubmit={(e) => {
          e.preventDefault();
          runSearch(q);
        }}
      >
        <div className="search-box">
          <input
            type="text"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setHistoryOpen(true);
              setActive(-1);
            }}
            onFocus={() => setHistoryOpen(true)}
            onBlur={() => setHistoryOpen(false)}
            onKeyDown={onSearchKey}
            placeholder="곡 제목 또는 아티스트로 검색"
            aria-label="곡 검색"
            aria-expanded={showHistory}
            aria-controls="search-history"
            autoComplete="off"
          />
          {showHistory && (
            // 항목을 누를 때 입력창이 포커스를 잃어 목록이 먼저 닫히지 않도록 mousedown 기본 동작을 막는다
            <div className="history" id="search-history" onMouseDown={(e) => e.preventDefault()}>
              <div className="history-head">
                최근 검색
                <button type="button" onClick={() => saveHistory([])}>모두 지우기</button>
              </div>
              <ul role="listbox" aria-label="최근 검색">
                {suggestions.map((h, i) => (
                  <li
                    key={h}
                    role="option"
                    aria-selected={i === active}
                    className={`history-item ${i === active ? "active" : ""}`}
                    onClick={() => runSearch(h)}
                  >
                    <span className="history-text">{h}</span>
                    <button
                      type="button"
                      className="history-remove"
                      aria-label={`${h} 기록 지우기`}
                      onClick={(e) => {
                        e.stopPropagation();
                        saveHistory(history.filter((x) => x !== h));
                      }}
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
        <button className="primary" disabled={searching}>검색</button>
      </form>

      {error && <div className="notice error" style={{ marginTop: 16 }}>{error}</div>}

      {!seedId && searching && (
        <>
          <h2>검색 중…</h2>
          <Skeleton rows={4} />
        </>
      )}

      {!seedId && !searching && songs && (
        <>
          <h2>검색 결과 — 기준이 될 곡을 고르세요</h2>
          {songs.length === 0 && <p className="empty">결과가 없습니다.</p>}
          <ul>
            {songs.map((s) => (
              <li key={s.id} className="row pickable">
                <Cover song={s} {...playProps(s)} />
                <button className="pick" onClick={() => setSeedId(s.id)}>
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

      {seedId && !seed && (
        <>
          <h2>기준 곡</h2>
          <Skeleton rows={1} />
          <h2>추천 곡</h2>
          {loading && <Progress elapsed={elapsed} analyze={analyzing} />}
          {loading && <Skeleton rows={6} />}
        </>
      )}

      {seedId && seed && (
        <>
          <h2>기준 곡</h2>
          <div className="row seed">
            <Cover song={seed} {...playProps(seed)} />
            <div className="info">
              <div className="title">{seed.title}</div>
              <div className="artist">{seed.artist}</div>
              <div className="tags">
                <span className="tag bpm">{seed.bpm} BPM</span>
                {seed.analyzed && <span className="tag">미리듣기로 분석 · 키 정보 없음</span>}
                {seed.key && <span className="tag">{seed.key} · {camelot(seed.key)}</span>}
                {seed.timeSig && <span className="tag">{seed.timeSig}</span>}
                {seed.genres.map((g) => <span className="tag" key={g}>{g}</span>)}
              </div>
              <div className="meters">
                <Meter label="그루브" value={seed.danceability} />
                <Meter label="에너지" value={seed.energy} />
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

          <h2>추천 곡 {!loading && `${shown.length}곡`}</h2>
          {loading && <Progress elapsed={elapsed} analyze={false} />}
          {loading && <Skeleton rows={6} />}
          {!loading && shown.length === 0 && (
            <p className="empty">조건에 맞는 곡이 없습니다. BPM 허용 범위를 넓혀 보세요.</p>
          )}
          {!loading && (
            <ul>
              {shown.map((r) => {
                const offset = bpmOffset(r, seed.bpm!);
                const km = keyMatch(seed.key, r.key);
                return (
                  <li className="row" key={r.id}>
                    <Cover song={r} {...playProps(r)} />
                    <div className="info">
                      <div className="title">{r.title}</div>
                      <div className="artist">{r.artist}</div>
                      <div className="tags">
                        {km && (
                          <span className={`tag ${km.cls}`} title={`${r.key} · ${r.camelot}`}>
                            {km.text} · {r.camelot}
                          </span>
                        )}
                        {r.together && <span className="tag ok">함께 듣는 곡</span>}
                        {r.related && <span className="tag ok">비슷한 아티스트</span>}
                        {r.genres.slice(0, 3).map((g) => <span className="tag" key={g}>{g}</span>)}
                        {r.popularity != null && <span className="tag">인기 {r.popularity}</span>}
                      </div>
                      <div className="meters">
                        <Meter label="그루브" value={r.danceability} mark={seed.danceability} />
                        <Meter label="에너지" value={r.energy} mark={seed.energy} />
                      </div>
                    </div>
                    <a className="listen" href={listenUrl(r)} target="_blank" rel="noreferrer">전체 듣기 ↗</a>
                    <div className="score">
                      <b>{r.bpm}</b>
                      <span className={`diff ${offset.cls}`} title="기준 곡과의 BPM 차이">
                        {offset.text} BPM
                        {REL_LABEL[r.relation] && ` · ${REL_LABEL[r.relation]}`}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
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
