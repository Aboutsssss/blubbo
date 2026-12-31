import { providerErrorHint, validateBaseUrl } from "./media.js";
import { trackCompletion } from "./costs.js";
// Unified streaming LLM adapter: OpenAI-compatible, Anthropic, Gemini

function parseDataUrl(dataUrl) {
  const m = String(dataUrl || "").match(/^data:([^;]+);base64,(.+)$/);
  if (!m) return null;
  return { mimeType: m[1], base64: m[2] };
}

async function* parseSseStream(body) {
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, idx).replace(/\r$/, "");
      buffer = buffer.slice(idx + 1);
      if (line.startsWith("data:")) {
        const data = line.slice(5).trim();
        if (data) yield data;
      }
    }
  }
  if (buffer.trim().startsWith("data:")) {
    const data = buffer.trim().slice(5).trim();
    if (data) yield data;
  }
}

// --- OpenAI-compatible ---
function buildOpenAiMessages(systemPrompt, messages, supportsVision, passReasoning = false) {
  const out = [];
  if (systemPrompt) {
    out.push({ role: "system", content: systemPrompt });
  }
  for (const m of messages) {
    if (m.role === "user") {
      if (supportsVision && Array.isArray(m.images) && m.images.length > 0) {
        const parts = [];
        if (m.content) parts.push({ type: "text", text: m.content });
        for (const img of m.images) {
          parts.push({
            type: "image_url",
            image_url: { url: img.dataUrl }
          });
        }
        out.push({ role: "user", content: parts });
      } else {
        out.push({ role: "user", content: m.content || "" });
      }
    } else if (m.role === "assistant") {
      const msg = { role: "assistant", content: m.content || (m.rawToolCalls?.length ? null : "") };
      if (m.rawToolCalls && m.rawToolCalls.length > 0) {
        msg.tool_calls = m.rawToolCalls;
      }
      // DeepSeek thinking mode rejects tool-call follow-ups unless reasoning_content is passed back.
      if (typeof m.reasoningContent === "string") msg.reasoning_content = m.reasoningContent;
      else if (m.rawToolCalls && m.rawToolCalls.length > 0 && passReasoning) msg.reasoning_content = "";
      out.push(msg);
    } else if (m.role === "tool") {
      out.push({
        role: "tool",
        tool_call_id: m.toolCallId,
        name: m.name,
        content: typeof m.content === "string" ? m.content : JSON.stringify(m.content)
      });
    }
  }
  return out;
}

function openaiUsage(u) {
  const promptTokens = Number(u.prompt_tokens ?? u.input_tokens ?? 0);
  const completionTokens = Number(u.completion_tokens ?? u.output_tokens ?? 0);
  const cachedTokens = Number(u.prompt_tokens_details?.cached_tokens ?? u.prompt_cache_hit_tokens ?? u.input_tokens_details?.cached_tokens ?? 0);
  return { promptTokens, completionTokens, totalTokens: Number(u.total_tokens ?? promptTokens + completionTokens), ...(cachedTokens ? { cachedTokens } : {}) };
}

async function streamOpenAi({ forcedTool, model, systemPrompt, messages, tools, temperature, reasoningEffort, signal, onDelta, onUsage, onReasoning }) {
  const baseUrl = String(model.baseUrl || "https://api.openai.com/v1").replace(/\/+$/, "");
  const url = baseUrl.endsWith("/chat/completions") ? baseUrl : `${baseUrl}/chat/completions`;
  const supportsVision = Boolean(model.capabilities?.vision);
  const supportsTools = model.capabilities?.tools !== false;

  const payload = {
    model: model.modelName,
    messages: buildOpenAiMessages(systemPrompt, messages, supportsVision, Boolean(supportsTools && tools && tools.length > 0)),
    stream: true,
    temperature: typeof temperature === "number" ? temperature : 0.7
  };

  if (supportsTools && tools && tools.length > 0) {
    payload.tools = tools.map((t) => ({
      type: "function",
      function: {
        name: t.fullName,
        description: t.description || "",
        parameters: t.parameters || { type: "object", properties: {} }
      }
    }));
    payload.tool_choice = forcedTool ? { type: "function", function: { name: forcedTool } } : "auto";
  }

  const headers = { "Content-Type": "application/json" };
  if (model.apiKey) headers["Authorization"] = `Bearer ${model.apiKey}`;

  payload.stream_options = { include_usage: true };
  if (["low", "medium", "high"].includes(reasoningEffort)) payload.reasoning_effort = reasoningEffort;
  let res = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    signal
  });

  if (forcedTool && payload.tool_choice && payload.tool_choice !== "auto" && !res.ok && [400, 422].includes(res.status)) {
    const detail = await res.clone().text().catch(() => "");
    if (/tool_choice|thinking mode/i.test(detail)) {
      payload.tool_choice = "auto";
      res = await fetch(url, { method: "POST", headers, body: JSON.stringify(payload), signal });
    }
  }

  if (!res.ok && [400, 422].includes(res.status)) {
    const detail = await res.clone().text().catch(() => "");
    if (payload.reasoning_effort && /reasoning_effort/i.test(detail)) {
      delete payload.reasoning_effort;
      res = await fetch(url, { method: "POST", headers, body: JSON.stringify(payload), signal });
      if (res.ok) {
        // continue to stream handling below
      }
    }
    if (!res.ok && /stream_options|include_usage|unknown (field|parameter)|unrecognized|extra.*not permitted|unexpected (field|property)/i.test(detail)) {
      delete payload.stream_options;
      res = await fetch(url, { method: "POST", headers, body: JSON.stringify(payload), signal });
    }
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    const hint = providerErrorHint(res.status, errText);
    throw new Error(`模型接口错误 (${res.status}): ${errText.slice(0, 500)}` + (hint ? "\n提示：" + hint : ""));
  }

  const contentType = res.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    const data = await res.json();
    if (data.usage) onUsage?.(openaiUsage(data.usage));
    const choice = data.choices?.[0];
    const text = typeof choice?.message?.content === "string" ? choice.message.content : Array.isArray(choice?.message?.content) ? choice.message.content.map((p) => typeof p === "string" ? p : p?.text || "").join("") : "";
    if (typeof choice?.message?.reasoning_content === "string" && choice.message.reasoning_content) onReasoning?.(choice.message.reasoning_content);
    else if (typeof choice?.message?.reasoning === "string" && choice.message.reasoning) onReasoning?.(choice.message.reasoning);
    if (text && onDelta) onDelta(text);
    const tc = (choice?.message?.tool_calls || []).map((c) => ({
      id: c.id || `call_${Math.random().toString(36).slice(2, 8)}`,
      name: c.function?.name || "",
      argumentsRaw: c.function?.arguments || "{}"
    }));
    return { content: text, reasoningContent: typeof choice?.message?.reasoning_content === "string" ? choice.message.reasoning_content : "", toolCalls: tc, finishReason: choice?.finish_reason || "stop" };
  }

  let content = "";
  let reasoningContent = "";
  let finishReason = "stop";
  const toolCallMap = new Map();

  for await (const data of parseSseStream(res.body)) {
    if (data === "[DONE]") break;
    let parsed;
    try {
      parsed = JSON.parse(data);
    } catch {
      continue;
    }
    if (parsed.usage) onUsage?.(openaiUsage(parsed.usage));
    const choice = parsed.choices?.[0];
    if (!choice) continue;
    if (choice.finish_reason) finishReason = choice.finish_reason;
    const delta = choice.delta || {};
    if (typeof delta.reasoning_content === "string") {
      reasoningContent += delta.reasoning_content;
      if (delta.reasoning_content) onReasoning?.(delta.reasoning_content);
    } else if (typeof delta.reasoning === "string" && delta.reasoning) {
      onReasoning?.(delta.reasoning);
    }
    if (typeof delta.content === "string" && delta.content.length > 0) {
      content += delta.content;
      if (onDelta) onDelta(delta.content);
    } else if (Array.isArray(delta.content)) {
      for (const part of delta.content) {
        const text = typeof part === "string" ? part : part?.text;
        if (text) { content += text; if (onDelta) onDelta(text); }
      }
    }
    if (Array.isArray(delta.tool_calls)) {
      for (const tc of delta.tool_calls) {
        const idx = tc.index ?? 0;
        if (!toolCallMap.has(idx)) {
          toolCallMap.set(idx, {
            id: tc.id || `call_${idx}_${Date.now().toString(36)}`,
            name: "",
            argumentsRaw: ""
          });
        }
        const entry = toolCallMap.get(idx);
        if (tc.id) entry.id = tc.id;
        if (tc.function?.name) entry.name += tc.function.name;
        if (tc.function?.arguments) entry.argumentsRaw += tc.function.arguments;
      }
    }
  }

  const toolCalls = Array.from(toolCallMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, v]) => v);

  return { content, reasoningContent, toolCalls, finishReason };
}

// --- Anthropic Messages API ---
function buildAnthropicMessages(messages, supportsVision) {
  const out = [];
  for (const m of messages) {
    if (m.role === "user") {
      const blocks = [];
      if (supportsVision && Array.isArray(m.images)) {
        for (const img of m.images) {
          const parsed = parseDataUrl(img.dataUrl);
          if (parsed) {
            blocks.push({
              type: "image",
              source: { type: "base64", media_type: parsed.mimeType, data: parsed.base64 }
            });
          }
        }
      }
      if (m.content) blocks.push({ type: "text", text: m.content });
      out.push({ role: "user", content: blocks.length ? blocks : [{ type: "text", text: "" }] });
    } else if (m.role === "assistant") {
      const blocks = [];
      if (m.content) blocks.push({ type: "text", text: m.content });
      if (Array.isArray(m.rawToolCalls)) {
        for (const tc of m.rawToolCalls) {
          let input = {};
          try { input = JSON.parse(tc.function.arguments || "{}"); } catch {}
          blocks.push({ type: "tool_use", id: tc.id, name: tc.function.name, input });
        }
      }
      out.push({ role: "assistant", content: blocks });
    } else if (m.role === "tool") {
      out.push({
        role: "user",
        content: [{
          type: "tool_result",
          tool_use_id: m.toolCallId,
          content: typeof m.content === "string" ? m.content : JSON.stringify(m.content)
        }]
      });
    }
  }
  return out;
}

async function streamAnthropic({ forcedTool, model, systemPrompt, messages, tools, temperature, signal, onDelta, onUsage, onReasoning }) {
  const baseUrl = String(model.baseUrl || "https://api.anthropic.com/v1").replace(/\/+$/, "");
  const url = baseUrl.endsWith("/messages") ? baseUrl : `${baseUrl}/messages`;
  const supportsVision = Boolean(model.capabilities?.vision);
  const supportsTools = model.capabilities?.tools !== false;

  const payload = {
    model: model.modelName,
    max_tokens: 4096,
    stream: true,
    temperature: typeof temperature === "number" ? temperature : 0.7,
    messages: buildAnthropicMessages(messages, supportsVision)
  };
  if (systemPrompt) payload.system = systemPrompt;
  if (supportsTools && tools && tools.length > 0) {
    payload.tools = tools.map((t) => ({
      name: t.fullName,
      description: t.description || "",
      input_schema: t.parameters || { type: "object", properties: {} }
    }));
    if (forcedTool) payload.tool_choice = { type: "tool", name: forcedTool };
  }

  let res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": model.apiKey || "",
      "anthropic-version": "2023-06-01"
    },
    body: JSON.stringify(payload),
    signal
  });
  if (payload.tool_choice && !res.ok && [400, 422].includes(res.status)) {
    const detail = await res.clone().text().catch(() => "");
    if (/tool_choice|thinking/i.test(detail)) {
      delete payload.tool_choice;
      res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-api-key": model.apiKey || "", "anthropic-version": "2023-06-01" },
        body: JSON.stringify(payload), signal
      });
    }
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Anthropic 接口错误 (${res.status}): ${errText.slice(0, 500)}`);
  }

  let content = "";
  const anthropicUsage = { promptTokens: 0, completionTokens: 0, cachedTokens: 0 };
  const toolBlocks = new Map();
  for await (const data of parseSseStream(res.body)) {
    let ev;
    try { ev = JSON.parse(data); } catch { continue; }
    if (ev.type === "message_start" && ev.message?.usage) {
      const u = ev.message.usage;
      anthropicUsage.promptTokens = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
      anthropicUsage.completionTokens = u.output_tokens || 0;
      anthropicUsage.cachedTokens = u.cache_read_input_tokens || 0;
      onUsage?.({ ...anthropicUsage });
    } else if (ev.type === "message_delta" && ev.usage) {
      if (ev.usage.input_tokens !== undefined) anthropicUsage.promptTokens = ev.usage.input_tokens;
      if (ev.usage.output_tokens !== undefined) anthropicUsage.completionTokens = ev.usage.output_tokens;
      onUsage?.({ ...anthropicUsage });
    }
    if (ev.type === "content_block_start" && ev.content_block?.type === "tool_use") {
      toolBlocks.set(ev.index, {
        id: ev.content_block.id,
        name: ev.content_block.name,
        argumentsRaw: ""
      });
    } else if (ev.type === "content_block_delta") {
      if (ev.delta?.type === "thinking_delta" && ev.delta.thinking) {
        onReasoning?.(ev.delta.thinking);
      } else if (ev.delta?.type === "text_delta" && ev.delta.text) {
        content += ev.delta.text;
        if (onDelta) onDelta(ev.delta.text);
      } else if (ev.delta?.type === "input_json_delta" && toolBlocks.has(ev.index)) {
        toolBlocks.get(ev.index).argumentsRaw += ev.delta.partial_json || "";
      }
    }
  }
  const toolCalls = Array.from(toolBlocks.values()).map((b) => ({
    ...b,
    argumentsRaw: b.argumentsRaw || "{}"
  }));
  return { content, toolCalls, finishReason: toolCalls.length ? "tool_calls" : "stop" };
}

// --- Google Gemini REST API ---
async function streamGemini({ forcedTool, model, systemPrompt, messages, tools, temperature, signal, onDelta, onUsage }) {
  const baseUrl = String(model.baseUrl || "https://generativelanguage.googleapis.com/v1beta").replace(/\/+$/, "");
  const keyParam = model.apiKey ? `&key=${encodeURIComponent(model.apiKey)}` : "";
  const url = `${baseUrl}/models/${encodeURIComponent(model.modelName)}:streamGenerateContent?alt=sse${keyParam}`;
  const supportsVision = Boolean(model.capabilities?.vision);
  const supportsTools = model.capabilities?.tools !== false;

  const contents = [];
  for (const m of messages) {
    if (m.role === "user") {
      const parts = [];
      if (m.content) parts.push({ text: m.content });
      if (supportsVision && Array.isArray(m.images)) {
        for (const img of m.images) {
          const parsed = parseDataUrl(img.dataUrl);
          if (parsed) parts.push({ inlineData: { mimeType: parsed.mimeType, data: parsed.base64 } });
        }
      }
      contents.push({ role: "user", parts });
    } else if (m.role === "assistant") {
      const parts = [];
      if (m.content) parts.push({ text: m.content });
      if (Array.isArray(m.rawToolCalls)) {
        for (const tc of m.rawToolCalls) {
          let args = {};
          try { args = JSON.parse(tc.function.arguments || "{}"); } catch {}
          parts.push({ functionCall: { name: tc.function.name, args } });
        }
      }
      contents.push({ role: "model", parts });
    } else if (m.role === "tool") {
      let respObj;
      try { respObj = typeof m.content === "string" ? JSON.parse(m.content) : m.content; }
      catch { respObj = { result: String(m.content) }; }
      contents.push({
        role: "user",
        parts: [{ functionResponse: { name: m.name, response: respObj } }]
      });
    }
  }

  const payload = {
    contents,
    generationConfig: { temperature: typeof temperature === "number" ? temperature : 0.7 }
  };
  if (systemPrompt) {
    payload.systemInstruction = { parts: [{ text: systemPrompt }] };
  }
  if (supportsTools && tools && tools.length > 0) {
    payload.tools = [{
      functionDeclarations: tools.map((t) => ({
        name: t.fullName,
        description: t.description || "",
        parameters: t.parameters || { type: "object", properties: {} }
      }))
    }];
    if (forcedTool) payload.toolConfig = { functionCallingConfig: { mode: "ANY", allowedFunctionNames: [forcedTool] } };
  }

  let res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal
  });
  if (payload.toolConfig && !res.ok && [400, 422].includes(res.status)) {
    const detail = await res.clone().text().catch(() => "");
    if (/toolConfig|tool_config|functionCallingConfig|allowedFunctionNames/i.test(detail)) {
      delete payload.toolConfig;
      res = await fetch(url, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload), signal
      });
    }
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Gemini 接口错误 (${res.status}): ${errText.slice(0, 500)}`);
  }

  let content = "";
  const toolCalls = [];
  for await (const data of parseSseStream(res.body)) {
    let ev;
    try { ev = JSON.parse(data); } catch { continue; }
    if (ev.usageMetadata) {
      const u = ev.usageMetadata;
      const promptTokens = u.promptTokenCount || 0;
      const completionTokens = (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0);
      onUsage?.({ promptTokens, completionTokens, totalTokens: u.totalTokenCount ?? promptTokens + completionTokens, cachedTokens: u.cachedContentTokenCount || 0 });
    }
    const parts = ev.candidates?.[0]?.content?.parts || [];
    for (const part of parts) {
      if (part.text) {
        content += part.text;
        if (onDelta) onDelta(part.text);
      }
      if (part.functionCall) {
        toolCalls.push({
          id: `gemini_call_${Date.now()}_${toolCalls.length}`,
          name: part.functionCall.name,
          argumentsRaw: JSON.stringify(part.functionCall.args || {})
        });
      }
    }
  }
  return { content, toolCalls, finishReason: toolCalls.length ? "tool_calls" : "stop" };
}

export async function streamCompletion(opts) {
  const providerType = opts.model?.providerType || "openai";
  return trackCompletion(opts, (tracked) => {
    if (providerType === "anthropic") return streamAnthropic(tracked);
    if (providerType === "gemini") return streamGemini(tracked);
    return streamOpenAi(tracked);
  });
}
