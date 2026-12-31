import { browseDirectories, checkDirectory, getProjects } from "./projects.js";
import { resolveApproval } from "./agent-tools.js";
import { TOOL_CATEGORIES, getToolPolicies } from "./approvals.js";
import { resolveComputerApproval, emergencyStopComputer, computerCapabilities } from "./computer-use.js";
import { getConversations, saveConversations } from "./store.js";

export function registerAgentRoutes(app) {
  app.get("/api/approvals/policies", (_req, res) => res.json({ categories: TOOL_CATEGORIES, policies: getToolPolicies() }));
  app.get("/api/computer/status", (_req, res) => res.json(computerCapabilities()));
  app.post("/api/computer/stop", (_req, res) => {
    emergencyStopComputer();
    res.json({ ok: true });
  });

  app.post("/api/approvals/:id", (req, res) => {
    const decision = req.body?.decision;
    if (!["allow", "deny", "always", "allow_tool"].includes(decision)) return res.status(400).json({ error: "无效的审批决定" });
    if (!resolveApproval(req.params.id, decision) && !resolveComputerApproval(req.params.id, decision)) return res.status(404).json({ error: "审批请求不存在或已结束" });
    res.json({ ok: true });
  });

  app.get("/api/fs/dirs", (req, res) => {
    try { res.json(browseDirectories(req.query.path ? String(req.query.path) : "")); }
    catch (err) { res.status(err.status || 500).json({ error: err.message }); }
  });

  app.put("/api/conversations/:id/workspace", (req, res) => {
    const convs = getConversations();
    const conv = convs.find((c) => c.id === req.params.id);
    if (!conv) return res.status(404).json({ error: "对话不存在" });
    try {
      const body = req.body || {};
      if (body.projectId !== undefined) {
        if (body.projectId) {
          const project = getProjects().find((p) => p.id === body.projectId);
          if (!project) return res.status(404).json({ error: "项目不存在" });
          conv.workspacePath = checkDirectory(project.folderPath);
          conv.projectId = project.id;
        } else {
          conv.workspacePath = "";
          conv.projectId = null;
        }
      } else if (body.workspacePath) {
        conv.workspacePath = checkDirectory(String(body.workspacePath));
        conv.projectId = null;
      } else {
        conv.workspacePath = "";
        conv.projectId = null;
      }
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message, ...(err.extra || {}) });
    }
    conv.updatedAt = new Date().toISOString();
    saveConversations(convs);
    res.json(conv);
  });
}
