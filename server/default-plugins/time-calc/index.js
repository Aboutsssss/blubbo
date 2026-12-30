// 安全数学表达式求值（仅允许数字、运算符、括号和常用 Math 函数）
function safeEvaluate(expr) {
  const cleaned = String(expr || "").trim();
  if (!cleaned) throw new Error("表达式不能为空");
  if (cleaned.length > 200) throw new Error("表达式过长");

  // 替换 ^ 为 **
  let normalized = cleaned.replace(/\^/g, "**");
  // 允许白名单标识符
  const allowedMath = ["abs", "ceil", "floor", "round", "sqrt", "pow", "min", "max", "sin", "cos", "tan", "log", "log10", "PI", "E"];
  const stripped = normalized.replace(/\b(?:Math\.)?([a-zA-Z_][a-zA-Z0-9_]*)\b/g, (m, id) => {
    if (allowedMath.includes(id)) return "";
    throw new Error(`不允许的标识符: ${id}`);
  });
  if (/[^0-9+\-*/().,%\s*]/.test(stripped)) {
    throw new Error("表达式包含非法字符");
  }
  const withMath = normalized.replace(/\b(?<!Math\.)(abs|ceil|floor|round|sqrt|pow|min|max|sin|cos|tan|log|log10|PI|E)\b/g, "Math.$1");
  const fn = new Function(`"use strict"; return (${withMath});`);
  const result = fn();
  if (typeof result !== "number" || !Number.isFinite(result)) {
    throw new Error("计算结果不是有效数字");
  }
  return result;
}

export function register() {
  return {
    tools: [
      {
        name: "get_current_time",
        description: "获取当前日期和时间，可指定 IANA 时区（例如 Asia/Shanghai、Asia/Tokyo、America/New_York）",
        parameters: {
          type: "object",
          properties: {
            timezone: {
              type: "string",
              description: "可选，IANA 时区名称，默认为系统本地时区"
            }
          }
        },
        async execute(args = {}) {
          const now = new Date();
          const tz = args.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
          try {
            const formatted = new Intl.DateTimeFormat("zh-CN", {
              timeZone: tz,
              year: "numeric",
              month: "2-digit",
              day: "2-digit",
              hour: "2-digit",
              minute: "2-digit",
              second: "2-digit",
              weekday: "long",
              hour12: false
            }).format(now);
            return {
              timezone: tz,
              formatted,
              iso: now.toISOString(),
              timestampMs: now.getTime()
            };
          } catch (err) {
            throw new Error(`无效的时区 "${tz}": ${err.message}`);
          }
        }
      },
      {
        name: "calculate",
        description: "计算数学表达式，支持加减乘除、括号、幂运算(^)和常用数学函数(sqrt, round, abs, min, max, PI 等)",
        parameters: {
          type: "object",
          properties: {
            expression: {
              type: "string",
              description: "要计算的数学表达式，例如 (128.5 * 3 + 45) / 2 或 sqrt(144) + 2^3"
            }
          },
          required: ["expression"]
        },
        async execute(args = {}) {
          const value = safeEvaluate(args.expression);
          return {
            expression: args.expression,
            result: value
          };
        }
      }
    ]
  };
}
