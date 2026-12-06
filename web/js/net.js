(function (root) {
  "use strict";

  function isAbortError(err, signal) {
    if (signal && signal.aborted) return true;
    return !!(err && err.name === "AbortError");
  }

  function isNetworkError(err, signal) {
    if (!err || isAbortError(err, signal)) return false;
    if (err.network === true) return true;
    if (err.name === "TypeError") return true;
    const msg = String(err.message || "");
    return /failed to fetch|networkerror|load failed|econnreset|connection reset|network request failed/i.test(msg);
  }

  function delay(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal && signal.aborted) {
        const err = new Error("Aborted");
        err.name = "AbortError";
        reject(err);
        return;
      }
      let onAbort = null;
      const timer = setTimeout(() => {
        if (signal && onAbort) signal.removeEventListener("abort", onAbort);
        resolve();
      }, ms);
      if (signal) {
        onAbort = () => {
          clearTimeout(timer);
          const err = new Error("Aborted");
          err.name = "AbortError";
          reject(err);
        };
        signal.addEventListener("abort", onAbort, { once: true });
      }
    });
  }

  function normalizeHeaders(url, method, headersIn) {
    const headers = Object.assign({}, headersIn || {});
    const upper = String(method || "GET").toUpperCase();
    if (String(url || "").startsWith("/api/") && upper !== "GET" && upper !== "HEAD") {
      if (!("X-Lark" in headers) && !("x-lark" in headers)) {
        headers["X-Lark"] = "1";
      }
    }
    return headers;
  }

  async function probeHealth(fetchFn) {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch (_) {} }, 1200) : null;
    try {
      const res = await fetchFn("/api/health", {
        method: "GET",
        cache: "no-store",
        credentials: "same-origin",
        signal: ctrl ? ctrl.signal : undefined
      });
      return !!res && res.ok;
    } catch (_) {
      return false;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function resilientFetch(url, options) {
    const opts = Object.assign({}, options || {});
    const fetchFn = opts.fetchImpl || root.fetch.bind(root);
    const maxRetries = typeof opts.retries === "number" ? Math.max(0, opts.retries) : 2;
    const baseDelayMs = typeof opts.retryDelayMs === "number" ? Math.max(10, opts.retryDelayMs) : 70;
    const healthCheck = opts.healthCheck !== false && !String(url || "").includes("/api/health");
    const signal = opts.signal;

    const fetchOpts = Object.assign({}, opts);
    delete fetchOpts.retries;
    delete fetchOpts.retryDelayMs;
    delete fetchOpts.healthCheck;
    delete fetchOpts.fetchImpl;
    if (!("credentials" in fetchOpts)) fetchOpts.credentials = "same-origin";
    fetchOpts.headers = normalizeHeaders(url, fetchOpts.method, fetchOpts.headers);

    let lastErr = null;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (signal && signal.aborted) {
        const abortErr = new Error("Aborted");
        abortErr.name = "AbortError";
        throw abortErr;
      }
      try {
        return await fetchFn(url, fetchOpts);
      } catch (err) {
        if (isAbortError(err, signal)) throw err;
        if (!isNetworkError(err, signal)) throw err;
        lastErr = err;
        if (attempt < maxRetries) {
          await delay(baseDelayMs * (attempt + 1), signal);
        }
      }
    }

    if (healthCheck && await probeHealth(fetchFn)) {
      if (signal && signal.aborted) {
        const abortErr = new Error("Aborted");
        abortErr.name = "AbortError";
        throw abortErr;
      }
      try {
        return await fetchFn(url, fetchOpts);
      } catch (err) {
        if (isAbortError(err, signal)) throw err;
        lastErr = err;
      }
    }

    const wrapped = new Error("Couldn't reach the Lark server (connection reset or server stopped). Please try again.");
    wrapped.code = "LARK_UNREACHABLE";
    wrapped.network = true;
    wrapped.cause = lastErr;
    throw wrapped;
  }

  async function fetchJson(url, options) {
    const res = await resilientFetch(url, options);
    const data = await res.json().catch(() => ({
      ok: false,
      error: "Lark sent a response that wasn't valid JSON."
    }));
    if (!res.ok || (data && data.ok === false)) {
      const err = new Error((data && data.error) || ("Request failed (" + res.status + ")"));
      err.status = res.status;
      throw err;
    }
    return data;
  }

  const exported = {
    fetch: resilientFetch,
    fetchJson,
    isNetworkError,
    probeHealth
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = exported;
  } else {
    root.LarkNet = exported;
  }
})(typeof window !== "undefined" ? window : globalThis);
