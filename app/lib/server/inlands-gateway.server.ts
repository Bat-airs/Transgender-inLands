import { backendApiBase } from "./auth-backend.server";
import { parseApiError } from "~/lib/api-error";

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
    const { message } = await parseApiError(res);
    throw new Response(message, {
      status: res.status,
      headers: { "Cache-Control": "private, no-store" },
    });
  }
  return (await res.json()) as T;
}
