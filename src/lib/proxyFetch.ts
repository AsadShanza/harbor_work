export interface FetchDiagnosticAttempt {
  endpoint: string;
  status: string;
}

export interface ProxyFetchOptions {
  headers?: Record<string, string>;
  perAttemptTimeoutMs?: number;
  totalBudgetMs?: number;
  onAttempt?: (attempt: FetchDiagnosticAttempt) => void;
}

export class ProxyFetchError extends Error {
  attempts: FetchDiagnosticAttempt[];
  lastStatus: number | null;
  lastResponseData: unknown;

  constructor(
    message: string,
    attempts: FetchDiagnosticAttempt[],
    lastStatus: number | null = null,
    lastResponseData: unknown = null
  ) {
    super(message);
    this.name = 'ProxyFetchError';
    this.attempts = attempts;
    this.lastStatus = lastStatus;
    this.lastResponseData = lastResponseData;
  }
}

export const PROXIES: ReadonlyArray<(u: string) => string> = [
  (u) => `https://api.allorigins.win/raw?url=${encodeURIComponent(u)}`,
  (u) => `https://corsproxy.io/?${encodeURIComponent(u)}`,
  (u) => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(u)}`,
  (u) => u,
];

const DEFAULT_ATTEMPT_TIMEOUT_MS = 12_000;
const DEFAULT_TOTAL_BUDGET_MS = 30_000;

function formatEndpointLabel(targetUrl: string, wrappedUrl: string): string {
  try {
    const target = new URL(targetUrl);
    const shortTarget = `${target.hostname}${target.pathname === '/' ? '' : target.pathname}`;
    if (wrappedUrl === targetUrl) {
      return `${shortTarget} (direct)`;
    }
    const proxy = new URL(wrappedUrl);
    return `${shortTarget} via ${proxy.hostname}`;
  } catch {
    return wrappedUrl === targetUrl ? targetUrl : `proxy -> ${targetUrl}`;
  }
}

function logAttempt(endpoint: string, status: string): void {
  try {
    if (import.meta.env?.DEV) {
      console.log(`[proxyFetch] ${endpoint} — ${status}`);
    }
  } catch {
    // Ignore logging errors in non-Vite environments
  }
}

function recordAttempt(
  attempts: FetchDiagnosticAttempt[],
  endpoint: string,
  status: string,
  onAttempt?: (attempt: FetchDiagnosticAttempt) => void
): void {
  const entry: FetchDiagnosticAttempt = { endpoint, status };
  attempts.push(entry);
  onAttempt?.(entry);
  logAttempt(endpoint, status);
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    window.clearTimeout(timer);
  }
}

function describeFetchError(err: unknown, timeoutMs: number): string {
  if (err instanceof DOMException && err.name === 'AbortError') {
    return `Timeout (${Math.round(timeoutMs / 1000)}s)`;
  }
  if (err instanceof Error) {
    if (err.name === 'AbortError') {
      return `Timeout (${Math.round(timeoutMs / 1000)}s)`;
    }
    if (err.message.toLowerCase().includes('failed to fetch')) {
      return 'CORS / Network error';
    }
    return err.message;
  }
  return 'Network error';
}

function tryParseJsonObject(rawText: string): unknown | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (parsed !== null && typeof parsed === 'object') {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export async function getJson<T = unknown>(
  url: string,
  options?: ProxyFetchOptions
): Promise<T> {
  const perAttemptTimeoutMs =
    options?.perAttemptTimeoutMs ?? DEFAULT_ATTEMPT_TIMEOUT_MS;
  const totalBudgetMs = options?.totalBudgetMs ?? DEFAULT_TOTAL_BUDGET_MS;
  const deadline = Date.now() + totalBudgetMs;
  const attempts: FetchDiagnosticAttempt[] = [];
  let lastStatus: number | null = null;
  let lastResponseData: unknown = null;

  for (const wrap of PROXIES) {
    const remaining = deadline - Date.now();
    if (remaining <= 200) {
      recordAttempt(
        attempts,
        formatEndpointLabel(url, wrap(url)),
        'Budget exceeded (30s)',
        options?.onAttempt
      );
      break;
    }

    const wrappedUrl = wrap(url);
    const endpoint = formatEndpointLabel(url, wrappedUrl);
    const timeoutMs = Math.min(perAttemptTimeoutMs, remaining);

    try {
      const res = await fetchWithTimeout(
        wrappedUrl,
        {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            ...options?.headers,
          },
        },
        timeoutMs
      );

      lastStatus = res.status;
      const text = await res.text();
      const parsed = tryParseJsonObject(text);
      if (parsed !== null) {
        lastResponseData = parsed;
      }

      if (!res.ok) {
        recordAttempt(
          attempts,
          endpoint,
          `HTTP ${res.status}`,
          options?.onAttempt
        );
        continue;
      }

      if (parsed === null) {
        recordAttempt(
          attempts,
          endpoint,
          `HTTP ${res.status} (non-JSON)`,
          options?.onAttempt
        );
        continue;
      }

      recordAttempt(
        attempts,
        endpoint,
        `HTTP ${res.status} OK`,
        options?.onAttempt
      );
      return parsed as T;
    } catch (err) {
      recordAttempt(
        attempts,
        endpoint,
        describeFetchError(err, timeoutMs),
        options?.onAttempt
      );
    }
  }

  throw new ProxyFetchError(
    `All GET proxy attempts failed for ${url}`,
    attempts,
    lastStatus,
    lastResponseData
  );
}

export async function postJson<T = unknown>(
  url: string,
  body: unknown,
  options?: ProxyFetchOptions
): Promise<T> {
  const perAttemptTimeoutMs =
    options?.perAttemptTimeoutMs ?? DEFAULT_ATTEMPT_TIMEOUT_MS;
  const totalBudgetMs = options?.totalBudgetMs ?? DEFAULT_TOTAL_BUDGET_MS;
  const deadline = Date.now() + totalBudgetMs;
  const attempts: FetchDiagnosticAttempt[] = [];
  let lastStatus: number | null = null;
  let lastResponseData: unknown = null;

  // Try direct POST first, then the CORS proxies
  const postChain: ReadonlyArray<(u: string) => string> = [
    (u) => u,
    ...PROXIES.slice(0, 3),
  ];

  const serialized = JSON.stringify(body);

  for (const wrap of postChain) {
    const remaining = deadline - Date.now();
    if (remaining <= 200) {
      recordAttempt(
        attempts,
        formatEndpointLabel(url, wrap(url)),
        'Budget exceeded (30s)',
        options?.onAttempt
      );
      break;
    }

    const wrappedUrl = wrap(url);
    const endpoint = formatEndpointLabel(url, wrappedUrl);
    const timeoutMs = Math.min(perAttemptTimeoutMs, remaining);

    try {
      const res = await fetchWithTimeout(
        wrappedUrl,
        {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            ...options?.headers,
          },
          body: serialized,
        },
        timeoutMs
      );

      lastStatus = res.status;
      const text = await res.text();
      const parsed = tryParseJsonObject(text);
      if (parsed !== null) {
        lastResponseData = parsed;
      }

      if (!res.ok) {
        recordAttempt(
          attempts,
          endpoint,
          `HTTP ${res.status}`,
          options?.onAttempt
        );
        continue;
      }

      if (parsed === null) {
        recordAttempt(
          attempts,
          endpoint,
          `HTTP ${res.status} (non-JSON)`,
          options?.onAttempt
        );
        continue;
      }

      recordAttempt(
        attempts,
        endpoint,
        `HTTP ${res.status} OK`,
        options?.onAttempt
      );
      return parsed as T;
    } catch (err) {
      recordAttempt(
        attempts,
        endpoint,
        describeFetchError(err, timeoutMs),
        options?.onAttempt
      );
    }
  }

  throw new ProxyFetchError(
    `All POST proxy attempts failed for ${url}`,
    attempts,
    lastStatus,
    lastResponseData
  );
}

export async function postFormText(
  url: string,
  formParams: URLSearchParams,
  options?: ProxyFetchOptions
): Promise<string> {
  const perAttemptTimeoutMs =
    options?.perAttemptTimeoutMs ?? DEFAULT_ATTEMPT_TIMEOUT_MS;
  const totalBudgetMs = options?.totalBudgetMs ?? DEFAULT_TOTAL_BUDGET_MS;
  const deadline = Date.now() + totalBudgetMs;
  const attempts: FetchDiagnosticAttempt[] = [];
  let lastStatus: number | null = null;

  const postChain: ReadonlyArray<(u: string) => string> = [
    (u) => u,
    ...PROXIES.slice(0, 3),
  ];

  const serialized = formParams.toString();

  for (const wrap of postChain) {
    const remaining = deadline - Date.now();
    if (remaining <= 200) {
      recordAttempt(
        attempts,
        formatEndpointLabel(url, wrap(url)),
        'Budget exceeded (30s)',
        options?.onAttempt
      );
      break;
    }

    const wrappedUrl = wrap(url);
    const endpoint = formatEndpointLabel(url, wrappedUrl);
    const timeoutMs = Math.min(perAttemptTimeoutMs, remaining);

    try {
      const res = await fetchWithTimeout(
        wrappedUrl,
        {
          method: 'POST',
          headers: {
            Accept: 'application/json, text/html, */*',
            'Content-Type': 'application/x-www-form-urlencoded',
            ...options?.headers,
          },
          body: serialized,
        },
        timeoutMs
      );

      lastStatus = res.status;
      const text = await res.text();

      if (!res.ok) {
        recordAttempt(
          attempts,
          endpoint,
          `HTTP ${res.status}`,
          options?.onAttempt
        );
        continue;
      }

      if (!text.trim()) {
        recordAttempt(
          attempts,
          endpoint,
          `HTTP ${res.status} (empty body)`,
          options?.onAttempt
        );
        continue;
      }

      recordAttempt(
        attempts,
        endpoint,
        `HTTP ${res.status} OK`,
        options?.onAttempt
      );
      return text;
    } catch (err) {
      recordAttempt(
        attempts,
        endpoint,
        describeFetchError(err, timeoutMs),
        options?.onAttempt
      );
    }
  }

  throw new ProxyFetchError(
    `All form POST proxy attempts failed for ${url}`,
    attempts,
    lastStatus
  );
}
