import assert from "node:assert/strict";
import test from "node:test";
import { suggestTermPatches } from "../src/term-patches.js";

test("suggestTermPatches returns patched_text with particle polishing", async () => {
  const result = await suggestTermPatches({
    text: "세금폭탄을 줄이는 절세팁",
    profile: "tax",
    includeDictionary: false,
  });

  assert.ok(result.patched_text);
  assert.match(result.patched_text ?? "", /세부담 증가를/);
  assert.ok((result.applied_patch_count ?? 0) >= 1);
});

test("치환이 없으면 조사처럼 끝나는 낱말과 공백까지 원문 그대로 둔다", async () => {
  for (const text of [
    "제2조(국세의 부과) 세금을 부과한다.\r\n  국가·부과·효과·평가·증가·토지 ",
    "국가·부과·효과·평가·증가·토지",
    "",
  ]) {
    const result = await suggestTermPatches({ text, profile: "legal", includeDictionary: false });
    assert.equal(result.applied_patch_count, 0);
    assert.equal(result.patched_text, text);
  }
});

test("치환한 자리의 조사만 새 낱말의 받침에 맞춘다", async () => {
  const result = await suggestTermPatches({
    text: "국가·부과·효과·평가·증가·토지. 세금폭탄을 세금폭탄은 세금폭탄이 세금폭탄과 세금폭탄으로. 세금폭탄.",
    profile: "tax",
    includeDictionary: false,
  });
  assert.equal(result.patched_text,
    "국가·부과·효과·평가·증가·토지. 세부담 증가를 세부담 증가는 세부담 증가가 세부담 증가와 세부담 증가로. 세부담 증가.");
});

test("받침이 생길 때도 조사를 맞추고 ㄹ 뒤에는 로를 쓴다", async () => {
  const result = await suggestTermPatches({
    text: "토지를 토지는 토지가 토지와 토지로. 자료로. 토지이다.",
    profile: "legal",
    includeDictionary: false,
    customReplacements: [
      { bad: "토지", good: "재산", reason: "용어 변경" },
      { bad: "자료", good: "문서철", reason: "용어 변경" },
    ],
  });
  assert.equal(result.patched_text, "재산을 재산은 재산이 재산과 재산으로. 문서철로. 재산이다.");
});

test("조사를 보정한 결과에 다른 규칙을 다시 적용하지 않는다", async () => {
  const result = await suggestTermPatches({
    text: "사업용부동산을 매각하고 토지를 취득했다.",
    profile: "legal",
    includeDictionary: false,
    customReplacements: [
      { bad: "사업용부동산", good: "토지", reason: "용어 변경" },
      { bad: "토지를", good: "임야를", reason: "용어 변경" },
    ],
  });
  assert.equal(result.patched_text, "토지를 매각하고 임야를 취득했다.");
  assert.equal(result.applied_patch_count, 2);
});

test("공백이나 하이픈으로 나뉜 가지조문도 본조로 탐지하거나 치환하지 않는다", async () => {
  const text = "제12조 의2, 제12조의 2, 제12조-2, 제12조 - 2";
  const customReplacements = [{ bad: "제12조", good: "제13조", reason: "본조 번호 정정" }];
  const result = await suggestTermPatches({ text, profile: "legal", includeDictionary: false, customReplacements });
  assert.deepEqual(result.patches, []);
  assert.equal(result.applied_patch_count, 0);
  assert.equal(result.patched_text, text);
});

test("숫자와 조 사이를 띄운 본조 규칙도 가지조문은 건드리지 않는다", async () => {
  const text = "제 12 조의 2(특례), 제 12 조의2, 제 12 조-2와 제 12 조(정의)";
  const customReplacements = [{ bad: "제 12 조", good: "제 13 조", reason: "본조 번호 정정" }];
  const result = await suggestTermPatches({ text, profile: "legal", includeDictionary: false, customReplacements });
  assert.equal(result.patched_text, "제 12 조의 2(특례), 제 12 조의2, 제 12 조-2와 제 13 조(정의)");
});

test("가지조문만 있으면 본조 교정안을 찾거나 적용하지 않는다", async () => {
  const text = "제59조의4에 따른다.";
  const result = await suggestTermPatches({
    text,
    profile: "legal",
    includeDictionary: false,
    customReplacements: [{ bad: "제59조", good: "제60조", reason: "본조 번호 정정" }],
  });
  assert.deepEqual(result.patches, []);
  assert.equal(result.applied_patch_count, 0);
  assert.equal(result.patched_text, text);
});

test("본조의 조사 '의'는 허용하되 가지조문의 '의2'는 보존한다", async () => {
  const result = await suggestTermPatches({
    text: "제12조의2, 제12조 의2, 제12조의 2, 제12조-2, 제12조의 규정과 제12조.",
    profile: "legal",
    includeDictionary: false,
    customReplacements: [{ bad: "제12조", good: "제13조", reason: "본조 번호 정정" }],
  });
  assert.equal(result.patched_text, "제12조의2, 제12조 의2, 제12조의 2, 제12조-2, 제13조의 규정과 제13조.");
  assert.equal(result.applied_patch_count, 1);
});
