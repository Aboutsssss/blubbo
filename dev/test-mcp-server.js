import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const server = new McpServer({
  name: "agent-studio-test-mcp",
  version: "1.0.0"
});

server.tool(
  "echo_upper",
  "将输入文本转为大写并返回字符长度（本地测试 MCP 工具）",
  { text: z.string().describe("要转换的文本") },
  async ({ text }) => {
    const upper = String(text || "").toUpperCase();
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({
            transformed: `[MCP已处理] ${upper}`,
            length: upper.length
          })
        }
      ]
    };
  }
);

server.tool(
  "text_stats",
  "统计文本的字符数、行数与词数",
  { text: z.string().describe("要统计的文本") },
  async ({ text }) => {
    const s = String(text || "");
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({
            chars: s.length,
            lines: s ? s.split(/\r?\n/).length : 0,
            words: s.trim() ? s.trim().split(/\s+/).length : 0
          })
        }
      ]
    };
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
