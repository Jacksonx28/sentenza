// GET /api/cases/:id — mirrors app/server.cjs (unknown id 404s with
// "case <id> not found" before any method routing; non-GET 404s).
const svc = require("../_lib/service.cjs");
const { sendJson, fail, param, httpError } = require("../_lib/http.cjs");

module.exports = async (req, res) => {
  if (req.method === "OPTIONS") return sendJson(res, 204, {});
  try {
    const id = param(req, "id");
    if (req.method === "GET") {
      return sendJson(res, 200, await svc.getCase(id));
    }
    await svc.assertCaseExists(id);
    throw httpError(404, "not found");
  } catch (e) {
    return fail(res, e);
  }
};
