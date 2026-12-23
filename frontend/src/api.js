const API_BASE = (import.meta.env.VITE_API_URL || "http://127.0.0.1:8001").replace(/\/+$/, "");

async function request(path, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const response = await fetch(`${API_BASE}${path}`, {
      headers: {
        "Content-Type": "application/json",
        ...(options.headers || {}),
      },
      signal: controller.signal,
      ...options,
    });

    if (!response.ok) {
      let detail = `Request failed (${response.status})`;
      try {
        const data = await response.json();
        if (data?.detail) detail = typeof data.detail === "string" ? data.detail : JSON.stringify(data.detail);
      } catch {
        // ignore non-JSON errors
      }
      throw new Error(detail);
    }

    return response.json();
  } catch (err) {
    if (err?.name === "AbortError") {
      throw new Error("Request timed out — check the uvicorn terminal and click Refresh.");
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export const api = {
  baseUrl: API_BASE,
  health: () => request("/health", {}, 45000),
  connect: () => request("/auth/connect", { method: "POST" }, 120000),
  logout: () => request("/auth/logout", { method: "POST" }, 15000),
  runTriage: (maxResults = 10) =>
    request(`/triage/run?max_results=${encodeURIComponent(maxResults)}`, { method: "POST" }, 90000),
  getPending: () => request("/triage/pending", {}, 30000),
  decide: (threadId, payload) =>
    request(
      `/triage/${encodeURIComponent(threadId)}/decide`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
      30000
    ),
};
