import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import axios from "axios";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

process.env.LAW_API_OC = "offline";
const { LawGoProvider } = await import("../src/providers/lawgo-provider.js");

const typo = "법인세법 시헹령";
function mockLookup(t: TestContext, searchName?: string, detailName?: string, onRead = async () => {}) {
  t.mock.method(axios, "get", async (_, { params }) => {
    if (params.query) {
      const law = params.query === "법인세법" ? [{ 법령ID: "1", 법령명한글: searchName }] : [];
      return { status: 200, data: { LawSearch: { law } } };
    }
    if (params.ID === "1") await onRead();
    return { status: 200, data: { 법령: {
      기본정보: { 법령명_한글: detailName },
      조문: { 조문단위: [{ 조문번호: "1", 조문내용: "본문" }] },
    } } };
  });
  return new LawGoProvider(undefined, async () => ({}));
}

test("숫자 ID의 법령명을 확인하지 못하면 as_of 요청에 캐시된 현행 조문을 주지 않는다", async (t) => {
  const current = { 법령: {
    기본정보: { 법령명_한글: "소득세법", 시행일자: "20260101" },
    조문: { 조문단위: [{ 조문번호: "55", 조문내용: "현행 본문" }] },
  } };
  let reads = 0;
  t.mock.method(axios, "get", async () => ({ status: 200, data: ++reads === 1 ? current : {} }));
  const provider = new LawGoProvider(undefined, async () => ({}));
  assert.equal((await provider.getLawArticle("001565", "제55조"))?.content, "현행 본문");
  await assert.rejects(
    provider.getLawArticle("001565", "제55조", { asOf: "2023" }),
    { code: "LAW_VERSION_NOT_FOUND", message: /001565.*2023/ },
  );
  assert.equal(reads, 2);
});

function mockHistory(t: TestContext, mode: "normal" | "repeat" | "overlap" | "nested" | "wrongVersion" = "normal", basic: Record<string, string> = { 법령명_한글: "시험법" },
                     searchId: Record<string, string> = { 법령ID: "1" }, versionId = "2") {
  const pages: number[] = [];
  const first = Array.from({ length: 100 }, (_, i) => ({
    법령명한글: i === 0 ? "시험법" : "시험법 시행령", 시행일자: "20250101", 법령일련번호: String(i + 10),
  }));
  const last = { 법령명한글: "시험법", 시행일자: "20230101", 법령일련번호: "9" };
  t.mock.method(axios, "get", async (_, { params }) => {
    if (mode === "nested" && params.ID === "1") {
      return { status: 200, data: { LawService: { 법령: {
        기본정보: basic,
        조문: { 조문단위: [{ 조문번호: "1", 조문내용: "현행" }] },
      } } } };
    }
    if (params.target === "eflaw" && params.query) {
      const page = Number(params.page ?? 1);
      pages.push(page);
      const law = page === 1 || mode === "repeat" ? first : mode === "overlap" ? [first[0], last] : last;
      return { status: 200, data: { LawSearch: { totalCnt: mode === "repeat" ? "200" : mode === "overlap" ? "102" : "101", law } } };
    }
    if (params.query) return { status: 200, data: { LawSearch: { law: [{ ...searchId, 법령명한글: "시험법" }] } } };
    return { status: 200, data: { 법령: {
      기본정보: { 법령명_한글: "시험법", 법령ID: mode === "wrongVersion" && params.MST ? versionId : undefined },
      조문: { 조문단위: [{ 조문번호: "1", 조문내용: [params.MST, params.efYd].join("/") }] },
    } } };
  });
  return { provider: new LawGoProvider(undefined, async () => ({})), pages };
}

test("as_of는 두 번째 페이지의 시행판 번호와 시행일로 본문을 받는다", async (t) => {
  const { provider, pages } = mockHistory(t);
  const result = await provider.getLawArticle("1", "1", { asOf: "2023" });
  assert.equal(result?.content, "9/20230101");
  assert.deepEqual(pages, [1, 2]);
});

test("숫자 ID의 as_of는 LawService 안의 기본정보에서도 법령명을 찾는다", async (t) => {
  const { provider, pages } = mockHistory(t, "nested");
  const result = await provider.getLawArticle("1", "1", { asOf: "2023" });
  assert.equal(result?.content, "9/20230101");
  assert.deepEqual(pages, [1, 2]);
});

test("숫자 ID와 중첩 기본정보의 법령ID가 다르면 연혁을 검색하지 않는다", async (t) => {
  const { provider, pages } = mockHistory(t, "nested", { 법령ID: "2", 법령명_한글: "시험법" });
  await assert.rejects(provider.getLawArticle("1", "1", { asOf: "2023" }), { code: "LAW_VERSION_NOT_FOUND" });
  assert.deepEqual(pages, []);
});

test("숫자 ID와 과거 본문의 법령ID가 다르면 조문을 반환하지 않는다", async (t) => {
  const { provider } = mockHistory(t, "wrongVersion");
  await assert.rejects(provider.getLawArticle("1", "1", { asOf: "2023" }), { code: "LAW_VERSION_NOT_FOUND" });
});

test("이름으로 찾은 법령ID와 시행판의 명시 ID가 상충하면 반환하지 않는다", async (t) => {
  const { provider } = mockHistory(t, "wrongVersion");
  await assert.rejects(provider.getLawArticle("시험법", "1", { asOf: "2023" }), { code: "LAW_VERSION_NOT_FOUND" });
});

test("이름 조회에서 명시 ID가 같으면 과거 조문을 반환한다", async (t) => {
  const { provider } = mockHistory(t, "wrongVersion", undefined, { 법령ID: "1" }, "1");
  assert.equal((await provider.getLawArticle("시험법", "1", { asOf: "2023" }))?.law_id, "1");
});

test("이름 검색의 시행판 번호를 법령ID로 대조하지 않는다", async (t) => {
  const { provider } = mockHistory(t, "wrongVersion", undefined, { 법령일련번호: "9" });
  assert.equal((await provider.getLawArticle("시험법", "1", { asOf: "2023" }))?.law_id, "2");
});

test("이름 조회에서 앞자리 0만 다른 기존 반환을 바꾸지 않는다", async (t) => {
  const { provider } = mockHistory(t, "wrongVersion", undefined, { 법령ID: "000001" }, "1");
  assert.equal((await provider.getLawArticle("시험법", "1", { asOf: "2023" }))?.law_id, "1");
});

test("숫자 ID 직접 조회의 기존 문자열 대조를 유지한다", async (t) => {
  const { provider } = mockHistory(t, "wrongVersion", undefined, undefined, "1");
  await assert.rejects(provider.getLawArticle("000001", "1", { asOf: "2023" }), { code: "LAW_VERSION_NOT_FOUND" });
});

test("시행판에 법령ID가 없으면 이름으로 조회한 기존 조문을 유지한다", async (t) => {
  const { provider } = mockHistory(t);
  assert.equal((await provider.getLawArticle("시험법", "1", { asOf: "2023" }))?.content, "9/20230101");
});

test("중첩 기본정보의 법령명만으로 현행과 과거 조문을 찾는다", async (t) => {
  const { provider } = mockHistory(t, "nested", { 법령ID: "1", 법령명: "시험법" });
  assert.equal((await provider.getLawArticle("1", "1"))?.law_name, "시험법");
  assert.equal((await provider.getLawArticle("1", "1", { asOf: "2023" }))?.content, "9/20230101");
});

test("연혁은 전체 검색 건수로 페이지를 넘기고 같은 이름의 시행판만 싣는다", async (t) => {
  const { provider, pages } = mockHistory(t);
  const result = await provider.searchLaw("시험법", { includeHistory: true, aiSearch: { enabled: false }, termBoost: { enabled: false } });
  assert.deepEqual(result.items[0].history?.map(v => v.시행일자), ["20250101", "20230101"]);
  assert.deepEqual(pages, [1, 2]);
});

test("두 번째 페이지가 첫 페이지의 반복이면 불완전한 시행판을 확정하지 않는다", async (t) => {
  const { provider } = mockHistory(t, "repeat");
  await assert.rejects(provider.getLawArticle("1", "1", { asOf: "2025" }), { code: "LAW_API_TEMPORARY_ERROR" });
});

test("연혁 페이지가 일부 겹치면 기준일에 맞는 시행판을 확정하지 않는다", async (t) => {
  const { provider } = mockHistory(t, "overlap");
  await assert.rejects(provider.getLawArticle("1", "1", { asOf: "2024" }), { code: "LAW_API_TEMPORARY_ERROR" });
});

test("연혁 페이지가 일부 겹치면 기본 검색 결과에 불완전한 연혁을 싣지 않는다", async (t) => {
  const { provider } = mockHistory(t, "overlap");
  const result = await provider.searchLaw("시험법", { includeHistory: true, aiSearch: { enabled: false }, termBoost: { enabled: false } });
  assert.equal(result.items[0].law_name, "시험법");
  assert.equal(result.items[0].history, undefined);
});

test("동시 숫자 ID 조회가 이름 조회의 최종 경고를 지우지 않는다", async (t) => {
  let otherWarnings: string[] | undefined;
  const provider = mockLookup(t, "법인세법", "법인세법", async () => {
    const other = await provider.getLawArticle("2", "1");
    otherWarnings = other?.warnings;
  });
  const result = await provider.getLawArticle(typo, "1");
  assert.deepEqual(otherWarnings, []);
  assert.match(result!.warnings!.join(), /법인세법 시헹령.*'법인세법' 로 해석함/);
});

test("검색에 이름이 없으면 상세 법령명으로 경고한다", async (t) => {
  const result = await mockLookup(t, undefined, "법인세법").getLawArticle(typo, "1");
  assert.match(result!.warnings!.join(), /법인세법 시헹령.*'법인세법' 로 해석함/);
});

test("상세에도 법령명이 없으면 확인 불가를 알린다", async (t) => {
  const result = await mockLookup(t).getLawArticle(typo, "1");
  assert.match(result!.warnings!.join(), /법인세법 시헹령.*확인할 수 없/);
});

test("search_law 완화 검색은 원래 질의 기준으로 일치 유형을 표시한다", async (t) => {
  const result = await mockLookup(t, "법인세법").searchLaw(typo, {
    limit: 10, termBoost: { enabled: false }, aiSearch: { enabled: false }, parentLaw: { enabled: false },
  });
  assert.equal(result.query, typo);
  assert.match(result.warnings.join(), /재검색/);
  assert.equal(result.items[0].match_type, "contains");
});

test("기본 검색에서 완화 후 승격된 본법도 원래 질의와 대조한다", async (t) => {
  t.mock.method(axios, "get", async (_, { params }) => {
    const law = params.query === "법인세법 시행령"
      ? [{ 법령ID: "2", 법령명한글: "법인세법 시행령" }]
      : params.query === "법인세법" ? [{ 법령ID: "1", 법령명한글: "법인세법" }] : [];
    return { status: 200, data: { LawSearch: { law } } };
  });
  const provider = new LawGoProvider(
    { searchTerm: async () => ({}), fetchLinkedArticles: async () => ({}) },
    async () => ({}),
    async () => ({}),
  );
  const query = "법인세법 시행령 제1조";
  const result = await provider.searchLaw(query);
  assert.equal(result.query, query);
  assert.match(result.warnings.join(), /재검색.*근거 본법/);
  assert.equal(result.items[0].law_name, "법인세법");
  assert.equal(result.items[0].match_type, "contains");
});

test("verify_citation은 자정을 넘겨 도착한 전날 응답을 오늘 재사용하지 않는다", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-01-01T14:59:59Z") });
  t.mock.method(McpServer.prototype, "connect", async () => {});
  const register = t.mock.method(McpServer.prototype, "registerTool");
  t.mock.method(LawGoProvider.prototype, "searchLaw", async () => ({
    items: [{ law_id: "1", law_name: "시험법" }],
  }));
  let title = "이전";
  t.mock.method(axios, "get", async () => {
    t.mock.timers.tick(1000);
    return { status: 200, data: { 법령: { 조문: { 조문단위: [
      { 조문번호: "1", 조문내용: "본문", 조문제목: title },
    ] } } } };
  });
  await import("../src/index.js");
  const verify = register.mock.calls.find(c => c.arguments[0] === "verify_citation")!.arguments[2];
  const input = { law_name: "시험법", article: "1", cited_title: "이전" };
  assert.equal((await verify(input)).structuredContent.verdict, "ok");
  title = "개정";
  assert.equal((await verify(input)).structuredContent.verdict, "title_mismatch");
});
