// POST /api/cases/:id/:step for step in
// trade|propose|dispute|rule|resolve|claim — mirrors app/server.cjs:
// unknown case 404s first, then the body is read, then the step runs
// under the per-case lock; an unknown step 404s with "unknown action".
const svc = require("../../_lib/service.cjs");
const { sendJson, fail, readBody, param, httpError } = require("../../_lib/http.cjs");

module.exports = async (req, res) => {
  if (req.method === "OPTIONS") return sendJson(res, 204, {});
  try {
    const id = param(req, "id");
    const step = param(req, "step");
    if (req.method !== "POST") {
      await svc.assertCaseExists(id);
      throw httpError(404, "not found");
    }
    await svc.assertCaseExists(id);
    const body = await readBody(req);
    return sendJson(res, 200, await svc.runStep(id, step, body));
  } catch (e) {
    return fail(res, e);
  }
};
