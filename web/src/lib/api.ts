const API_BASE =
  process.env.NEXT_PUBLIC_API_URL || "/api/v1";

export class ApiError extends Error {
  code: string;
  status: number;
  details?: unknown;

  constructor(code: string, message: string, status: number, details?: unknown) {
    super(message);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

let inMemoryAccessToken: string | null = null;

export function setAccessToken(token: string | null) {
  inMemoryAccessToken = token;
}

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

async function tryRefreshSession(): Promise<boolean> {
  try {
    const resp = await fetch(`${API_BASE}/auth/refresh`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    if (!resp.ok) return false;
    const data = await resp.json();
    if (data?.access_token) {
      inMemoryAccessToken = data.access_token;
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit & { skipAuthRetry?: boolean } = {}
): Promise<T> {
  const { skipAuthRetry, headers, ...rest } = options;
  const reqHeaders = new Headers(headers);
  if (inMemoryAccessToken && !reqHeaders.has("Authorization")) {
    reqHeaders.set("Authorization", `Bearer ${inMemoryAccessToken}`);
  }
  if (!(rest.body instanceof FormData) && !reqHeaders.has("Content-Type") && rest.body) {
    reqHeaders.set("Content-Type", "application/json");
  }

  const resp = await fetch(`${API_BASE}${path}`, {
    ...rest,
    headers: reqHeaders,
    credentials: "include",
  });

  if (resp.status === 401 && !skipAuthRetry && !path.startsWith("/auth/login") && !path.startsWith("/auth/refresh")) {
    const refreshed = await tryRefreshSession();
    if (refreshed) {
      return apiRequest<T>(path, { ...options, skipAuthRetry: true });
    }
  }

  if (!resp.ok) {
    let body: { error?: { code?: string; message?: string; details?: unknown } } = {};
    try {
      body = await resp.json();
    } catch {
      // fallback
    }
    const err = body?.error;
    throw new ApiError(
      err?.code || `HTTP_${resp.status}`,
      err?.message || `Request failed with status ${resp.status}`,
      resp.status,
      err?.details
    );
  }

  if (resp.status === 204) {
    return undefined as T;
  }
  const data = await resp.json();
  return rewriteSignedUrls(data) as T;
}

export function uploadWithProgress<T>(
  path: string,
  formData: FormData,
  onProgress: (pct: number) => void,
  signal?: AbortSignal
): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_BASE}${path}`, true);
    xhr.withCredentials = true;
    if (inMemoryAccessToken) {
      xhr.setRequestHeader("Authorization", `Bearer ${inMemoryAccessToken}`);
    }
    if (signal) {
      signal.addEventListener("abort", () => xhr.abort());
    }
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        onProgress(Math.round((ev.loaded / ev.total) * 100));
      }
    };
    xhr.onload = () => {
      try {
        const parsed = JSON.parse(xhr.responseText || "{}");
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(rewriteSignedUrls(parsed) as T);
        } else {
          const e = parsed?.error || {};
          reject(new ApiError(e.code || `HTTP_${xhr.status}`, e.message || "Upload failed", xhr.status, e.details));
        }
      } catch {
        reject(new ApiError("UPLOAD_ERROR", "Failed to parse server response", xhr.status));
      }
    };
    xhr.onerror = () => reject(new ApiError("NETWORK_ERROR", "Network connection failed during upload", 0));
    xhr.onabort = () => reject(new ApiError("ABORTED", "Upload cancelled", 0));
    xhr.send(formData);
  });
}

export function toSameOriginAssetUrl(url: string): string {
  if (!url) return url;
  if (API_BASE.startsWith("/")) {
    const idx = url.indexOf("/api/v1/storage/signed");
    if (idx !== -1) {
      return url.slice(idx);
    }
  }
  return url;
}

function rewriteSignedUrls(val: unknown): unknown {
  if (!API_BASE.startsWith("/")) return val;
  if (typeof val === "string") {
    const idx = val.indexOf("/api/v1/storage/signed");
    return idx !== -1 ? val.slice(idx) : val;
  }
  if (Array.isArray(val)) return val.map(rewriteSignedUrls);
  if (val && typeof val === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      out[k] = rewriteSignedUrls(v);
    }
    return out;
  }
  return val;
}

export { API_BASE };
