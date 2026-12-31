const LIMIT = 30000;

function serialize(value) {
  if (value == null) return value;
  const seen = new WeakSet();
  try {
    const text = JSON.stringify(value, function (key, val) {
      if (key === "__computerImage") return undefined;
      if (typeof val === "string" && /^data:[^;]+;base64,/i.test(val) && val.length > 300) return "[二进制数据已省略]";
      if (val && typeof val === "object") {
        if (seen.has(val)) return "[重复引用]";
        seen.add(val);
      }
      return val;
    });
    if (text == null) return String(value);
    if (text.length <= LIMIT) return JSON.parse(text);
    return text.slice(0, LIMIT) + "\n…（内容过长，已截断）";
  } catch {
    return String(value).slice(0, LIMIT);
  }
}

export function createActivity(sendEvent) {
  const steps = [];
  let counter = 0;
  let reasoning = null;
  let currentTool = null;
  let lastStatus = "";

  const emit = (step) => sendEvent("activity", { step: { ...step } });
  function status(label) {
    if (label === lastStatus) return;
    lastStatus = label;
    sendEvent("activity", { status: label });
  }
  function endReasoning() {
    if (!reasoning) return;
    reasoning.status = "done";
    reasoning.durationMs = Math.max(0, Date.now() - reasoning.startedAt);
    emit(reasoning);
    reasoning = null;
  }
  return {
    steps,
    status,
    endReasoning,
    reasoning(text, startedAt = Date.now()) {
      if (!text) return;
      if (!reasoning) {
        reasoning = { id: "activity-" + (++counter), type: "reasoning", text: "", status: "running", startedAt, durationMs: 0 };
        steps.push(reasoning);
        sendEvent("activity", { step: { ...reasoning } });
      }
      const remaining = 100000 - reasoning.text.length;
      const chunk = remaining > 0 ? String(text).slice(0, remaining) : "";
      if (chunk) {
        reasoning.text += chunk;
        sendEvent("activity", { step: { id: reasoning.id, type: "reasoning", text: chunk, status: "running" }, append: true });
      }
      status("正在思考");
    },
    startTool(record, label) {
      endReasoning();
      currentTool = {
        id: "activity-" + (++counter), type: "tool", callId: record.id,
        name: record.name, fullName: record.fullName || record.name,
        source: record.source, sourceName: record.sourceName,
        arguments: serialize(record.arguments || {}), result: null,
        status: "running", startedAt: Date.now(), durationMs: 0
      };
      steps.push(currentTool);
      emit(currentTool);
      status(label);
      return currentTool;
    },
    setToolModel(label) {
      if (!currentTool) return;
      currentTool.modelLabel = label;
      emit(currentTool);
    },
    endTool(record) {
      if (!currentTool) return;
      const result = record.result;
      const failed = Boolean(record.isError || (result && typeof result === "object" && (
        result.error || result.ok === false || result.isError ||
        (currentTool.fullName === "run_command" && typeof result.exitCode === "number" && result.exitCode !== 0)
      )));
      currentTool.status = failed ? "error" : "done";
      currentTool.result = serialize(result);
      if (result && typeof result === "object" && result.petCard) currentTool.petCard = result.petCard;
      currentTool.durationMs = Math.max(0, Date.now() - currentTool.startedAt);
      emit(currentTool);
      currentTool = null;
    },
    finish() {
      endReasoning();
      for (const s of steps) {
        if (s.status === "running") {
          s.status = "error";
          s.durationMs = Math.max(0, Date.now() - s.startedAt);
          emit(s);
        }
      }
      return steps;
    }
  };
}
