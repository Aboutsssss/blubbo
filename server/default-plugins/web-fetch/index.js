function stripHtml(html) {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1].replace(/\s+/g, " ").trim() : "";
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, " ")
    .trim();
  return { title, text: cleaned };
}

export function register() {
  return {
    tools: [
      {
        name: "fetch_webpage",
        description: "抓取指定 HTTP/HTTPS 网页的标题与纯文本内容",
        parameters: {
          type: "object",
          properties: {
            url: {
              type: "string",
              description: "要抓取的完整网页 URL，需以 http:// 或 https:// 开头"
            },
            maxChars: {
              type: "number",
              description: "返回正文最大字符数，默认 4000，最大 12000"
            }
          },
          required: ["url"]
        },
        async execute(args = {}) {
          const urlStr = String(args.url || "").trim();
          let parsed;
          try {
            parsed = new URL(urlStr);
          } catch {
            throw new Error("无效的 URL 格式");
          }
          if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
            throw new Error("仅支持 http 或 https 协议");
          }
          const maxChars = Math.min(Math.max(Number(args.maxChars) || 4000, 200), 12000);
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 15000);
          try {
            const res = await fetch(parsed.toString(), {
              headers: { "User-Agent": "AgentStudio-WebFetch/1.0" },
              signal: controller.signal
            });
            const contentType = res.headers.get("content-type") || "";
            const body = await res.text();
            if (contentType.includes("text/html") || body.trim().startsWith("<")) {
              const { title, text } = stripHtml(body);
              return {
                url: res.url,
                status: res.status,
                title,
                content: text.slice(0, maxChars),
                truncated: text.length > maxChars
              };
            }
            return {
              url: res.url,
              status: res.status,
              title: "",
              content: body.slice(0, maxChars),
              truncated: body.length > maxChars
            };
          } finally {
            clearTimeout(timer);
          }
        }
      }
    ]
  };
}
