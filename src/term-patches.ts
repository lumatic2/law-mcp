import axios from "axios";
import { evaluateLegalRuleIssues } from "./legal-rules.js";
import { getProfileRules } from "./legal-rules.js";
import { NIKL_API_KEY, NIKL_BASE_URL } from "./config.js";
import type { SuggestTermPatchesResult } from "./types.js";

export interface CustomReplacement {
  bad: string;
  good: string;
  reason: string;
}

export interface SuggestedPatch {
  before: string;
  after: string;
  reason: string;
  source: "rules" | "dictionary";
}

const TERM_BOUNDARY_CLASS = "가-힣A-Za-z0-9_";
const KOREAN_PARTICLE_PATTERN = [
  "은", "는", "이", "가", "을", "를", "과", "와",
  "으로는", "으로도", "으로", "로는", "로도", "로",
  "의", "에는", "에도", "에서는", "에서도", "에서",
  "에게는", "에게도", "에게서", "에게",
  "께서는", "께서", "께",
  "도", "만",
  "부터는", "부터도", "부터",
  "까지는", "까지도", "까지",
  "마다", "처럼", "보다", "이라도", "라도", "이나", "나",
  "조차", "마저", "뿐", "밖에",
  "한테는", "한테도", "한테서", "한테",
].join("|");

interface NiklSearchRow {
  word?: string;
}

interface NiklResponse {
  channel?: {
    item?: NiklSearchRow | NiklSearchRow[];
  };
}

function uniqueTerms(terms: string[]): string[] {
  return [...new Set(terms.map((term) => term.trim()).filter(Boolean))];
}

function tokenizeText(text: string): string[] {
  const tokens = text.match(/[가-힣A-Za-z0-9]{2,}/g) ?? [];
  return uniqueTerms(tokens);
}

function hasBatchim(char: string): boolean {
  const code = char.charCodeAt(0);
  if (code < 0xac00 || code > 0xd7a3) return false;
  return (code - 0xac00) % 28 !== 0;
}

function hasRieulBatchim(char: string): boolean {
  const code = char.charCodeAt(0);
  if (code < 0xac00 || code > 0xd7a3) return false;
  return (code - 0xac00) % 28 === 8;
}

function pickParticle(lastChar: string, particle: string): string {
  const batchim = hasBatchim(lastChar);
  switch (particle) {
    case "은":
    case "는":
      return batchim ? "은" : "는";
    case "이":
    case "가":
      return batchim ? "이" : "가";
    case "을":
    case "를":
      return batchim ? "을" : "를";
    case "과":
    case "와":
      return batchim ? "과" : "와";
    case "으로":
    case "로":
      if (!batchim || hasRieulBatchim(lastChar)) return "로";
      return "으로";
    default:
      return particle;
  }
}

async function findDictionarySuggestion(term: string): Promise<string | null> {
  if (!NIKL_API_KEY) return null;

  const { data } = await axios.get<NiklResponse>(`${NIKL_BASE_URL}/search.do`, {
    params: {
      key: NIKL_API_KEY,
      q: term,
      req_type: "json",
      method: "include",
      num: 10,
      start: 1,
    },
    timeout: 15_000,
  });

  const raw = data.channel?.item;
  const rows = Array.isArray(raw) ? raw : (raw ? [raw] : []);
  const first = rows[0]?.word?.trim();
  if (!first) return null;
  if (first === term) return null;
  return first;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function termPattern(term: string): string {
  // 제12조 의2·제12조-2도 가지조문이다. 탐지와 치환에서 같은 경계를 쓴다.
  return escapeRegExp(term) + (/\d\s*조$/.test(term) ? "(?!\\s*[의-]\\s*\\d)" : "");
}

function* replaceWholeTerm(text: string, before: string, after: string) {
  const pattern = new RegExp(
    `(^|[^${TERM_BOUNDARY_CLASS}])${termPattern(before)}`
    + `(?=$|[^${TERM_BOUNDARY_CLASS}]|${KOREAN_PARTICLE_PATTERN})`
    + "(?:(은|는|이|가|을|를|과|와|으로|로)(?![가-힣]))?",
    "g",
  );
  const lastChar = after.slice(-1);
  for (const match of text.matchAll(pattern)) {
    const start = match.index + match[1].length;
    const particle = match[2] ?? "";
    const suffix = /[가-힣]/.test(lastChar) ? pickParticle(lastChar, particle) : particle;
    yield { start, end: start + before.length + particle.length, value: after + suffix };
  }
}

export async function suggestTermPatches(params: {
  text?: string;
  terms?: string[];
  profile: "legal" | "tax";
  customReplacements?: CustomReplacement[];
  includeDictionary?: boolean;
}): Promise<SuggestTermPatchesResult> {
  const {
    text = "",
    terms = [],
    profile,
    customReplacements = [],
    includeDictionary = true,
  } = params;

  const baseTerms = terms.length > 0 ? uniqueTerms(terms) : tokenizeText(text);
  const patches: SuggestedPatch[] = [];
  const notes: string[] = [];

  const ruleIssues = evaluateLegalRuleIssues(baseTerms, profile, customReplacements);
  for (const issue of ruleIssues) {
    // 원문에서 잘린 토큰은 가지번호까지 확인한다. 직접 입력한 terms는 그대로 검사한다.
    if (!terms.length && !new RegExp(termPattern(issue.term)).test(text)) continue;
    patches.push({
      before: issue.term,
      after: issue.suggested,
      reason: issue.reason,
      source: "rules",
    });
  }

  // Text-level detection: catch inflected surface forms like "절세팁에서는".
  const allRules = [...getProfileRules(profile), ...customReplacements];
  if (text) {
    for (const rule of allRules) {
      if (!rule.bad) continue;
      if (new RegExp(termPattern(rule.bad)).test(text)) {
        patches.push({
          before: rule.bad,
          after: rule.good,
          reason: rule.reason,
          source: "rules",
        });
      }
    }
  }

  if (includeDictionary) {
    const dictionaryTerms = uniqueTerms(terms);
    if (dictionaryTerms.length === 0) {
      notes.push("terms 미지정으로 사전 기반 제안은 생략했습니다. 필요 시 terms를 함께 전달하세요.");
    }
    if (!NIKL_API_KEY) {
      notes.push("NIKL_API_KEY가 없어 사전 기반 제안은 건너뛰었습니다.");
    } else {
      const dictionarySuggestions = await Promise.all(
        dictionaryTerms.map(async (term) => {
          if (patches.some((patch) => patch.before === term)) return null;
          const suggested = await findDictionarySuggestion(term);
          if (!suggested) return null;
          return {
            before: term,
            after: suggested,
            reason: "사전 include 검색의 대표 표제어와 다릅니다.",
            source: "dictionary" as const,
          };
        }),
      );

      for (const patch of dictionarySuggestions) {
        if (!patch) continue;
        patches.push(patch);
      }
    }
  }

  // Deduplicate by (before, after)
  const dedup = new Map<string, SuggestedPatch>();
  for (const patch of patches) {
    dedup.set(`${patch.before}__${patch.after}`, patch);
  }

  const finalPatches = [...dedup.values()];
  let patchedText: string | undefined;
  let appliedPatchCount: number | undefined;

  if (params.text !== undefined) {
    // 원문에서 긴 용어부터 조사까지 자리를 정한다. 바뀐 문구는 다시 검사하지 않는다.
    const ordered = [...finalPatches].sort((a, b) => b.before.length - a.before.length);
    const edits: { start: number; end: number; value: string }[] = [];
    const taken = new Uint8Array(text.length);
    let count = 0;
    for (const patch of ordered) {
      if (!patch.before || patch.before === patch.after) continue;
      const previous = edits.length;
      for (const edit of replaceWholeTerm(text, patch.before, patch.after)) {
        if (taken.subarray(edit.start, edit.end).includes(1)) continue;
        taken.fill(1, edit.start, edit.end);
        edits.push(edit);
      }
      if (edits.length > previous) count += 1;
    }
    let cursor = 0;
    patchedText = "";
    for (const edit of edits.sort((a, b) => a.start - b.start)) {
      patchedText += text.slice(cursor, edit.start) + edit.value;
      cursor = edit.end;
    }
    patchedText += text.slice(cursor);
    appliedPatchCount = count;
  }

  return {
    terms: baseTerms,
    patches: finalPatches,
    notes,
    warnings: notes,
    patched_text: patchedText,
    applied_patch_count: appliedPatchCount,
  };
}
