// 외부 서비스에서 가져온 값을 Next.js 내장 캐시에 오래 저장한다.
// 요청·서버 인스턴스·배포가 바뀌어도 남아서, 한 번 본 가수와 곡은 다시 묻지 않는다.
// (Next.js 문서: 배포를 넘어 유지해야 하는 fetch 외 데이터는 unstable_cache를 쓴다)

const DAY = 60 * 60 * 24;
export const WEEK = DAY * 7;
export const MONTH = DAY * 30;

/**
 * key에 저장된 값이 있으면 그것을, 없으면 load()를 실행해 저장하고 돌려준다.
 * load()가 예외를 던지면 저장하지 않으므로, 일시적인 실패는 던져서 알려야 한다.
 * Next.js 밖(테스트, 스크립트)에서는 저장 없이 load()만 실행한다.
 */
export async function persisted<T>(key: string, seconds: number, load: () => Promise<T>): Promise<T> {
  let started = false;
  const run = () => {
    started = true;
    return load();
  };
  try {
    const { unstable_cache } = await import("next/cache");
    return await unstable_cache(run, [key], { revalidate: seconds })();
  } catch (e) {
    // load()가 실패한 것이면 그대로 알리고, 캐시를 쓸 수 없는 환경이면 직접 실행한다
    if (started) throw e;
    return load();
  }
}
