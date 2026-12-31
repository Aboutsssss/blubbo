import React, { useEffect, useRef, useState } from "react";
import {
  Brain, ChevronDown, ChevronRight, Copy, FileText, FilePen, Folder, Globe,
  Image as ImageIcon, Search, Terminal, Video, Wrench, BookOpen, Monitor, Presentation, Sheet
} from "lucide-react";
import PetProgressCard from "./PetProgressCard.jsx";

export const emptyActivity = () => ({ steps: [], status: "正在思考" });

export function reduceActivity(prev, data) {
  const state = prev || emptyActivity();
  let steps = state.steps;
  if (data?.step) {
    const incoming = data.step;
    const index = steps.findIndex((s) => s.id === incoming.id);
    if (index < 0) steps = [...steps, incoming];
    else {
      steps = steps.slice();
      const old = steps[index];
      steps[index] = data.append ? { ...old, ...incoming, text: (old.text || "") + (incoming.text || "") } : { ...old, ...incoming };
    }
  }
  return { steps, status: data?.status || state.status };
}

function useUiMode() {
  const read = () => document.documentElement.getAttribute("data-ui-mode") || "advanced";
  const [mode, setMode] = useState(read);
  useEffect(() => {
    const observer = new MutationObserver(() => setMode(read()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-ui-mode"] });
    setMode(read());
    return () => observer.disconnect();
  }, []);
  return mode;
}

export function Shimmer({ children = "正在思考", className = "" }) {
  return <span className={"activity-shimmer " + className}>{children}</span>;
}

const TOOLS = {
  run_command: ["执行命令", Terminal],
  read_file: ["读取文件", FileText],
  write_file: ["写入文件", FilePen],
  list_dir: ["查看目录", Folder],
  web_search: ["搜索", Search],
  web_fetch: ["读取网页", Globe],
  generate_image: ["生成图片", ImageIcon],
  generate_video: ["生成视频", Video],
  load_skill: ["读取技能", BookOpen],
  save_memory: ["保存记忆", Brain],
  browser_open: ["打开网页", Globe],
  browser_get_text: ["读取网页", Globe],
  browser_click: ["点击网页元素", Monitor],
  browser_type: ["输入网页内容", Monitor],
  browser_screenshot: ["网页截图", Monitor],
  browser_close: ["关闭浏览器", Monitor]
};

function toolInfo(step) {
  const full = String(step.fullName || step.name || "");
  const tail = full.split("__").pop();
  const known = TOOLS[full] || TOOLS[tail];
  if (known) return { key: TOOLS[full] ? full : tail, label: known[0], Icon: known[1] };
  if (/search/i.test(full)) return { key: full, label: "搜索", Icon: Search };
  return { key: full, label: step.name || full || "工具", Icon: Wrench };
}

function textOf(value) {
  if (value == null) return "";
  if (typeof value === "string") return value;
  try { return JSON.stringify(value, null, 2); } catch { return String(value); }
}

function summarize(step, key) {
  const args = step.arguments;
  if (!args || typeof args !== "object") return textOf(args);
  const preferred = {
    run_command: ["command", "cmd"],
    read_file: ["path", "file", "filePath"],
    write_file: ["path", "file", "filePath"],
    list_dir: ["path", "dir"],
    generate_image: ["prompt"],
    generate_video: ["prompt"]
  }[key] || [];
  const keys = [...preferred, "query", "command", "cmd", "path", "filePath", "prompt", "url", "name", "content", "text", "selector", "targetText"];
  let used = keys.find((k) => args[k] != null && args[k] !== "");
  if (!used) used = Object.keys(args).find((k) => typeof args[k] === "string" || typeof args[k] === "number");
  if (!used) return "";
  const value = (typeof args[used] === "string" ? args[used] : textOf(args[used])).replace(/\s+/g, " ").trim();
  const quoted = ["query", "prompt"].includes(used);
  const short = value.length > 100 ? value.slice(0, 100) + "…" : value;
  return quoted ? "\"" + short + "\"" : short;
}

async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
  } catch {}
  const area = document.createElement("textarea");
  area.value = text;
  area.style.position = "fixed";
  area.style.opacity = "0";
  (document.activeElement?.closest("[popover]") || document.body).appendChild(area);
  area.select();
  document.execCommand("copy");
  area.remove();
}

function Detail({ title, value }) {
  const [copied, setCopied] = useState(false);
  const text = textOf(value);
  const limit = 4000;
  const truncated = text.length > limit;
  return <div className="activity-detail">
    <div className="activity-detail-head">
      <span>{title}</span>
      <button type="button" className="activity-copy" onClick={async () => {
        await copyText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1200);
      }} aria-label={"复制" + title}><Copy size={12} />{copied ? "已复制" : "复制"}</button>
    </div>
    <pre>{truncated ? text.slice(0, limit) + "\n…" : (text || "（无）")}</pre>
    {truncated && <small>已截断显示，共 {text.length} 个字符；复制可获取全部内容。</small>}
  </div>;
}

function seconds(ms) {
  return Math.max(1, Math.round((Number(ms) || 0) / 1000));
}

function ReasoningStep({ step, live, mode }) {
  const running = live && step.status === "running";
  const [manual, setManual] = useState(null);
  const ref = useRef(null);
  useEffect(() => { setManual(null); }, [running, mode]);
  const open = manual ?? (running && mode !== "simple");
  useEffect(() => {
    if (running && ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [step.text, running, open]);
  return <li className={"activity-step activity-reasoning " + (running ? "is-running" : "is-done")}>
    <button type="button" className="activity-row" aria-expanded={open} onClick={() => setManual(!open)}>
      <Brain size={14} className="activity-icon" />
      {running ? <Shimmer>思考过程</Shimmer> : <span className="activity-name">已思考 {seconds(step.durationMs)} 秒</span>}
      {open ? <ChevronDown size={13} className="activity-chevron" /> : <ChevronRight size={13} className="activity-chevron" />}
    </button>
    {open && <div className="activity-reasoning-text" ref={ref}>{step.text}</div>}
  </li>;
}

export function errorReason(result) {
  if (result == null) return "";
  let value = "";
  if (typeof result === "string") value = result;
  else if (typeof result === "object") {
    const e = result.error || result.stderr || result.message || "";
    value = typeof e === "string" ? e : JSON.stringify(e);
    if (!value && Array.isArray(result.content)) value = result.content.map((c) => c?.text || "").join(" ");
    if (!value) value = result.stdout || "";
    if (typeof value !== "string") value = JSON.stringify(value);
  }
  value = String(value).replace(/\u001b\[[0-9;]*m/g, "").replace(/\s+/g, " ").trim();
  if (!value && typeof result === "object" && typeof result.exitCode === "number") value = "退出码 " + result.exitCode;
  return value;
}

function ToolStep({ step, live }) {
  const [open, setOpen] = useState(false);
  const { key, label, Icon } = toolInfo(step);
  const status = step.status === "running" && !live ? "stopped" : step.status;
  const summary = summarize(step, key);
  const reason = status === "error" ? (errorReason(step.result) || "执行失败") : "";
  return <li className={"activity-step activity-tool is-" + status} data-tool={step.fullName || step.name}>
    <button type="button" className="activity-row" aria-expanded={open} title={reason ? "失败原因：" + reason : undefined} onClick={() => setOpen(!open)}>
      <Icon size={14} className="activity-icon" />
      <span className="activity-name" title={step.fullName || step.name}>{status === "running" ? <Shimmer>{label}</Shimmer> : label}</span>
      {summary && <code className="activity-args" title={summary}>{summary}</code>}
      <span className={"activity-status " + status} aria-label={status === "running" ? "运行中" : status === "error" ? "失败" : status === "stopped" ? "已停止" : "成功"}>
        {status === "running" ? <Shimmer>进行中</Shimmer> : status === "error" ? "✗" : status === "stopped" ? "已停止" : "✓"}
      </span>
      {open ? <ChevronDown size={13} className="activity-chevron" /> : <ChevronRight size={13} className="activity-chevron" />}
    </button>
    {reason && !open && <div className="activity-error-reason" title={reason}>{reason.length > 200 ? reason.slice(0, 200) + "…" : reason}</div>}
    {open && <div className="activity-tool-details">
      {step.modelLabel && <div className="activity-model">使用模型：{step.modelLabel}</div>}
      <Detail title="调用参数" value={step.arguments || {}} />
      {status !== "running" && <Detail title="返回结果" value={step.result} />}
      {step.result && typeof step.result === "object" && step.result.screenshotUrl &&
        <img className="computer-shot" src={step.result.screenshotUrl} alt="屏幕截图" />}
    </div>}
  </li>;
}

export function messageActivity(msg) {
  if (Array.isArray(msg?.activity) && msg.activity.length) return msg.activity;
  const steps = [];
  if (msg?.reasoningContent) steps.push({ id: "legacy-reasoning", type: "reasoning", text: msg.reasoningContent, status: "done", durationMs: 0 });
  (msg?.toolCalls || []).forEach((t, i) => steps.push({
    id: "legacy-" + i, type: "tool", name: t.name, fullName: t.fullName || t.name,
    source: t.source, arguments: t.arguments || {}, result: t.result,
    status: t.status === "running" ? "running" : t.isError ? "error" : "done",
    durationMs: t.durationMs, original: t
  }));
  return steps;
}

export default function ActivityTimeline({ message, live = false, activity, compact = false, hideStatus = false }) {
  const mode = useUiMode();
  const steps = live ? (activity?.steps || []) : messageActivity(message);
  const [manual, setManual] = useState(null);
  useEffect(() => { setManual(null); }, [live, mode]);

  const toolCount = steps.filter((s) => s.type === "tool").length;
  const errors = steps.filter((s) => s.type === "tool" && s.status === "error").length;
  if (!live && !steps.length) return null;

  // Advanced mode expands the live timeline. Completed activity collapses into a summary.
  const open = manual ?? (live && mode !== "simple");

  let summary;
  if (toolCount) summary = (live ? "正在执行，共 " : "已执行 ") + toolCount + " 个操作";
  else summary = "思考过程";

  return <div className={"activity-timeline" + (live ? " live" : "") + (compact ? " compact" : "")} aria-label="执行过程">
    {live && !hideStatus && <div className="activity-live-status" role="status" aria-live="polite"><Shimmer>{activity?.status || "正在思考"}</Shimmer></div>}
    {steps.length > 0 && <>
      {!(toolCount === 0 && mode !== "simple") && <button type="button" className="activity-summary" aria-expanded={open} onClick={() => setManual(!open)}>
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        <span>{summary}</span>
        {!live && errors > 0 && <span className="activity-errors">· {errors} 个失败</span>}
      </button>}
      {!live && !open && toolCount > 0 && errors > 0 && (() => {
        const failed = steps.find((step) => step.type === "tool" && step.status === "error");
        const reason = failed ? errorReason(failed.result) : "";
        return reason ? <div className="activity-error-reason" title={reason}>{reason.length > 200 ? reason.slice(0, 200) + "…" : reason}</div> : null;
      })()}
      {(open || (toolCount === 0 && mode !== "simple")) && <ol className="activity-list">
        {steps.map((s) => s.type === "tool"
          ? <ToolStep key={s.id} step={s} live={live} />
          : <ReasoningStep key={s.id} step={s} live={live} mode={mode} />)}
      </ol>}
      {steps.map((step) => {
        const card = step.petCard || step.original?.result?.petCard || step.result?.petCard;
        return card ? <PetProgressCard key={"pet-" + step.id} card={card} /> : null;
      })}
    </>}
  </div>;
}
