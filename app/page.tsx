"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { camelot, genreFamilies } from "@/lib/match";
import type { Recommendation, Song } from "@/lib/types";

const FAMILY_LABEL: Record<string, string> = {
  hiphop: "힙합", rnb: "R&B·소울", dance: "하우스·댄스", pop: "팝", afro: "아프로·라틴", rock: "록·인디", country: "컨트리·포크", asian: "K-POP·아시아",
};
const REL_LABEL = { same: "", double: "×2 템포", half: "½ 템포" } as const;

const HISTORY_KEY = "dj-set-finder:history";
const HISTORY_MAX = 8;
const SET_KEY = "dj-set-finder:set";

/** 세트 리스트의 한 곡. id는 추천 API에 그대로 넘길 수 있는 곡 번호다. */
type SetItem = { id: string; title: string; artist: string; bpm: number | null; camelot: string | null; img?: string | null };

const toSetItem = (id: string, s: Song): SetItem => ({
  id,
  title: s.title,
  artist: s.artist,
  bpm: s.bpm,
  camelot: s.key ? camelot(s.key) : null,
  img: s.img,
});

/** 복사용 텍스트: "1. SZA - Kill Bill (89 BPM, 8A)" */
const setText = (list: SetItem[]) =>
  list
    .map((s, i) => {
      const meta = [s.bpm && `${Math.round(s.bpm)} BPM`, s.camelot].filter(Boolean).join(", ");
      return `${i + 1}. ${s.artist} - ${s.title}${meta ? ` (${meta})` : ""}`;
    })
    .join("\n");

// 추천 진행 단계. 서버가 진행 상황을 알려주지 않아, 실측한 단계별 시간으로 어림해 보여준다.
const STEPS = [
  { at: 0, text: "후보 곡 모으는 중" },
  { at: 7, text: "장르 확인하는 중" },
  { at: 11, text: "점수 계산하고 정렬하는 중" },
];

/** 누적 사용 기록(/stats)에 한 건을 남긴다. 실패해도 무시한다. */
function track(kind: "visit" | "recommend" | "set_add") {
  fetch("/api/stats", { method: "POST", body: JSON.stringify({ kind }), keepalive: true }).catch(() => {});
}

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
  // 기준 곡을 고를 때 화면에 이미 보이던 곡 정보(커버를 그대로 쓰기 위함)
  const [seedHint, setSeedHint] = useState<{ id: string; img?: string | null } | null>(null);

  // 세트 리스트 (이 브라우저에만 저장)
  const [setList, setSetList] = useState<SetItem[]>([]);
  const [copied, setCopied] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [toastOn, setToastOn] = useState(false);
  const [copyText, setCopyText] = useState<string | null>(null);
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
    // 방문은 탭(세션)마다 한 번만 센다
    try {
      if (!sessionStorage.getItem("dj-set-finder:visited")) {
        sessionStorage.setItem("dj-set-finder:visited", "1");
        track("visit");
      }
    } catch {
      track("visit");
    }
    try {
      const saved = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? "[]");
      if (Array.isArray(saved)) setHistory(saved.filter((x) => typeof x === "string"));
    } catch {
      // 저장된 기록이 깨졌으면 무시한다
    }
    try {
      const saved = JSON.parse(localStorage.getItem(SET_KEY) ?? "[]");
      if (Array.isArray(saved)) setSetList(saved.filter((x) => x && typeof x.id === "string" && typeof x.title === "string"));
    } catch {
      // 저장된 세트가 깨졌으면 무시한다
    }
    return () => audio.current?.pause();
  }, []);

  function store(key: string, value: unknown) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // 저장 공간을 쓸 수 없으면 이번 방문 동안만 기억한다
    }
  }

  function saveHistory(list: string[]) {
    setHistory(list);
    store(HISTORY_KEY, list);
  }

  function saveSet(list: SetItem[]) {
    setSetList(list);
    store(SET_KEY, list);
  }

  function pickSeed(id: string, hint?: { img?: string | null }) {
    track("recommend");
    setSeedHint({ id, img: hint?.img });
    setSeedId(id);
    setSeed(null);
  }

  /**
   * 추천 곡을 세트에 추가하고, 그 곡을 기준으로 다음 곡을 찾는다.
   * 지금 기준 곡이 세트 중간의 곡이면 그 뒤는 새 곡으로 바뀌고,
   * 세트에 없는 곡이면(새로 검색해 고른 곡) 세트 끝에 붙인 뒤 추가한다.
   */
  function continueWith(r: Recommendation) {
    if (!seed || !seedId) return;
    track("set_add");
    const at = setList.findIndex((s) => s.id === seedId);
    const head = at >= 0 ? setList.slice(0, at + 1) : [...setList, toSetItem(seedId, seed)];
    saveSet([...head, toSetItem(r.id, r)]);
    pickSeed(r.id, r);
    showToast(r.title);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // Set에 추가한 곡을 잠깐 알려주는 알림 (toast에는 곡 제목만 둔다)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  function showToast(title: string) {
    // 사라지는 동안에도 글자가 남아 있도록 글자와 보이기를 따로 둔다
    setToast(title);
    setToastOn(true);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastOn(false), 3000);
  }

  async function copySet() {
    const text = setText(setList);
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      // 클립보드 API가 막힌 환경(앱 내 브라우저, http 등)에서는 예전 방식으로 복사해 본다
      const area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      ok = document.execCommand("copy");
      area.remove();
    }
    if (ok) {
      setCopyText(null);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } else {
      // 그래도 안 되면 직접 선택해서 복사할 수 있게 보여준다
      setCopyText(text);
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
        ({ url } = await getJson(
          `/api/preview?isrc=${encodeURIComponent(s.isrc)}&title=${encodeURIComponent(s.title)}&artist=${encodeURIComponent(s.artist)}`,
        ));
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
        // 고를 때 보이던 커버(검색 결과의 Spotify 커버 등)를 그대로 쓴다
        const img = seedHint?.id === seedId ? seedHint.img : undefined;
        setSeed(img ? { ...d.seed, img } : d.seed);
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
  const inSet = new Set(setList.map((s) => s.id));

  return (
    <main>
      <header className="brand">
        <h1>
          {/* 기준 곡의 BPM에 맞춰 뛰는 점. 기준 곡이 없으면 천천히 깜빡인다 */}
          <span
            className={`pulse ${seed?.bpm ? "beat" : ""}`}
            // 매 박자는 너무 잦아서 두 박자에 한 번 뛴다
            style={seed?.bpm ? ({ "--beat": `${120 / seed.bpm}s` } as React.CSSProperties) : undefined}
            title={seed?.bpm ? `${Math.round(seed.bpm)} BPM` : undefined}
            aria-hidden="true"
          />
          <span>DJ <em>Set</em> Finder</span>
        </h1>
        <p className="sub">BPM·키·느낌이 맞는 다음 곡 찾기</p>
      </header>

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

      {setList.length > 0 && (
        <section className="setlist" aria-label="Set list">
          <div className="setlist-head">
            <h2>Set list {setList.length}곡</h2>
            <div className="setlist-tools">
              <button type="button" onClick={copySet}>{copied ? "복사됨 ✓" : "텍스트로 복사"}</button>
              <button
                type="button"
                className="trash"
                aria-label="Set list 모두 지우기"
                title="모두 지우기"
                onClick={() => {
                  if (confirm("Set list를 모두 지울까요?")) saveSet([]);
                }}
              >
                <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6" />
                </svg>
              </button>
            </div>
          </div>
          <ol className="setlist-items">
            {setList.map((s, i) => (
              <li key={`${s.id}-${i}`}>
                <button
                  type="button"
                  className={`set-item ${s.id === seedId ? "current" : ""}`}
                  onClick={() => pickSeed(s.id, s)}
                  title="이 곡을 기준 곡으로 보기"
                >
                  <span className="set-no">{i + 1}</span>
                  <span className="set-text">
                    <span className="set-title">{s.title}</span>
                    <span className="set-meta">
                      {s.artist}
                      {s.bpm ? ` · ${Math.round(s.bpm)}` : ""}
                      {s.camelot ? ` · ${s.camelot}` : ""}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  className="set-remove"
                  aria-label={`${s.title} Set list에서 빼기`}
                  title="빼기"
                  onClick={() => saveSet(setList.filter((_, j) => j !== i))}
                >
                  ×
                </button>
              </li>
            ))}
          </ol>
          {copyText && (
            <div className="copy-fallback">
              <p>자동 복사가 안 되는 환경이에요. 아래 텍스트를 선택해서 복사하세요.</p>
              <textarea
                readOnly
                value={copyText}
                rows={Math.min(copyText.split("\n").length, 10)}
                onFocus={(e) => e.currentTarget.select()}
                autoFocus
              />
              <button type="button" onClick={() => setCopyText(null)}>닫기</button>
            </div>
          )}
        </section>
      )}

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
                <button className="pick" onClick={() => pickSeed(s.id, s)}>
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
                return (
                  <li className="row" key={r.id}>
                    <Cover song={r} {...playProps(r)} />
                    <div className="info">
                      <div className="title">{r.title}</div>
                      <div className="artist">{r.artist}</div>
                      <div className="tags">
                        {r.key && (
                          // 기준 곡과 잘 어울리는 키(하모닉 믹싱 기준)면 초록, 아니면 회색
                          <span
                            className={`tag ${r.keyCompatible ? "ok" : ""}`}
                            title={r.keyCompatible ? "기준 곡과 잘 어울리는 키" : undefined}
                          >
                            {r.key} · {r.camelot}
                          </span>
                        )}
                        {r.together && <span className="tag ok">함께 듣는 곡</span>}
                        {r.related && <span className="tag ok">비슷한 아티스트</span>}
                        {r.genres.slice(0, 3).map((g) => <span className="tag" key={g}>{g}</span>)}
                        {r.popularity != null && <span className="tag">인기 {r.popularity}</span>}
                      </div>
                    </div>
                    <div className="actions">
                      {inSet.has(r.id) ? (
                        <span className="in-set">✓ Set에 있음</span>
                      ) : (
                        <button type="button" className="next" onClick={() => continueWith(r)}>
                          + Set에 추가
                        </button>
                      )}
                      <a className="listen" href={listenUrl(r)} target="_blank" rel="noreferrer">전체 듣기 ↗</a>
                    </div>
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

      <div className={`toast ${toastOn ? "show" : ""}`} role="status" aria-live="polite">
        {toast && (
          <>
            <span className="toast-head">✓ Set에 추가했어요 · 다음 곡 찾는 중</span>
            <span className="toast-title">{toast}</span>
          </>
        )}
      </div>
    </main>
  );
}
