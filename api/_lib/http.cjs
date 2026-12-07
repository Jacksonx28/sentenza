// Small HTTP helpers shared by the Vercel handlers. sendJson mirrors
// app/server.cjs exactly (same headers, same pretty-printed body, same
// {error} shape on failures).
function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj, null, 2);
  const headers = {
    "content-type": "application/json",
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type",
  };
  if (typeof res.writeHead === "function") {
    res.writeHead(status, headers);
  } else {
    res.statusCode = status;
    if (typeof res.setHeader === "function") {
      for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
    }
  }
  res.end(body);
}

function fail(res, e) {
  const status = (e && e.status) || 500;
  if (status >= 500) console.error(e);
  return sendJson(res, status, { error: String((e && e.message) || e) });
}

// Body reader. Vercel pre-parses JSON bodies into req.body; a local
// harness or raw stream falls back to reading the request stream.
// Mirrors server.cjs: empty body -> {}, invalid JSON -> 400.
async function readBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (Buffer.isBuffer(req.body)) {
      const s = req.body.toString("utf8");
      if (!s) return {};
      try { return JSON.parse(s); } catch { throw httpError(400, "request body is not valid JSON"); }
    }
    if (typeof req.body === "string") {
      if (!req.body) return {};
      try { return JSON.parse(req.body); } catch { throw httpError(400, "request body is not valid JSON"); }
    }
    return req.body;
  }
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (ch) => { data += ch; if (data.length > 1e6 && typeof req.destroy === "function") req.destroy(); });
    req.on("end", () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch { reject(httpError(400, "request body is not valid JSON")); }
    });
    req.on("error", reject);
  });
}

// Route parameter: Vercel fills req.query for [id]/[step] segments; a
// local harness may only provide the URL, so parse that as a fallback.
function param(req, name) {
  if (req.query && req.query[name] != null) return req.query[name];
  try {
    const u = new URL(req.url, "http://localhost");
    const q = u.searchParams.get(name);
    if (q) return q;
    const parts = u.pathname.split("/").filter(Boolean); // ["api", "cases", id, step]
    if (name === "id") return parts[2];
    if (name === "step") return parts[3];
  } catch { /* no url to parse */ }
  return undefined;
}

module.exports = { httpError, sendJson, fail, readBody, param };
