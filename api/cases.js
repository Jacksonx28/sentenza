// GET /api/cases (list) and POST /api/cases (create, body {durationSecs}).
// Mirrors app/server.cjs: list 200, create 201, anything else 404.
const svc = require("./_lib/service.cjs");
const { sendJson, fail, readBody, httpError } = require("./_lib/http.cjs");

module.exports = async (req, res) => {
  if (req.method === "OPTIONS") return sendJson(res, 204, {});
  try {
    if (req.method === "GET") {
      return sendJson(res, 200, await svc.listCases());
    }
    if (req.method === "POST") {
      const body = await readBody(req);
      return sendJson(res, 201, await svc.createCase(body));
    }
    throw httpError(404, "not found");
  } catch (e) {
    return fail(res, e);
  }
};
