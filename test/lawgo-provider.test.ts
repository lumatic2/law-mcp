import { extractArticles } from "../src/article-index.js";
import assert from "node:assert/strict";
import test from "node:test";
import axios from "axios";
import {
  LawGoProvider,
  bridgeThenRelaxSearch,
  countNameTokenMatches,
  decodeHtmlEntities,
  extractNtstDcmIdFromLocation,
  findArticleInRoot,
  isNtsPlaceholderContent,
  mapNtsPrecedentDetail,
  normalizeArticleInput,
  parseArticleReference,
  relaxQuery,
} from "../src/providers/lawgo-provider.js";
import { bridgeTerm } from "../src/term-bridge.js";

test("단건과 색인이 항 직속 목의 표기·반복·순서와 호 아래 목을 보존한다", () => {
  const 조문단위 = {
    조문번호: "2", 조문내용: "제2조",
    항: [
      { 항내용: "① 첫 항", 목: [
        { 목번호: "나.", 목내용: "나. 첫 목" },
        { 목번호: "가)", 목내용: [["둘째 목", "│칸  유지│"]] },
        { 목번호: "나.", 목내용: "셋째 목" },
        { 목번호: "다.", 목내용: "" },
      ] },
      { 항내용: "② 둘째 항", 호: { 호내용: "1. 호", 목: { 목내용: "가. 호 아래" } },
        목: { 목내용: "라. 항 아래" } },
    ],
  };
  const root = { 법령: { 조문: { 조문단위 } } };
  const expected = "제2조\n① 첫 항\n나. 첫 목\n가) 둘째 목\n│칸  유지│\n나. 셋째 목\n② 둘째 항\n1. 호\n가. 호 아래\n라. 항 아래";
  const found = findArticleInRoot(root, parseArticleReference("2"), "2", "1", "2");
  assert.deepEqual([found?.content, extractArticles(root)[0]?.text], [expected, expected]);
});

test("항 직속 목이 호보다 먼저 오면 두 조회 모두 그 순서와 원래 표기를 유지한다", () => {
  const 항 = { 목: { 목번호: "가", 목내용: "가. A &amp; B" }, 호: { 호내용: "1. 다음 호" } };
  const root = { 법령: { 조문: { 조문단위: { 조문번호: "2", 항 } } } };
  const expected = "가. A &amp; B\n1. 다음 호";
  const found = findArticleInRoot(root, parseArticleReference("2"), "2", "1", "2");
  assert.deepEqual([found?.content, extractArticles(root)[0]?.text], [expected, expected]);
});

test("항 직속 목의 표 앞 공백과 기존 번호를 유지하고 없는 번호는 표 위에 둔다", () => {
  const 항 = { 목: [
    { 목번호: "가.", 목내용: "  가. 표 │칸│" },
    { 목번호: "나", 목내용: "  나. 표 │칸│" },
    { 목번호: "다.", 목내용: [["  │첫  칸│", "  │둘  칸│"]] },
  ] };
  const root = { 법령: { 조문: { 조문단위: { 조문번호: "2", 항 } } } };
  const expected = "  가. 표 │칸│\n  나. 표 │칸│\n다.\n  │첫  칸│\n  │둘  칸│";
  const found = findArticleInRoot(root, parseArticleReference("2"), "2", "1", "2");
  assert.deepEqual([found?.content, extractArticles(root)[0]?.text], [expected, expected]);
});

test("항 직속 목과 기존 계층이 섞여도 두 조회가 같은 특수문자 표기를 유지한다", () => {
  const 항 = {
    항내용: "① A &amp; B",
    호: { 호내용: "1. A &amp; B", 목: { 목내용: "나. A &amp; B" } },
    목: { 목내용: "가. A &amp; B" },
  };
  const root = { 법령: { 조문: { 조문단위: { 조문번호: "2", 조문내용: "제2조 A &amp; B", 항 } } } };
  const expected = "제2조 A &amp; B\n① A &amp; B\n1. A &amp; B\n나. A &amp; B\n가. A &amp; B";
  const found = findArticleInRoot(root, parseArticleReference("2"), "2", "1", "2");
  assert.deepEqual([found?.content, extractArticles(root)[0]?.text], [expected, expected]);
});

test("항·호를 적어도 가지번호까지의 조만 찾아 조 전체를 돌려준다", () => {
  const root = {
    법령: {
      조문: {
        조문단위: [
          { 조문번호: "21", 조문내용: "제21조" },
          { 조문번호: "2", 조문내용: "제2조", 항: [{ 항내용: "① 첫 항" }, { 항내용: "② 둘째 항" }] },
          { 조문번호: "2", 조문가지번호: "3", 조문내용: "제2조의3" },
        ],
      },
    },
  };
  for (const [input, key, content] of [
    ["제2조 1항", "2:0", "제2조\n① 첫 항\n② 둘째 항"],
    ["2조1항", "2:0", "제2조\n① 첫 항\n② 둘째 항"],
    ["제2조 제1항", "2:0", "제2조\n① 첫 항\n② 둘째 항"],
    ["제2조의3 제1항 제2호", "2:3", "제2조의3"],
    ["제2조의3 12항", "2:3", "제2조의3"],
  ]) {
    const ref = parseArticleReference(input);
    const found = findArticleInRoot(root, ref, normalizeArticleInput(input), "001565", input);
    assert.equal(found?.content, content, input);
    assert.equal(ref?.matchKey, key, input);
    assert.match(found?.warnings?.join(" ") ?? "", /조 전체/, input);
  }
});

test("조문 번호의 기존 표기를 유지하고 다른 숫자를 이어 붙이지 않는다", () => {
  for (const input of ["제21조", "21", "002100"]) {
    assert.equal(parseArticleReference(input)?.matchKey, "21:0", input);
  }
  for (const input of ["제2조의3", "2의3", "2-3", "000203"]) {
    assert.equal(parseArticleReference(input)?.matchKey, "2:3", input);
  }
  assert.equal(parseArticleReference("2", "3")?.matchKey, "2:3");
  assert.equal(parseArticleReference("제2조1"), null);
  assert.equal(parseArticleReference("제2 1조"), null);
});

test("가지번호와 항·호 사이에 구분이 없으면 숫자를 임의로 나누지 않는다", () => {
  const inputs = ["제2조의312항", "제2조의31호", "제2조-312항"];
  assert.deepEqual(inputs.map((input) => parseArticleReference(input)), [null, null, null]);
  assert.equal(parseArticleReference("제2조의31제2항")?.matchKey, "2:31");
  assert.equal(parseArticleReference("제2조의3 1호")?.matchKey, "2:3");
});

test("별도 가지번호에서도 항·호 숫자를 이어 붙이지 않는다", () => {
  assert.equal(parseArticleReference("2", "3 제1항")?.matchKey, "2:3");
  assert.equal(parseArticleReference("2", "03 12항 제2호")?.matchKey, "2:3");
  assert.equal(parseArticleReference("2", "3 1"), null);
  assert.equal(parseArticleReference("2", "31호"), null);
});

test("extractNtstDcmIdFromLocation reads ntstDcmId from an NTS redirect", () => {
  const location = "https://taxlaw.nts.go.kr/qt/USEQTA002P.do?ntstDcmId=200000000000014819";
  assert.equal(extractNtstDcmIdFromLocation(location), "200000000000014819");
});

test("extractNtstDcmIdFromLocation returns null for a non-NTS redirect", () => {
  assert.equal(extractNtstDcmIdFromLocation("https://www.law.go.kr/LSW/precInfoP.do?precSeq=1"), null);
});

test("extractNtstDcmIdFromLocation returns null for missing/invalid input", () => {
  assert.equal(extractNtstDcmIdFromLocation(undefined), null);
  assert.equal(extractNtstDcmIdFromLocation(null), null);
  assert.equal(extractNtstDcmIdFromLocation("not a url"), null);
});

test("isNtsPlaceholderContent detects the '붙임과 같습니다' placeholder", () => {
  assert.equal(isNtsPlaceholderContent("판결 내용은 붙임과 같습니다."), true);
  assert.equal(isNtsPlaceholderContent("판결 내용은 붙임과 같습니다"), true);
  assert.equal(isNtsPlaceholderContent(null), true);
  assert.equal(isNtsPlaceholderContent(""), true);
  assert.equal(isNtsPlaceholderContent("실제 판결 전문 텍스트입니다."), false);
});

test("mapNtsPrecedentDetail maps dcmDVO fields and falls back to gist when content is a placeholder", () => {
  const actionData = {
    dcmDVO: {
      ntstDcmTtl: "가지급금인정이자 제도와 지급이자손금불산입 제도는 별개",
      ntstDcmGistCntn: "이중과세로 볼 수 없음",
      ntstDcmCntn: "판결 내용은 붙임과 같습니다.",
      dsbdHpnnNo: "대법원-2025-두-34068",
    },
    dcmRltnStttList: [{ ntstTextNm: "법인세법 제19조의2" }],
  };

  const result = mapNtsPrecedentDetail(actionData, "612611", "200000000000014819");

  assert.equal(result.precedent_id, "612611");
  assert.equal(result.사건명, "가지급금인정이자 제도와 지급이자손금불산입 제도는 별개");
  assert.equal(result.법원명, "대법원");
  assert.equal(result.판결요지, "이중과세로 볼 수 없음");
  assert.equal(result.참조조문, "법인세법 제19조의2");
  assert.equal(result.판례내용, "이중과세로 볼 수 없음");
  assert.equal(result.선고일자, null);
  assert.equal(result.판시사항, null);
  assert.ok(result.warnings && result.warnings.length === 2);
});

test("mapNtsPrecedentDetail keeps real content when it is not a placeholder", () => {
  const actionData = {
    dcmDVO: {
      ntstDcmTtl: "제목",
      ntstDcmGistCntn: "요지",
      ntstDcmCntn: "실제 전문 텍스트",
      dsbdHpnnNo: "서울고등법원-2024-누-66886",
    },
    dcmRltnStttList: [],
  };

  const result = mapNtsPrecedentDetail(actionData, "619683", "200000000000020675");

  assert.equal(result.판례내용, "실제 전문 텍스트");
  assert.equal(result.참조조문, null);
  assert.ok(result.warnings && result.warnings.length === 1);
});

test("mapNtsPrecedentDetail extracts full text from dcmHwpEditorDVOList html entries when present", () => {
  const actionData = {
    dcmDVO: {
      ntstDcmTtl: "가지급금인정이자 제도와 지급이자손금불산입 제도는 별개",
      ntstDcmGistCntn: "이중과세로 볼 수 없음",
      ntstDcmCntn: "판결 내용은 붙임과 같습니다.",
      dsbdHpnnNo: "대법원-2025-두-34068",
    },
    dcmRltnStttList: [{ ntstTextNm: "법인세법 제19조의2" }],
    dcmHwpEditorDVOList: [
      { dcmFleSn: "2", dcmFleTy: "html", dcmFleByte: "<html><body>이유 부분입니다.</body></html>" },
      { dcmFleSn: "1", dcmFleTy: "html", dcmFleByte: "<html><body>사건 대법원2025두34068 주 문 상고를 기각한다.</body></html>" },
      { dcmFleSn: "0", dcmFleTy: "hwp", dcmFleByte: "" },
    ],
  };

  const result = mapNtsPrecedentDetail(actionData, "612611", "200000000000014819");

  assert.equal(
    result.판례내용,
    "사건 대법원2025두34068 주 문 상고를 기각한다.\n\n이유 부분입니다.",
  );
  assert.ok(result.warnings?.some((w) => w.includes("전문은 NTS 서버 변환 HTML")));
  assert.equal(result.warnings?.some((w) => w.includes("도달 불가")), false);
});

test("mapNtsPrecedentDetail falls back to the placeholder warning when dcmHwpEditorDVOList has no html content", () => {
  const actionData = {
    dcmDVO: {
      ntstDcmTtl: "제목",
      ntstDcmGistCntn: "요지",
      ntstDcmCntn: "판결 내용은 붙임과 같습니다.",
      dsbdHpnnNo: "대법원-2025-두-00000",
    },
    dcmRltnStttList: [],
    dcmHwpEditorDVOList: [{ dcmFleSn: "0", dcmFleTy: "hwp", dcmFleByte: "" }],
  };

  const result = mapNtsPrecedentDetail(actionData, "000000", "200000000000000000");

  assert.equal(result.판례내용, "요지");
  assert.ok(result.warnings && result.warnings.length === 2);
  assert.ok(result.warnings.some((w) => w.includes("도달 불가")));
});

test("relaxQuery drops the last whitespace-separated token", () => {
  assert.equal(relaxQuery("업무무관 가지급금 대표이사 소득처분"), "업무무관 가지급금 대표이사");
  assert.equal(relaxQuery("가지급금 대표이사"), "가지급금");
});

test("relaxQuery returns null when the query cannot be relaxed further", () => {
  assert.equal(relaxQuery("가지급금"), null);
  assert.equal(relaxQuery("   "), null);
});

// BACKLOG #5 실패 시나리오: "기업업무추진비 한도 손금불산입" 브리지 치환 후에도
// ("접대비 한도 손금불산입" 0건) 곧바로 히트하지 못하고, 마지막 토큰부터 두 단계 더
// 완화("접대비 한도" 0건 → "접대비" 히트)해야 도달하는 다단어 신용어 쿼리를 재현한다.
test("bridgeThenRelaxSearch progressively relaxes the bridged query until it hits", async () => {
  const query = "기업업무추진비 한도 손금불산입";
  const bridged = bridgeTerm(query);
  assert.ok(bridged);
  assert.equal(bridged?.replaced, "접대비 한도 손금불산입");

  const attempted: string[] = [];
  const fetchOnce = async (q: string) => {
    attempted.push(q);
    if (q === "접대비") return { items: [{ id: 1 }], total: 3 };
    return { items: [] as { id: number }[], total: 0 };
  };

  const result = await bridgeThenRelaxSearch(query, bridged!, fetchOnce);

  assert.deepEqual(attempted, ["접대비 한도", "접대비"]);
  assert.ok(result);
  assert.equal(result?.items.length, 1);
  assert.equal(result?.total, 3);
  assert.equal(
    result?.warning,
    "'기업업무추진비 한도 손금불산입' 0건 → 개정 전 용어 '접대비 한도 손금불산입'로 치환 후 '접대비'로 완화 재검색",
  );
});

test("bridgeThenRelaxSearch returns null when even full relaxation stays at zero hits", async () => {
  const query = "기업업무추진비 한도 손금불산입";
  const bridged = bridgeTerm(query);
  assert.ok(bridged);

  const fetchOnce = async () => ({ items: [] as unknown[], total: 0 });
  const result = await bridgeThenRelaxSearch(query, bridged!, fetchOnce);

  assert.equal(result, null);
});

test("bridgeThenRelaxSearch does not need to relax when the direct bridge term itself is a single token", async () => {
  const query = "지정기부금";
  const bridged = bridgeTerm(query);
  assert.ok(bridged);
  assert.equal(bridged?.replaced, "일반기부금");

  // 단일 토큰이면 relaxQuery가 더 완화할 게 없어 null을 반환한다 — 다단 완화 루프 자체가 돌지 않아야 한다.
  const fetchOnce = async () => ({ items: [] as unknown[], total: 0 });
  const result = await bridgeThenRelaxSearch(query, bridged!, fetchOnce);

  assert.equal(result, null);
});

test("countNameTokenMatches counts query tokens present in the law name", () => {
  assert.equal(countNameTokenMatches("부가가치세법 시행규칙", "부가가치세 매입세액 불공제"), 1);
  assert.equal(countNameTokenMatches("법인세법 시행령", "법인세법 시행령 접대비"), 2);
  assert.equal(countNameTokenMatches("예금자보호법", "가지급금 인정이자"), 0);
});

test("countNameTokenMatches ignores spacing and punctuation differences", () => {
  // 공백·조사 제거 후 부분 문자열로 판정하므로 "공정거래에관한"·"법률" 둘 다 잡힌다.
  assert.equal(countNameTokenMatches("독점규제 및 공정거래에 관한 법률", "공정거래에관한 법률"), 2);
  assert.equal(countNameTokenMatches("", "법인세법"), 0);
});

test("decodeHtmlEntities restores named, decimal and hex entities", () => {
  assert.equal(decodeHtmlEntities("주 문&nbsp;&nbsp;상고를 기각한다."), "주 문  상고를 기각한다.");
  assert.equal(decodeHtmlEntities("법인세법 제19조&amp;제20조"), "법인세법 제19조&제20조");
  assert.equal(decodeHtmlEntities("&#48277;&#51064;세법"), "법인세법");
  assert.equal(decodeHtmlEntities("&#xAC00;지급금"), "가지급금");
});

test("decodeHtmlEntities leaves unknown entities untouched", () => {
  assert.equal(decodeHtmlEntities("A &unknownentity; B"), "A &unknownentity; B");
  assert.equal(decodeHtmlEntities("100% 순수"), "100% 순수");
});

// 실표면 관측 재현: NTS 변환 HTML 전문에 &nbsp; 가 남아 인용문에 섞이던 결함.
test("mapNtsPrecedentDetail full text has no leftover HTML entities", () => {
  const actionData = {
    dcmDVO: {
      ntstDcmTtl: "제목",
      ntstDcmGistCntn: "요지",
      ntstDcmCntn: "판결 내용은 붙임과 같습니다.",
      dsbdHpnnNo: "대법원-2025-두-34068",
    },
    dcmRltnStttList: [],
    dcmHwpEditorDVOList: [
      { dcmFleSn: "1", dcmFleTy: "html", dcmFleByte: "<html><body>변론종결&nbsp;2025. 9. 25.&nbsp;&nbsp;주 문</body></html>" },
    ],
  };

  const result = mapNtsPrecedentDetail(actionData, "612611", "200000000000014819");

  assert.equal(result.판례내용, "변론종결 2025. 9. 25. 주 문");
  assert.equal(result.판례내용?.includes("&nbsp;"), false);
});

test("한국 자정에 현행 전문과 제목 신호를 갱신하고 지정 시행판은 유지한다", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-01-01T14:59:59Z") });
  let version = "이전";
  t.mock.method(axios, "get", async () => ({
    status: 200,
    data: { 법령: { 조문: { 조문단위: [{ 조문번호: "1", 조문내용: version, 조문제목: version }] } } },
  }));
  const provider = new LawGoProvider();
  const read = async () => {
    const current = await provider["fetchArticleRootCached"]("1", "ID");
    const signal = await provider["fetchArticlesForSignal"]("1");
    const past = await provider["fetchArticleRootCached"]("1", "ID", "20250101");
    return [extractArticles(current)[0].text, signal?.[0].title, extractArticles(past)[0].text];
  };
  assert.deepEqual(await read(), ["이전", "이전", "이전"]);
  version = "개정";
  assert.deepEqual(await read(), ["이전", "이전", "이전"]);
  t.mock.timers.tick(1000);
  assert.deepEqual(await read(), ["개정", "개정", "이전"]);
});
