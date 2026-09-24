/**
 * Клиент OpenDota API с очередью запросов.
 * Бесплатный лимит — 60 запросов в минуту, поэтому без ключа запросы идут не чаще раза в секунду.
 */
const BASE = 'https://api.opendota.com/api';

let apiKey = '';
export function setApiKey(key: string) {
  apiKey = key.trim();
}

let lastRequest = 0;
let chain: Promise<unknown> = Promise.resolve();

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function throttledFetch(url: string, signal?: AbortSignal): Promise<Response> {
  const gap = apiKey ? 120 : 1050;
  const wait = lastRequest + gap - Date.now();
  if (wait > 0) await sleep(wait);
  lastRequest = Date.now();
  return fetch(url, { signal });
}

export class ApiError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
  }
}

export async function od<T>(path: string, params: Record<string, string | number> = {}, signal?: AbortSignal): Promise<T> {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) q.set(k, String(v));
  if (apiKey) q.set('api_key', apiKey);
  const qs = q.toString();
  const url = `${BASE}${path}${qs ? (path.includes('?') ? '&' : '?') + qs : ''}`;

  const run = async (): Promise<T> => {
    for (let attempt = 0; ; attempt++) {
      if (signal?.aborted) throw new ApiError('Отменено');
      let res: Response;
      try {
        res = await throttledFetch(url, signal);
      } catch (e) {
        if (signal?.aborted) throw new ApiError('Отменено');
        if (attempt < 2) {
          await sleep(1500 * (attempt + 1));
          continue;
        }
        throw new ApiError('Нет соединения с OpenDota: ' + (e as Error).message);
      }
      if (res.status === 429 && attempt < 4) {
        await sleep(5000 * (attempt + 1));
        continue;
      }
      if (res.status >= 500 && attempt < 2) {
        await sleep(2000 * (attempt + 1));
        continue;
      }
      if (!res.ok) {
        let msg = `OpenDota ответил ${res.status}`;
        try {
          const body = await res.json();
          if (body?.error) msg += `: ${body.error}`;
        } catch {
          /* тело не JSON */
        }
        throw new ApiError(msg, res.status);
      }
      return (await res.json()) as T;
    }
  };

  // Последовательная очередь: несколько параллельных загрузок не превышают лимит
  const p = chain.then(run, run);
  chain = p.catch(() => undefined);
  return p;
}

export interface ExplorerResult<R> {
  rows: R[];
  err?: string | null;
}

export async function explorer<R>(sql: string, signal?: AbortSignal): Promise<R[]> {
  const res = await od<ExplorerResult<R>>('/explorer', { sql }, signal);
  if (res.err) throw new ApiError('Explorer: ' + res.err);
  return res.rows ?? [];
}
