import assert from "node:assert/strict";
import test from "node:test";
import axios from "axios";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

process.env.LAW_API_OC = "offline";

test("verify_citation은 일반 검색에서 본법으로 교체되는 시행령의 본문을 확인한다", async (t) => {
  t.mock.method(McpServer.prototype, "connect", async () => {});
  const register = t.mock.method(McpServer.prototype, "registerTool");
  const law_name = "시험법 시행령";
  const reads: string[] = [];
  t.mock.method(axios, "get", async (_, { params }) => {
    if (params.ID) {
      reads.push(params.ID);
      return { status: 200, data: { 법령: { 조문: { 조문단위: [
        { 조문번호: "154", 조문제목: "시험 기준", 조문내용: "시행령 본문" },
      ] } } } };
    }
    const law = params.query === law_name || params.query === "「시험법 시행령」" ? [{ 법령ID: "2", 법령명한글: law_name }]
      : params.query === "시험법" ? [{ 법령ID: "1", 법령명한글: "시험법" }] : [];
    return { status: 200, data: { LawSearch: { law } } };
  });
  const { LawGoProvider } = await import("../src/providers/lawgo-provider.js");
  const search = await new LawGoProvider().searchLaw(law_name, { limit: 5 });
  assert.deepEqual(search.items.map(item => item.law_name), ["시험법"]);
  await import("../src/index.js");
  const verify = register.mock.calls.find(c => c.arguments[0] === "verify_citation")!.arguments[2];
  const result = await verify({ law_name, article: "제154조", cited_title: "시험 기준" });
  assert.equal(result.structuredContent.verdict, "ok");
  assert.deepEqual(reads, ["2"]);

  const quoted = await verify({ law_name: "「시험법 시행령」", article: "제154조" });
  assert.equal(quoted.structuredContent.verdict, "ok");
  assert.deepEqual(reads, ["2", "2"]);
});
