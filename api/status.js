// GET /api/status — same payload shape as app/server.cjs.
const svc = require("./_lib/service.cjs");
const { sendJson, fail, httpError } = require("./_lib/http.cjs");

module.exports = async (req, res) => {
  if (req.method === "OPTIONS") return sendJson(res, 204, {});
  try {
    if (req.method !== "GET") throw httpError(404, "not found");
    return sendJson(res, 200, await svc.status());
  } catch (e) {
    return fail(res, e);
  }
};
