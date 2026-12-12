import { backendApiBase } from "./auth-backend.server";

export async function backendServerGet<T>(
  path: string,
  accessToken?: string | null,
): Promise<T> {
  const clean = path.replace(/^\/+/, "");
  const url = new URL(clean, backendApiBase());
  const headers: Record<string, string> = { Accept: "application/json" };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;

  const res = await fetch(url, {
    method: "GET",
    headers,
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    throw new Error(`backend GET /backend-api/${clean} failed (${res.status})`);
  }
  return (await res.json()) as T;
}
