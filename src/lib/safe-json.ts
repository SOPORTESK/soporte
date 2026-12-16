/**
 * Parsea respuestas HTTP evitando el clásico "Unexpected token '<', <!DOCTYPE..."
 * cuando Cloudflare Tunnel, Next.js o un reinicio momentáneo devuelven HTML.
 */
export async function safeReadJson<T = any>(
  res: Response,
  fallbackError = "Error de comunicación con el servidor"
): Promise<T> {
  const contentType = (res.headers.get("content-type") || "").toLowerCase();
  const text = await res.text().catch(() => "");
  const trimmed = text.trim();

  if (!trimmed) {
    if (res.ok) return {} as T;
    throw new Error(`${fallbackError} (HTTP ${res.status})`);
  }

  const looksLikeHtml = contentType.includes("text/html") || trimmed.startsWith("<");
  if (looksLikeHtml) {
    if (res.redirected && res.url.includes("/login")) {
      throw new Error("Tu sesión expiró. Recarga la página o vuelve a iniciar sesión.");
    }
    if (res.status === 502 || res.status === 503 || res.status === 504 || (res.status >= 520 && res.status <= 530)) {
      throw new Error(`El servidor se está reconectando (HTTP ${res.status}). Intenta de nuevo en unos segundos.`);
    }
    throw new Error(`${fallbackError} (respuesta HTML inesperada, HTTP ${res.status}).`);
  }

  try {
    return JSON.parse(trimmed) as T;
  } catch {
    throw new Error(`${fallbackError} (respuesta inválida, HTTP ${res.status}).`);
  }
}

export async function tryReadJson<T = any>(res: Response): Promise<T | null> {
  try {
    return await safeReadJson<T>(res);
  } catch {
    return null;
  }
}
