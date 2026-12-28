/**
 * 법령 전문 응답을 조문 단위로 분해하고 캐시한다 (LB2 step-1).
 *
 * 배경: upstream 에 조문 단위 검색 타깃이 없다(2026-07-20 실측 — lawjosub·lsJo 등 전부 빈 응답).
 * 다만 `lawService.do?target=law&ID=…` 응답에는 조문 구조(조문단위→항→호→목)가 들어 있어
 * 조문 인덱스를 클라이언트에서 구성할 수 있다. 그러면 "어느 법 몇 조"에 답할 수 있고,
 * 법령명 문자열에 의존하지 않는 관련도 신호도 생긴다(기준선 관찰: 형사 recall@3 20% 의 원인은
 * "정당방위"가 '형법'이라는 이름과 한 글자도 공유하지 않는다는 것).
 */

export type IndexedArticle = {
  /** "28" · "839의2" 형태의 정규화 조문 번호 */
  article_no: string;
  /** "제28조" · "제839조의2" 표시형 */
  display: string;
  title: string | null;
  text: string;
};

const ARTICLE_NUMBER_KEYS = ["조문번호", "JO_NO", "article_no", "no"];
const ARTICLE_BRANCH_KEYS = ["조문가지번호", "JO_BRANCH", "branch_no", "가지번호"];
const ARTICLE_ENABLED_KEYS = ["조문여부", "조문여부YN", "JO_YN", "is_article"];

function asObject(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object") return value as Record<string, unknown>;
  return {};
}

function toArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (value == null) return [];
  return [value];
}

function pickString(obj: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return null;
}

/**
 * ASCII 박스 표의 한 줄인가. 표 줄은 **공백을 접으면 안 된다** — 칸 정렬이 곧 의미다.
 */
export function isTableSegment(value: string): boolean {
  return /[┌┬┐├┼┤└┴┘│─]/.test(value);
}

/**
 * 내용 필드를 **문자열 조각들로** 펼친다 (TV5).
 *
 * ⚠ 법제처는 `항내용`·`호내용`·`목내용` 을 **문자열로 줄 때도 있고 중첩 배열로 줄 때도 있다**:
 *
 * ```json
 * "항내용": [[ "①거주자의 종합소득에 대한 …", "<img src=…>", "┌────┬────┐", "│종합소득│세율│" ]]
 * ```
 *
 * 배열형은 표를 담은 조문에서 나온다. 그런데 `pickString` 은 문자열일 때만 값을 받으므로
 * 배열이면 `null` 을 돌려주고 **그 항의 본문이 통째로 사라졌다** — 표만이 아니라 텍스트 전부가.
 * 그래서 소득세법 제55조가 "다음의 세율을 적용하여"라고 해 놓고 정작 세율표가 없었다
 * (2026-07-22 실측, `research/2026-07-22-tv5-table-source-probe.md`).
 *
 * 조각을 **합치지 않고 배열로** 돌려주는 이유: 표 줄은 공백을 보존해야 하고 산문은 접어야 해서
 * 정리 규칙이 조각마다 다르다. 합쳐 버리면 그 구분이 사라진다.
 */
export function flattenContentSegments(value: unknown): string[] {
  if (typeof value === "string") return value.trim() ? [value] : [];
  if (typeof value === "number" && Number.isFinite(value)) return [String(value)];
  if (Array.isArray(value)) return value.flatMap((entry) => flattenContentSegments(entry));
  return [];
}

/** 조각 하나를 정리한다. 표 줄은 원문 그대로(재조판 금지), 산문만 공백을 접는다. */
export function cleanSegment(segment: string): string {
  const withoutTags = segment.replace(/<[^>]+>/g, " ");
  if (isTableSegment(withoutTags)) return withoutTags.replace(/\s+$/, "");
  return withoutTags.replace(/\s+/g, " ").trim();
}

/** 내용 필드를 정리된 여러 줄 텍스트로 만든다. 빈 조각·태그뿐인 조각은 사라진다. */
export function readContent(obj: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const segments = flattenContentSegments(obj[key]);
    if (segments.length === 0) continue;
    const text = segments.map(cleanSegment).filter(Boolean).join("\n");
    if (text.trim()) return text;
  }
  return null;
}

function stripTags(value: string): string {
  return value.replace(/<[^>]+>/g, " ");
}

/** 항 직속 목은 번호로 호를 추정하거나 정렬하지 않고 응답 순서대로 둔다. */
export function insertParagraphDetails(항Obj: Record<string, unknown>, parts: string[], beforeHo: number): void {
  const lines: string[] = [];
  for (const 목 of toArray(항Obj["목"] ?? 항Obj["mok"] ?? 항Obj["detail"])) {
    const obj = asObject(목);
    const text = readContent(obj, ["목내용", "MOK_CONTENT", "mok_content"]);
    if (!text) continue;
    const number = pickString(obj, ["목번호", "MOK_NO", "mok_no"]);
    const start = text.trimStart();
    const labeled = number && start.startsWith(number)
      && (/[.)]$/.test(number) || /^(?:$|[\s.)])/.test(start.slice(number.length)));
    if (number && !labeled && isTableSegment(text.split("\n", 1)[0])) {
      lines.push(number, text);
    } else {
      lines.push(number && !labeled ? `${number} ${text}` : text);
    }
  }
  if (!lines.length) return;
  // JSON에서 확인 가능한 호·목 묶음의 순서만 보존한다.
  const first = Object.keys(항Obj).find(key => ["호", "ho", "subitem", "목", "mok", "detail"].includes(key) && 항Obj[key] != null);
  const detailsFirst = first === "목" || first === "mok" || first === "detail";
  parts.splice(detailsFirst ? beforeHo : parts.length, 0, ...lines);
}

/** 조문 본문 = 조문내용 + 항/호/목 을 재귀로 이어붙인 텍스트. */
function collectArticleText(joObj: Record<string, unknown>): string {
  const parts: string[] = [];
  // `readContent` 는 배열형 내용을 잃지 않고, 표 줄은 원문 그대로 둔다 (TV5).
  const heading = readContent(joObj, ["조문내용", "JO_CONTENT", "content"]);
  if (heading) parts.push(heading);

  for (const 항 of toArray(joObj["항"] ?? joObj["para"] ?? joObj["paragraph"])) {
    const 항Obj = asObject(항);
    const 항내용 = readContent(항Obj, ["항내용", "PARA_CONTENT", "para_content"]);
    if (항내용) parts.push(항내용);

    const beforeHo = parts.length;
    for (const 호 of toArray(항Obj["호"] ?? 항Obj["ho"] ?? 항Obj["subitem"])) {
      const 호Obj = asObject(호);
      const 호내용 = readContent(호Obj, ["호내용", "HO_CONTENT", "ho_content"]);
      if (호내용) parts.push(호내용);

      for (const 목 of toArray(호Obj["목"] ?? 호Obj["mok"] ?? 호Obj["detail"])) {
        const 목내용 = readContent(asObject(목), ["목내용", "MOK_CONTENT", "mok_content"]);
        if (목내용) parts.push(목내용);
      }
    }
    insertParagraphDetails(항Obj, parts, beforeHo);
  }

  // ★ 여기서 `[ \t]+ → " "` 로 접지 않는다 — 접으면 표 칸 정렬이 무너진다.
  //   조각별 정리는 `cleanSegment` 가 이미 했다.
  return parts.join("\n");
}

function withoutArticleDetail(value: string): string {
  const compact = value.trim().replace(/\s*([제조의항호-])\s*/g, "$1");
  // 항·호의 첫 숫자는 조, 제 또는 공백 바로 뒤에만 온다. '의312항'은 쪼개지 않는다.
  return compact.replace(/(?:(?<=조)|제|\s+)(?:\d+항(?:제?\d+호)?|\d+호)$/, "");
}

export function normalizeArticleInput(value: string): string {
  return withoutArticleDetail(value).replace(/^제/, "").replace(/조[의-]/, "의").replace(/조$/, "");
}

/** 단건 조회와 인덱스가 조문번호와 별도 가지번호를 같은 기준으로 읽는다. */
export function parseArticleNumbers(value: string, fallbackBranch?: string | null) {
  const normalized = normalizeArticleInput(value);
  const match = normalized.match(/^(\d{4})(\d{2})$/) ?? normalized.match(/^(\d+)(?:[의-](\d+))?$/);
  if (!match) return null;

  const main = Number(match[1]);
  let branch = Number(match[2] ?? 0);
  if (fallbackBranch) {
    const digits = withoutArticleDetail(fallbackBranch).match(/^[의-]?(\d+)$/);
    if (!digits) return null;
    branch = Number(digits[1]);
  }
  if (!Number.isFinite(main) || main <= 0 || !Number.isFinite(branch) || branch < 0) return null;
  return { main, branch };
}

/**
 * 법령 상세 응답(root)을 조문 배열로 분해한다.
 * 조문 구조가 없는 응답(빈 법령·행정규칙형)은 빈 배열 — 예외를 던지지 않는다.
 */
export function extractArticles(root: Record<string, unknown>): IndexedArticle[] {
  const lawObj = asObject(root.법령 ?? root.law ?? root.Law ?? asObject(root.LawService).법령);
  const joContainer = asObject(lawObj.조문 ?? lawObj.jo ?? lawObj.article);
  const joList = toArray(joContainer.조문단위 ?? joContainer.unit ?? joContainer.items);

  const articles: IndexedArticle[] = [];
  for (const jo of joList) {
    const joObj = asObject(jo);
    // "조문" 만 취한다 — "전문"은 장·절 제목 등 비조문 행이다.
    const enabled = pickString(joObj, ARTICLE_ENABLED_KEYS);
    if (enabled && enabled !== "조문") continue;

    const rawNo = pickString(joObj, ARTICLE_NUMBER_KEYS);
    if (!rawNo) continue;
    const numbers = parseArticleNumbers(rawNo, pickString(joObj, ARTICLE_BRANCH_KEYS));
    if (!numbers) continue;
    const { main, branch } = numbers;

    const article_no = branch > 0 ? `${main}의${branch}` : `${main}`;
    const text = collectArticleText(joObj);
    if (!text) continue;

    articles.push({
      article_no,
      display: `제${article_no}조`.replace(/제(\d+)의(\d+)조/, "제$1조의$2"),
      title: pickString(joObj, ["조문제목", "JO_TITLE", "title"]),
      text,
    });
  }

  return articles;
}

/** 현행판은 한국 자정에 바뀐다. 조회 시작일로 저장해 자정을 넘긴 응답도 구분한다. */
export function currentArticleDay(): number {
  return Math.floor((Date.now() + 9 * 3_600_000) / 86_400_000);
}

/**
 * 법령 조문 배열의 LRU 캐시. 프로세스 생존 동안만 유지하며 영속 색인은 두지 않는다
 * (계획 결정: 영속 색인은 설치·갱신 부담을 만들어 "누구나 붙이는 MCP" 목표와 충돌).
 */
export class ArticleIndexCache {
  private readonly store = new Map<string, IndexedArticle[]>();

  constructor(private readonly maxEntries = 20) {}

  get(lawId: string): IndexedArticle[] | undefined {
    const key = `${currentArticleDay()}:${lawId}`;
    const hit = this.store.get(key);
    if (!hit) return undefined;
    // 최근 사용을 뒤로 보내 LRU 순서를 유지한다.
    this.store.delete(key);
    this.store.set(key, hit);
    return hit;
  }

  set(lawId: string, articles: IndexedArticle[], day = currentArticleDay()): void {
    const key = `${day}:${lawId}`;
    if (this.store.has(key)) this.store.delete(key);
    this.store.set(key, articles);
    while (this.store.size > this.maxEntries) {
      const oldest = this.store.keys().next().value;
      if (oldest === undefined) break;
      this.store.delete(oldest);
    }
  }

  get size(): number {
    return this.store.size;
  }

  has(lawId: string): boolean {
    return this.store.has(`${currentArticleDay()}:${lawId}`);
  }
}
