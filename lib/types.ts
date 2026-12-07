export interface Song {
  id: string;
  title: string;
  artist: string;
  bpm: number | null;
  /** 예: "C♯m", "Em", "A" */
  key: string | null;
  /** 예: "4/4" */
  timeSig: string | null;
  /** 0–100 */
  danceability: number | null;
  /** 0–100 */
  energy?: number | null;
  /** 0–100, 밝은 정도 */
  valence?: number | null;
  /** 0–100, 대중적 인기 */
  popularity?: number | null;
  genres: string[];
  isrc?: string | null;
  /** 기준 곡과 비슷한 아티스트의 곡인지 */
  related?: boolean;
  /** ListenBrainz 청취 기록 기준으로 기준 곡과 함께 듣는 곡 */
  together?: boolean;
  /** 보컬이 없는 연주곡일 가능성 (0~100) */
  instrumental?: number | null;
  /** ReccoBeats에 없어서 미리듣기 음원을 직접 분석한 곡 */
  analyzed?: boolean;
  /** 곡을 들을 수 있는 링크 */
  url?: string | null;
  year?: string | null;
  img?: string | null;
}

export type BpmRelation = "same" | "double" | "half";

export interface Recommendation extends Song {
  /** 정렬용 점수: 매칭 점수에 인기도를 섞은 값, 0–100 */
  score: number;
  /** 인기도를 뺀 매칭 점수 (곡을 추리는 기준), 0–100 */
  match: number;
  bpmDiff: number; // 시드 템포 기준으로 환산한 차이
  relation: BpmRelation;
  camelot: string | null;
  keyCompatible: boolean;
  parts: { bpm: number; beat: number; genre: number; key: number; popularity: number | null };
}
