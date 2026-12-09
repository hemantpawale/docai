import * as SecureStore from "expo-secure-store";

const API_BASE = process.env.EXPO_PUBLIC_API_URL || "http://localhost:8000/api/v1";
const ACCESS_KEY = "docseal_access_token";
const REFRESH_KEY = "docseal_refresh_token";

export class MobileApiError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export async function saveTokens(access: string, refresh: string) {
  await SecureStore.setItemAsync(ACCESS_KEY, access);
  await SecureStore.setItemAsync(REFRESH_KEY, refresh);
}

export async function clearTokens() {
  await SecureStore.deleteItemAsync(ACCESS_KEY);
  await SecureStore.deleteItemAsync(REFRESH_KEY);
}

export async function getStoredAccessToken(): Promise<string | null> {
  return await SecureStore.getItemAsync(ACCESS_KEY);
}

async function tryRefresh(): Promise<string | null> {
  const refresh = await SecureStore.getItemAsync(REFRESH_KEY);
  if (!refresh) return null;
  const resp = await fetch(`${API_BASE}/auth/refresh`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refresh_token: refresh }),
  });
  if (!resp.ok) {
    await clearTokens();
    return null;
  }
  const data = await resp.json();
  if (data.access_token && data.refresh_token) {
    await saveTokens(data.access_token, data.refresh_token);
    return data.access_token;
  }
  return null;
}

export async function mobileRequest<T>(
  path: string,
  options: RequestInit & { skipRetry?: boolean } = {}
): Promise<T> {
  const { skipRetry, headers, ...rest } = options;
  const token = await getStoredAccessToken();
  const h: Record<string, string> = {
    ...(headers as Record<string, string>),
  };
  if (token) h["Authorization"] = `Bearer ${token}`;
  if (!(rest.body instanceof FormData) && rest.body && !h["Content-Type"]) {
    h["Content-Type"] = "application/json";
  }

  const resp = await fetch(`${API_BASE}${path}`, { ...rest, headers: h });
  if (resp.status === 401 && !skipRetry && !path.startsWith("/auth/")) {
    const renewed = await tryRefresh();
    if (renewed) {
      return mobileRequest<T>(path, { ...options, skipRetry: true });
    }
  }
  if (!resp.ok) {
    let parsed: { error?: { code?: string; message?: string } } = {};
    try {
      parsed = await resp.json();
    } catch {
      // ignore
    }
    throw new MobileApiError(
      parsed.error?.code || `HTTP_${resp.status}`,
      parsed.error?.message || `Request failed (${resp.status})`,
      resp.status
    );
  }
  if (resp.status === 204) return undefined as T;
  return (await resp.json()) as T;
}

export { API_BASE };
