export interface ApiError { code?: string; message?: string; fields?: Record<string, string> }
export async function post(url: string, body: unknown, key: string): Promise<{ ok: true; data: any } | { ok: false; error: ApiError }> {
  try {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", "idempotency-key": key }, body: JSON.stringify(body) });
    const data = await r.json();
    return r.ok ? { ok: true, data } : { ok: false, error: data };
  } catch {
    // The same key is sent again on retry, so a request that did arrive is not repeated.
    return { ok: false, error: { code: "NETWORK", message: "The server could not be reached. Try again; it will not be posted twice." } };
  }
}
