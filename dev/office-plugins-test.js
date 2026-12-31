import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "blubbo-office-"));
const data = path.join(temp, "data");
const project = process.env.BLUBBO_OFFICE_OUTPUT || path.join(temp, "project");
fs.mkdirSync(data, { recursive: true });
fs.mkdirSync(project, { recursive: true });
process.env.BLUBBO_DATA_DIR = data;

try {
  // Existing installation from 1.0.1.
  fs.writeFileSync(path.join(data, "bots.json"), JSON.stringify([{ id: "old", name: "旧智能体", enabledPluginIds: ["time-calc"] }]));
  const store = await import("../server/store.js");
  const plugins = await import("../server/plugins.js");
  const office = await import("../server/office-tools.js");
  const { createFileTracker } = await import("../server/generated-files.js");
  const { botLibraryFiles } = await import("../server/bot-library.js");
  const { marketCatalog, connectMarketItem, disconnectMarketItem } = await import("../server/plugin-market.js");

  const ids = ["office-pptx", "office-xlsx", "office-docx", "office-pdf"];
  await plugins.loadPlugins();
  const bot = store.getBots()[0];
  assert.deepEqual(bot.enabledPluginIds, ["time-calc", ...ids]);
  for (const id of ids) {
    const p = plugins.listPlugins().find((x) => x.id === id);
    assert(p && p.builtin && p.enabled && p.logo && p.tools.length, id);
    const m = marketCatalog().items.find((x) => x.id === id);
    assert(m && m.connected && m.logo, id);
  }
  const bots = store.getBots();
  bots.push({ id: "new", name: "新智能体", enabledPluginIds: [] });
  store.saveBots(bots);
  assert.deepEqual(store.getBots()[1].enabledPluginIds, ids);

  const conv = { id: "conv_office", workspacePath: project, permissionMode: "full" };
  const tracker = createFileTracker({ conv, bot, sendEvent() {} });
  const collect = (b = bot) => {
    const tools = [], toolRegistry = new Map();
    const names = office.registerOfficeTools({ tools, toolRegistry, conv, settings: store.getSettings(), sendEvent() {}, bot: b, fileTracker: tracker });
    return { tools, toolRegistry, names };
  };
  const current = collect();
  assert.equal(current.names.length, 11);
  assert.match(office.officePrompt(current.names), /优先使用/);
  const call = async (id, name, args) => {
    const t = current.toolRegistry.get("plugin__" + id + "__" + name);
    assert(t, name);
    return await t.run(args);
  };
  const rows = [["姓名", "部门", "基本工资", "奖金", "合计"], ["张三", "销售部", 8000, 1200, "=C2+D2"], ["李四", "研发部", 9500, 1500, { formula: "=C3+D3", numberFormat: "#,##0.00" }], [{ value: "总计", bold: true }, "", "", "", "=SUM(E2:E3)"]];
  const blocks = [
    { type: "heading", level: 1, text: "项目概述" },
    { type: "paragraph", text: "这是一份由 Blubbo 离线生成的中文文档，包含 English 和数字 2026。" },
    { type: "bullets", items: ["支持中文字符正常显示", "无需安装 Office 或 Python"] },
    { type: "numbered", items: ["创建文档", "保存到项目文件夹"] },
    { type: "table", rows: [["项目", "负责人", "状态"], ["网站开发", "王芳", "进行中"], ["产品发布", "赵明", "已完成"]] }
  ];

  await call("office-pptx", "create_pptx", { path: "中文演示.pptx", title: "中文演示文稿", slides: [
    { title: "中文演示文稿", subtitle: "Blubbo 内置办公插件" },
    { title: "季度工作汇报", bullets: ["销售额持续增长", "客户满意度提升"], table: [["月份", "销售额"], ["一月", "10万元"], ["二月", "12万元"]], notes: "这是演讲备注" }
  ] });
  await call("office-xlsx", "create_xlsx", { path: "工资表.xlsx", sheets: [
    { name: "员工工资", rows, freezeHeader: true, fitToPage: true, orientation: "landscape" },
    { name: "部门统计", rows: [["部门", "人数"], ["销售部", 1], ["研发部", 1]], fitToPage: true }
  ] });
  await call("office-xlsx", "edit_xlsx", { path: "工资表.xlsx", sheets: [
    { name: "部门统计", append: true, rows: [["研发二部", { value: 3, fill: "FFF2CC", bold: true }]] },
    { name: "新增工作表", rows: [["内容"], ["编辑成功"]], header: true }
  ] });
  await call("office-docx", "create_docx", { path: "中文文档.docx", title: "中文 Word 文档", blocks });
  await call("office-pdf", "create_pdf", { path: "中文文档.pdf", title: "中文 PDF 文档", blocks: [...blocks, { type: "pagebreak" }, { type: "paragraph", text: "第二页：你好，世界！" }] });
  const ppt = await call("office-pptx", "read_pptx", { path: "中文演示.pptx" });
  assert.match(JSON.stringify(ppt), /季度工作汇报/);
  const xls = await call("office-xlsx", "read_xlsx", { path: "工资表.xlsx" });
  assert.equal(xls.sheets.length, 3);
  assert.equal(xls.sheets[0].rows[1][0], "张三");
  assert.equal(xls.sheets[0].rows[3][4].formula, "=SUM(E2:E3)");
  assert.equal(xls.sheets[1].rows[3][0], "研发二部");
  const word = await call("office-docx", "read_docx", { path: "中文文档.docx" });
  assert.match(word.text, /中文 Word 文档/);
  const pdf = await call("office-pdf", "read_pdf", { path: "中文文档.pdf" });
  assert.match(pdf.text.replace(/\s/g, ""), /中文PDF文档/);
  const merged = await call("office-pdf", "merge_pdf", { path: "合并.pdf", paths: ["中文文档.pdf", "中文文档.pdf"] });
  assert.equal(merged.pages, 4);
  const split = await call("office-pdf", "split_pdf", { path: "合并.pdf", pages: "2-3", eachPage: true, outputPath: "拆分.pdf" });
  assert.equal(split.paths.length, 2);

  await assert.rejects(() => call("office-docx", "create_docx", { path: "中文文档.docx", title: "覆盖" }), /已存在/);
  await assert.rejects(() => call("office-docx", "read_docx", { path: "/etc/不存在.docx" }));

  const library = botLibraryFiles(bot.id);
  const libraryText = JSON.stringify(library);
  for (const name of ["中文演示.pptx", "工资表.xlsx", "中文文档.docx", "中文文档.pdf", "合并.pdf", "拆分_2.pdf"]) {
    assert(libraryText.includes(name), "资料库缺少 " + name);
  }
  assert(tracker.list().length >= 7);

  await disconnectMarketItem("office-pdf");
  assert(!collect().names.some((n) => n.includes("office-pdf")));
  await connectMarketItem("office-pdf");
  assert(collect().names.some((n) => n.includes("office-pdf")));
  const latest = store.getBots();
  latest[0].enabledPluginIds = latest[0].enabledPluginIds.filter((id) => id !== "office-pptx");
  store.saveBots(latest);
  assert(!store.getBots()[0].enabledPluginIds.includes("office-pptx"));
  assert(!collect(store.getBots()[0]).names.some((n) => n.includes("office-pptx")));
  assert.equal(office.officePrompt([]), "");
  console.log("office-plugins-test: all passed; output:", project);
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
