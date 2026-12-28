/**
 * 법원(法源) 공통 어댑터 (LB3 step-1).
 *
 * 법제처 DRF 는 타깃마다 검색 응답의 **컨테이너 키와 행 배열 키가 제각각**이다 — 규칙이 없다.
 * 2026-07-21 실 API 프로브 결과:
 *
 * | target  | 실제 법원        | 컨테이너      | 행 배열 키 |
 * |---------|------------------|---------------|------------|
 * | expc    | 법령해석례       | `Expc`        | `expc`     |
 * | detc    | 헌재결정례       | `DetcSearch`  | `Detc`     |
 * | decc    | 행정심판재결례   | `Decc`        | `decc`     |
 * | ordin   | 자치법규         | `OrdinSearch` | `law`  ←!! |
 * | lstrm   | 법령용어         | `LsTrmSearch` | `lstrm`    |
 *
 * 타깃명↔법원 대응은 **응답 필드로 확정**했다(plan 의 주의사항). `detc` 가 헌재결정례,
 * `decc` 가 행정심판재결례로 이름의 직관과 어긋나는데, 각각 응답에 `헌재결정례일련번호`/
 * `행정심판재결례일련번호` 가 있어 확정된다. `ordin` 은 행 키가 `law` 라 타깃명으로 추측하면 0건이 된다.
 *
 * 그래서 키는 **실측값을 선언하되, 어긋나면 형태(객체 배열)로 찾는 폴백**을 둔다 — upstream 이
 * 키를 바꿔도 조용히 0건이 되지 않게 하기 위함이다.
 */

export type SourceFieldSpec = {
  /** 표준화된 출력 필드명 */
  as: string;
  /** 응답 행에서 찾을 후보 키(앞에서부터) */
  from: string[];
};

export type SourceDescriptor = {
  /** DRF target 파라미터 */
  target: string;
  /** 사람이 읽는 법원명 */
  label: string;
  /** 실측된 컨테이너 키 */
  container: string;
  /** 실측된 행 배열 키 */
  rowKey: string;
  /** 단건 조회용 ID 로 쓸 행 필드(앞에서부터) */
  idKeys: string[];
  /** 결과 제목으로 쓸 행 필드(앞에서부터) */
  titleKeys: string[];
  /** 그 외 노출할 필드 */
  fields: SourceFieldSpec[];
  /** 본문(전문) 검색(search=2) 지원 여부 — 미지원이면 사다리에서 mode 2 를 쓰지 않는다 */
  supportsBodySearch: boolean;
  /** 단건 조회(lawService.do) 사양 */
  detail: SourceDetailSpec;
  /**
   * 전문 조회가 **upstream 에 없는** 자료원의 사유. 설정되면 `get_legal_source` 는 시도하지 않고
   * 즉시 사유와 대체 경로를 알린다 — 빈 응답을 "본문 없음"으로 흘리면 소비 LLM 이
   * "찾아봤지만 내용이 없다"로 오해한다. 실제로는 **여기서는 못 준다**가 맞다.
   */
  detailUnavailable?: string;
  /** 전문 대신 안내할 원문 링크 필드(있으면) */
  detailLinkKeys?: string[];
  /**
   * 이 자료원의 **구속력 등급** (TV2 step-3). 모든 법원(法源)이 같은 무게가 아니다 —
   * 이걸 안 밝히면 소비 LLM 이 예규를 법조문처럼 인용한다(F20 과 같은 부류의 함정).
   */
  authority: SourceAuthority;
};

/**
 * 구속력 등급. 도메인 리서치(`research/2026-07-21-tax-domain-tax-practice-sources.md` §1)가
 * 확인한 위계를 그대로 옮긴다.
 *
 * - `adjudication` — 재결·판정. 그 사건을 실제로 종결시킨 판단이다(심판례·위원회 판정).
 * - `reference_only` — 예규·해석례·통칙. **법원(法院)을 구속하지 않는 "자료"** 이고
 *   (대법원 1998.9.8 취지), 예규문 자체에 "사실관계가 다르면 답변이 달라질 수 있다"는
 *   면책 단서가 붙는다. 근거로 쓰려면 반드시 법령·판례로 되짚어야 한다.
 * - `constitutional` — 헌재결정. 위헌결정은 법률의 효력을 없앤다.
 * - `statute` — 자치법규처럼 그 자체가 법규인 것.
 * - `dictionary` — 용어 정의. 법적 판단의 근거가 아니다.
 *
 * ⚠ 판정이 애매하면 **보수적으로 `reference_only`** 로 둔다. "모르면 구속력 있다"로 새면
 * 그게 오답의 원천이다.
 */
export type SourceAuthority = {
  grade: "adjudication" | "reference_only" | "constitutional" | "statute" | "dictionary";
  /** 소비 LLM 이 읽을 한 줄 — 이 자료를 어떻게 써야 하는지 */
  note: string;
};

export type SourceDetailSpec = {
  /** 단건 조회 응답의 컨테이너 키 (검색 응답과 다르다) */
  container: string;
  /**
   * 문서를 지정하는 파라미터 이름. 타깃마다 다르고, **틀리면 조용히 다른 문서가 온다** —
   * `ordin` 은 `MST` 가 맞고 `ID` 로 부르면 전혀 다른 자치법규가 200 으로 돌아온다(2026-07-21 실측:
   * 가평군 조례를 요청했는데 창원시 하수도 조례가 왔다). 그래서 타깃별로 못 박는다.
   */
  idParam: "ID" | "MST" | "trmSeqs";
  fields: SourceFieldSpec[];
  /** 조문 배열을 가진 법원(자치법규)만 지정 */
  articlesPath?: { container: string; rowKey: string };
  /**
   * `{no, content}` 류 행 목록을 문자열 배열로 펴서 싣는 섹션 (M2 step-1 — 신구법 비교).
   * `OldAndNewService` 는 평평한 필드가 없고 `신조문목록.조문[]`·`구조문목록.조문[]` 만 있다 —
   * 기존 fields/articlesPath 로는 전부 null 이 되어 상세가 통째로 NOT_FOUND 로 새는 구조다.
   */
  listSections?: Array<{ as: string; container: string; rowKey: string }>;
};

export const SOURCE_DESCRIPTORS: Record<string, SourceDescriptor> = {
  expc: {
    target: "expc",
    label: "법령해석례",
    container: "Expc",
    rowKey: "expc",
    idKeys: ["법령해석례일련번호"],
    titleKeys: ["안건명"],
    authority: {
      grade: "reference_only",
      note: "법제처 법령해석례는 행정해석이다. 법원을 구속하지 않으므로 근거로 쓰려면 법령·판례로 되짚어야 한다.",
    },
    fields: [
      { as: "안건번호", from: ["안건번호"] },
      { as: "회신기관명", from: ["회신기관명"] },
      { as: "질의기관명", from: ["질의기관명"] },
      { as: "회신일자", from: ["회신일자"] },
    ],
    supportsBodySearch: true,
    detail: {
      container: "ExpcService",
      idParam: "ID",
      fields: [
        { as: "안건명", from: ["안건명"] },
        { as: "안건번호", from: ["안건번호"] },
        { as: "해석기관명", from: ["해석기관명"] },
        { as: "질의기관명", from: ["질의기관명"] },
        { as: "해석일자", from: ["해석일자"] },
        { as: "질의요지", from: ["질의요지"] },
        { as: "회답", from: ["회답"] },
        { as: "이유", from: ["이유"] },
      ],
    },
  },
  detc: {
    target: "detc",
    label: "헌재결정례",
    container: "DetcSearch",
    rowKey: "Detc",
    idKeys: ["헌재결정례일련번호"],
    titleKeys: ["사건명"],
    authority: {
      grade: "constitutional",
      note: "헌법재판소 결정이다. 위헌결정은 법률의 효력을 상실시킨다.",
    },
    fields: [
      { as: "사건번호", from: ["사건번호"] },
      { as: "종국일자", from: ["종국일자"] },
    ],
    supportsBodySearch: true,
    detail: {
      container: "DetcService",
      idParam: "ID",
      fields: [
        { as: "사건명", from: ["사건명"] },
        { as: "사건번호", from: ["사건번호"] },
        { as: "사건종류명", from: ["사건종류명"] },
        { as: "종국일자", from: ["종국일자"] },
        { as: "판시사항", from: ["판시사항"] },
        { as: "결정요지", from: ["결정요지"] },
        { as: "심판대상조문", from: ["심판대상조문"] },
        { as: "참조조문", from: ["참조조문"] },
        { as: "참조판례", from: ["참조판례"] },
        { as: "전문", from: ["전문"] },
      ],
    },
  },
  decc: {
    target: "decc",
    label: "행정심판재결례",
    container: "Decc",
    rowKey: "decc",
    idKeys: ["행정심판재결례일련번호"],
    titleKeys: ["사건명"],
    authority: {
      grade: "adjudication",
      note: "행정심판 재결이다. 그 사건을 종결시킨 판단이며 같은 쟁점의 선례로 참고한다.",
    },
    fields: [
      { as: "사건번호", from: ["사건번호"] },
      { as: "재결청", from: ["재결청"] },
      { as: "처분청", from: ["처분청"] },
      { as: "의결일자", from: ["의결일자"] },
      { as: "재결구분명", from: ["재결구분명"] },
    ],
    supportsBodySearch: true,
    detail: {
      // 단건 조회 컨테이너가 판례와 같은 `PrecService` 다(검색은 `Decc`). 검색 응답의
      // `행정심판재결례일련번호` 가 단건 응답에서는 `행정심판례일련번호` 로 이름이 또 다르다.
      container: "PrecService",
      idParam: "ID",
      fields: [
        { as: "사건명", from: ["사건명"] },
        { as: "사건번호", from: ["사건번호"] },
        { as: "재결청", from: ["재결청"] },
        { as: "처분청", from: ["처분청"] },
        { as: "의결일자", from: ["의결일자"] },
        { as: "처분일자", from: ["처분일자"] },
        { as: "재결례유형명", from: ["재결례유형명"] },
        { as: "청구취지", from: ["청구취지"] },
        { as: "주문", from: ["주문"] },
        { as: "재결요지", from: ["재결요지"] },
        { as: "이유", from: ["이유"] },
      ],
    },
  },
  ordin: {
    target: "ordin",
    label: "자치법규",
    container: "OrdinSearch",
    // 행 키가 타깃명이 아니라 `law` 다 — 이름으로 추측하면 조용히 0건이 된다(실측).
    rowKey: "law",
    idKeys: ["자치법규일련번호", "자치법규ID"],
    titleKeys: ["자치법규명"],
    authority: {
      grade: "statute",
      note: "자치법규(조례·규칙)는 그 지자체 관할에서 효력을 갖는 법규다.",
    },
    fields: [
      { as: "지자체기관명", from: ["지자체기관명"] },
      { as: "자치법규종류", from: ["자치법규종류"] },
      { as: "공포일자", from: ["공포일자"] },
      { as: "시행일자", from: ["시행일자"] },
      { as: "제개정구분명", from: ["제개정구분명"] },
    ],
    supportsBodySearch: true,
    detail: {
      container: "LawService",
      // `ID` 가 아니라 `MST`(=검색이 준 자치법규일련번호). `ID` 로 부르면 다른 조례가 온다.
      idParam: "MST",
      fields: [
        { as: "자치법규명", from: ["자치법규명"] },
        { as: "지자체기관명", from: ["지자체기관명"] },
        { as: "자치법규종류", from: ["자치법규종류"] },
        { as: "공포일자", from: ["공포일자"] },
        { as: "시행일자", from: ["시행일자"] },
        { as: "제개정정보", from: ["제개정정보", "제개정구분명"] },
        { as: "담당부서명", from: ["담당부서명"] },
      ],
      // 자치법규 조문은 법령의 `조문.조문단위` 가 아니라 `조문.조` 다(실측).
      articlesPath: { container: "조문", rowKey: "조" },
    },
  },
  lstrm: {
    target: "lstrm",
    label: "법령용어",
    container: "LsTrmSearch",
    rowKey: "lstrm",
    idKeys: ["법령용어ID"],
    titleKeys: ["법령용어명"],
    authority: {
      grade: "dictionary",
      note: "법령에 정의된 용어의 뜻이다. 법적 판단의 근거가 아니라 말의 뜻이다.",
    },
    fields: [{ as: "법령종류코드", from: ["법령종류코드"] }],
    supportsBodySearch: false,
    detail: {
      container: "LsTrmService",
      // 용어는 ID 가 아니라 `trmSeqs` 로 조회한다.
      idParam: "trmSeqs",
      fields: [
        { as: "법령용어명", from: ["법령용어명_한글", "법령용어명"] },
        { as: "법령용어명_한자", from: ["법령용어명_한자"] },
        { as: "법령용어정의", from: ["법령용어정의"] },
        { as: "법령용어코드명", from: ["법령용어코드명"] },
        { as: "출처", from: ["출처"] },
      ],
    },
  },
};

/**
 * 위원회 결정문 9종 (UD3 step-1).
 *
 * LB3 의 법원 5종은 타깃마다 키가 제각각이라 하나하나 못 박아야 했다. 위원회 계열은 **규칙이
 * 일정하다** — 2026-07-21 실측으로 9종 전부 확인:
 *   컨테이너 = 타깃명 첫 글자 대문자(`nlrc` → `Nlrc`) · 행 키 = 타깃명 · 단건 컨테이너 = `<컨테이너>Service`
 *   단건 조회 파라미터 = `ID`(= 검색이 준 `결정문일련번호`)
 *
 * 그래서 규칙을 팩토리로 쓴다. 다른 점은 **행마다 어떤 필드를 들고 있느냐**뿐이라 그것만 인자로 받는다.
 *
 * 조회 파라미터 실패 모드도 확인했다: `nlrc` 에 `MST` 나 없는 번호를 주면
 * `{"Law":"일치하는 결정문이 없습니다..."}` 가 온다 — **`ordin` 처럼 조용히 다른 문서를 주지 않는다.**
 * 그래도 파라미터는 못 박는다(upstream 이 언제 바뀔지 모르고, LB3 사고가 그렇게 났다).
 */
function committee(
  target: string,
  label: string,
  container: string,
  titleKeys: string[],
  searchFields: string[],
  detailFields: string[],
  idKeys: string[] = ["결정문일련번호"],
  authority?: SourceAuthority,
): SourceDescriptor {
  return {
    target,
    label,
    container,
    rowKey: target,
    idKeys,
    titleKeys,
    authority: authority ?? {
      grade: "adjudication",
      note: `${label}은(는) 그 사건을 실제로 종결시킨 판단이다. 법원 판례와는 별개 계통이며 같은 쟁점의 선례로 쓴다.`,
    },
    fields: searchFields.map((name) => ({ as: name, from: [name] })),
    supportsBodySearch: true,
    detail: {
      container: `${container}Service`,
      idParam: "ID",
      fields: detailFields.map((name) => ({ as: name, from: [name] })),
    },
  };
}

/**
 * 이 horizon 이 흡수하는 위원회 9종. 조사에서 응답을 확인한 것만 담았고, 실제 노출은
 * step-3 기여도 게이트가 정한다(대표 쿼리에 못 닿는 자료원은 뺀다).
 *
 * `nlrc` 노동위원회 39,363건이 이 묶음의 핵심이다 — 우리 골든셋에서 노동 도메인이 계속 최저였는데,
 * 부당해고·구제신청 실무는 법원 판례가 아니라 여기서 다뤄진다. 자료원 자체가 없었다.
 */
export const COMMITTEE_DESCRIPTORS: Record<string, SourceDescriptor> = {
  nlrc: committee(
    "nlrc", "노동위원회 판정", "Nlrc",
    ["제목"],
    ["사건번호", "등록일"],
    ["사건번호", "제목", "담당부서", "기관명", "등록일", "판정사항", "판정요지", "판정결과", "내용"],
  ),
  ppc: committee(
    "ppc", "개인정보보호위원회 결정", "Ppc",
    ["안건명"],
    ["의안번호", "의결일", "결정구분", "회의종류"],
    // 단건 응답이 `의결서` 아래로 한 겹 들어간다 — extractDetail 이 한 단계는 내려가 찾는다.
    ["안건번호", "의결연월일", "회의종류", "결정요지", "주문", "이유", "배경"],
  ),
  nhrck: committee(
    "nhrck", "국가인권위원회 결정", "Nhrck",
    ["사건명"],
    ["사건번호", "위원회명", "의결일자"],
    ["사건명", "의결일자", "분류명", "피해자", "피신청인", "주문", "결정요지", "판단요지", "이유"],
  ),
  sfc: committee(
    "sfc", "증권선물위원회 의결", "Sfc",
    ["안건명"],
    ["의결번호", "기관명"],
    ["안건명", "의결번호", "기관명", "조치대상자의인적사항", "조치내용", "조치이유"],
  ),
  kcc: committee(
    "kcc", "방송통신위원회 의결", "Kcc",
    ["안건명"],
    ["안건번호", "의결일자"],
    ["안건명", "안건번호", "사건번호", "기관명", "의결일자", "피심인", "주문", "이유"],
  ),
  ecc: committee(
    "ecc", "중앙환경분쟁조정위원회 재정", "Ecc",
    ["사건명"],
    ["의결번호"],
    ["사건명", "의결번호", "피신청인", "사건의개요", "당사자주장", "분쟁의경과", "사실조사결과", "평가의견", "주문", "이유"],
  ),
  oclt: committee(
    "oclt", "중앙토지수용위원회 재결", "Oclt",
    ["제목"],
    [],
    ["제목", "판단"],
  ),
  ftc: committee(
    "ftc", "공정거래위원회 의결", "Ftc",
    ["사건명"],
    ["사건번호", "결정번호", "결정일자", "문서유형", "회의종류"],
    ["사건명", "결정번호", "문서유형", "회의종류", "의결일자", "심의정보", "신청취지", "주문", "결정요지", "이유"],
  ),
  baiPvcs: committee(
    "baiPvcs", "감사원 사전컨설팅 의견서", "BaiPvcs",
    ["의견서명"],
    ["접수번호", "신청기관명", "회신일자"],
    ["의견서명", "접수번호", "신청기관명", "회답일자", "개요", "판단기준", "검토결과", "종합의견", "요지"],
    // 이 타깃만 일련번호 필드명이 다르다.
    ["감사원사전컨설팅일련번호"],
    {
      grade: "reference_only",
      note: "감사원 사전컨설팅 의견서는 신청기관에 회신한 참고자료다. 심사청구 결정례로 인용하지 말 것.",
    },
  ),
};

// LB3 법원 5종 + UD3 위원회 9종. 실제 노출 목록은 `src/index.ts` 의 enum 이 정한다.
Object.assign(SOURCE_DESCRIPTORS, COMMITTEE_DESCRIPTORS);

/**
 * 특별행정심판 재결례 3종 (TV2 step-1) — **조세심판원이 이 묶음의 핵심이다.**
 * "가산세" 4,688건 · "1세대 1주택" 3,885건. 세법 실무에서 다투는 곳은 법원이 아니라 여기다.
 *
 * ⚠ **`committee()` 헬퍼를 쓸 수 없다.** 헬퍼는 `container = 첫 글자 대문자(target)` ·
 * `rowKey = target` 을 가정하는데, 이 3종은 그 규칙이 깨진다:
 *   target `ttSpecialDecc` → 컨테이너 **`Decc`** · 행 키 **`decc`** (target 과 무관)
 * 그래서 명시 descriptor 로 둔다. 헬퍼로 바꾸면 조용히 0건이 된다.
 *
 * ⚠ **target 이름의 어순이 공식 문서와 반대다.** 문서는 `specialDeccTt` 로 적었는데 그 이름은
 * 빈 응답이고, 실제로 응답하는 것은 `ttSpecialDecc`(기관약어 + 서비스명)다. 2026-07-21 실측 —
 * `research/2026-07-21-tax-vertical-upstream-probe.md` §1. **문서를 보고 되돌리지 말 것.**
 *
 * ⚠ **`type=HTML` 폴백을 쓰면 안 된다.** IB1b 에서 NTS 판례에 HTML 폴백을 붙인 선례가 있어
 * 재사용하기 쉬운데, 여기서 HTML 은 본문 없는 JS 로더 셸(1,973B)이다. JSON 만 쓴다.
 *
 * ⚠ **ID 는 행의 `id` 가 아니다.** `id` 는 행 번호(1,2,3…)이고 단건 조회 ID 는
 * `특별행정심판재결례일련번호` 다. `ID=1` 로 부르면 무관한 문서가 200 으로 돌아온다(실측 사고).
 */
function specialDecc(
  target: string,
  label: string,
  detailFields: string[],
): SourceDescriptor {
  return {
    target,
    label,
    // 3종 모두 같은 컨테이너를 쓴다 — target 에서 유도되지 않는다.
    container: "Decc",
    rowKey: "decc",
    // 행 번호 `id` 를 절대 넣지 않는다.
    idKeys: ["특별행정심판재결례일련번호"],
    titleKeys: ["사건명"],
    authority: {
      grade: "adjudication",
      note: `${label}은(는) 그 사건을 종결시킨 재결이다. 조세 분쟁은 법원에 가기 전에 여기서 결정되는 경우가 많다.`,
    },
    fields: [
      { as: "청구번호", from: ["청구번호"] },
      { as: "재결청", from: ["재결청"] },
      { as: "의결일자", from: ["의결일자"] },
      { as: "재결구분명", from: ["재결구분명"] },
      { as: "데이터기준일시", from: ["데이터기준일시"] },
    ],
    supportsBodySearch: true,
    detail: {
      container: "SpecialDeccService",
      idParam: "ID",
      fields: detailFields.map((name) => ({ as: name, from: [name] })),
    },
  };
}

export const SPECIAL_DECC_DESCRIPTORS: Record<string, SourceDescriptor> = {
  // 조세심판원 — 세법 vertical 의 핵심 자료원.
  ttDecc: specialDecc("ttSpecialDecc", "조세심판원 결정례", [
    "재결청", "청구취지", "참조결정", "재결요지", "이유",
  ]),
  // 같은 어댑터라 추가 비용이 거의 0 이라 함께 담는다(감사원 심사청구 79 · 소청 201).
  acrDecc: specialDecc("acrSpecialDecc", "감사원 심사청구 결정례", [
    "재결청", "청구취지", "참조결정", "재결요지", "이유",
  ]),
  adapDecc: specialDecc("adapSpecialDecc", "소청심사 결정례", [
    "재결청", "청구취지", "참조결정", "재결요지", "이유",
  ]),
  // `kmstSpecialDecc`(해양안전심판원)은 프로브에서 0건이라 담지 않는다.
};

Object.assign(SOURCE_DESCRIPTORS, SPECIAL_DECC_DESCRIPTORS);

/**
 * 중앙부처 1차 법령해석(예규) 2종 (TV2 step-2) — **국세청 예규가 핵심이다.**
 * "가산세" 1,938건. 세무 실무자가 인용하는 안건번호 체계(`기준-2023-법규법인-0191`)가 그대로 온다.
 *
 * ⚠ **여기도 어순이다.** 공식 문서의 `cgmExpc` + 부처코드 형태는 전부 빈 응답이고
 * (`cgmExpc1220000`·`cgmExpc1210000`·`cgmExpc1051000` 실측), 응답하는 것은 `ntsCgmExpc`
 * (기관약어 + 서비스명)다. 조세심판원과 같은 규칙이다.
 *
 * ⚠ **전문 조회가 없다.** 2026-07-21 실측: `lawService.do?target=ntsCgmExpc&ID=…` 는 HTML 을
 * 반환하고, `expc` 로 같은 ID 를 부르면 "일치하는 법령해석례가 없습니다"가 온다. 검색 메타데이터
 * (안건명·안건번호·해석일자)와 **원문 링크**(`taxlaw.nts.go.kr`)까지가 upstream 이 주는 전부다.
 *
 * ⚠ **`display=1` 이면 행이 배열이 아니라 단건 객체로 온다**(실측). UD3 이 위원회 9종에서
 * 고친 것과 같은 결함이며 `toRowArray` 가 흡수한다.
 */
function cgmExpc(target: string, label: string): SourceDescriptor {
  return {
    target,
    label,
    container: "CgmExpc",
    rowKey: "cgmExpc",
    idKeys: ["법령해석일련번호"],
    titleKeys: ["안건명"],
    // 예규는 법이 아니다. 이 등급을 빼면 소비 LLM 이 예규를 조문처럼 인용한다(프리모템 ③).
    authority: {
      grade: "reference_only",
      note:
        `${label}은(는) 법령이 아니라 과세관청의 해석이다. 법원을 구속하지 않고, 예규문 자체에 `
        + "\"사실관계가 다르면 답변이 달라질 수 있다\"는 단서가 붙는다. 근거로 인용하지 말고 "
        + "법령·판례·심판례로 되짚어야 한다. (세법해석 사전답변은 예외적으로 과세관청을 구속하나 "
        + "이 목록에서는 구분되지 않으므로 보수적으로 참고자료로 취급한다.)",
    },
    fields: [
      { as: "안건번호", from: ["안건번호"] },
      { as: "해석기관명", from: ["해석기관명"] },
      { as: "질의기관명", from: ["질의기관명"] },
      { as: "해석일자", from: ["해석일자"] },
      { as: "원문링크", from: ["법령해석상세링크"] },
      { as: "데이터기준일시", from: ["데이터기준일시"] },
    ],
    supportsBodySearch: true,
    // 전문 조회 자체가 없으므로 아래 detail 은 쓰이지 않는다(detailUnavailable 이 먼저 걸린다).
    detail: {
      container: "CgmExpcService",
      idParam: "ID",
      fields: [{ as: "안건명", from: ["안건명"] }],
    },
    detailUnavailable:
      "이 자료원은 법제처 API 에 전문 조회가 없다(2026-07-21 실측 — HTML 반환). "
      + "전문을 보려면 검색 결과의 `원문링크`(국세법령정보시스템 URL)를 **그대로 source_id 로** "
      + "get_legal_source 에 넘겨라 — NTS 문서 API 로 전문을 가져온다(M2 step-3). "
      + "법령해석일련번호로는 전문에 도달할 수 없다(일련번호→NTS 문서 ID 매핑이 upstream 에 없다).",
    detailLinkKeys: ["법령해석상세링크"],
  };
}

export const CGM_EXPC_DESCRIPTORS: Record<string, SourceDescriptor> = {
  ntsExpc: cgmExpc("ntsCgmExpc", "국세청 법령해석(예규)"),
  moefExpc: cgmExpc("moefCgmExpc", "기획재정부 법령해석(예규)"),
  // `molabCgmExpc`(고용노동부)는 프로브에서 빈 응답이라 담지 않는다.
};

Object.assign(SOURCE_DESCRIPTORS, CGM_EXPC_DESCRIPTORS);

/**
 * 법령계 자료원 3종 (M2 step-1 — 세법 완성 연쇄). 처분표 ADR 0003 의 "연결 대상" 행.
 * 실측: `research/2026-07-31-m1-상류프로브.md` §2·§8 + M2 사전 프로브(scratchpad probe5·6).
 *
 * ⚠ **`trty` 검색 행 키는 소문자 target 과 다르게 대문자 `Trty` 다** (`TrtySearch.Trty` 실측).
 * ⚠ **`trty` 전문 컨테이너는 양자조약 기준 `BothTrtyService`** — 전문이 `조약내용.조약내용` 로
 *   한 단계 중첩이라 extractDetail 의 nested lookup 이 흡수한다. 다자조약 표본은 세무 질의에서
 *   확보하지 못했다(이중과세 계열 20행 전원 양자) — 다자 전문 컨테이너가 다르면 NOT_FOUND 로
 *   떨어지며, 표본 확보 시 확장한다.
 * ⚠ **`oldAndNew` 전문은 `MST` 로 부른다** — 검색 행의 `신구법일련번호`가 그 값이다.
 * ⚠ **`licbyl` 전문은 upstream 에 JSON 이 없다**(HTML 뷰어 셸 3,153B 실측) — 메타+파일 링크까지만
 *   싣는다(M2 plan 결정 로그 D2: HWP/PDF 본문 파싱은 이 연쇄 범위 밖).
 */
export const STATUTE_ANNEX_DESCRIPTORS: Record<string, SourceDescriptor> = {
  trty: {
    target: "trty",
    label: "조약(조세조약 포함)",
    container: "TrtySearch",
    rowKey: "Trty",
    idKeys: ["조약일련번호"],
    titleKeys: ["조약명"],
    authority: {
      grade: "statute",
      note:
        "조약은 헌법 제6조 제1항에 따라 국내법과 같은 효력을 가진다. 국제거래·비거주자 과세는 "
        + "조세조약이 국내 세법에 우선 적용될 수 있으므로 국내법 조문만으로 결론짓지 말 것.",
    },
    fields: [
      { as: "조약구분명", from: ["조약구분명"] },
      { as: "조약번호", from: ["조약번호"] },
      { as: "서명일자", from: ["서명일자"] },
      { as: "발효일자", from: ["발효일자"] },
      { as: "관보게제일자", from: ["관보게제일자"] },
    ],
    // 본문(search=2) 지원 미확인 — 켰다가 조용히 0건이 되는 쪽이 더 나쁘다. 이름 매칭 사다리만 탄다.
    supportsBodySearch: false,
    detail: {
      container: "BothTrtyService",
      idParam: "ID",
      fields: [
        { as: "조약명", from: ["조약명"] },
        { as: "조약내용", from: ["조약내용"] },
        { as: "발효일자", from: ["발효일자"] },
      ],
    },
  },
  oldAndNew: {
    target: "oldAndNew",
    label: "신구법 비교",
    container: "OldAndNewLawSearch",
    rowKey: "oldAndNew",
    idKeys: ["신구법일련번호"],
    titleKeys: ["신구법명"],
    authority: {
      grade: "reference_only",
      note:
        "신구법 비교는 개정 전후 대조 자료다. 조문을 인용할 때는 반드시 get_law_article 로 "
        + "현행 또는 귀속연도 시점(as_of)의 본문을 확정하라 — 세법은 연말 개정이 매년 있다.",
    },
    fields: [
      { as: "현행연혁코드", from: ["현행연혁코드"] },
      { as: "법령구분명", from: ["법령구분명"] },
      { as: "시행일자", from: ["시행일자"] },
      { as: "공포일자", from: ["공포일자"] },
      { as: "제개정구분명", from: ["제개정구분명"] },
      { as: "소관부처명", from: ["소관부처명"] },
    ],
    supportsBodySearch: false,
    detail: {
      container: "OldAndNewService",
      idParam: "MST",
      fields: [],
      listSections: [
        { as: "신조문목록", container: "신조문목록", rowKey: "조문" },
        { as: "구조문목록", container: "구조문목록", rowKey: "조문" },
      ],
    },
  },
  licbyl: {
    target: "licbyl",
    label: "법령 별표·서식",
    container: "licBylSearch",
    rowKey: "licbyl",
    idKeys: ["별표일련번호"],
    titleKeys: ["별표명"],
    authority: {
      grade: "statute",
      note:
        "별표·서식은 법령의 일부다(세율표·기준표가 여기 실린다). 본문은 파일로만 제공되므로 "
        + "구체 수치를 인용하려면 파일 원문을 확인해야 한다.",
    },
    fields: [
      { as: "관련법령명", from: ["관련법령명"] },
      { as: "관련법령ID", from: ["관련법령ID"] },
      { as: "별표종류", from: ["별표종류"] },
      { as: "별표번호", from: ["별표번호"] },
      { as: "공포일자", from: ["공포일자"] },
      { as: "별표서식PDF파일링크", from: ["별표서식PDF파일링크"] },
      { as: "별표서식파일링크", from: ["별표서식파일링크"] },
    ],
    supportsBodySearch: false,
    detail: {
      container: "licBylService",
      idParam: "ID",
      fields: [{ as: "별표명", from: ["별표명"] }],
    },
    detailUnavailable:
      "별표·서식 본문은 HWP/PDF 파일로만 제공된다(2026-07-31 실측 — lawService 는 HTML 뷰어 셸). "
      + "검색 결과의 `별표서식PDF파일링크`(www.law.go.kr 붙여서 사용)로 원문링크를 열어야 한다.",
    detailLinkKeys: ["별표서식PDF파일링크", "별표서식파일링크"],
  },
};

Object.assign(SOURCE_DESCRIPTORS, STATUTE_ANNEX_DESCRIPTORS);

export type SourceItem = {
  source_id: string;
  title: string | null;
  [key: string]: string | null;
};

function asObject(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function pickString(obj: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return null;
}

function isObjectArray(value: unknown): value is Record<string, unknown>[] {
  return (
    Array.isArray(value)
    && value.length > 0
    && value.every((entry) => entry !== null && typeof entry === "object" && !Array.isArray(entry))
  );
}

/**
 * 결과가 **1건이면 배열이 아니라 객체로 온다** — DRF 전반의 특성이다(2026-07-21 실측:
 * `nlrc`·`expc` 를 `display=1` 로 부르면 행이 단일 객체, `display=2` 면 배열).
 *
 * 이걸 놓치면 `limit: 1` 로 부른 모든 법원이 조용히 **0건**이 된다 — LB3 이후 실제로 그랬다.
 * 검색이 실패한 게 아니라 우리가 못 읽은 것이라 경고조차 뜨지 않았다.
 */
function isRowSource(value: unknown): boolean {
  if (isObjectArray(value)) return true;
  return Object.keys(asObject(value)).length > 0;
}

function toRowArray(value: unknown): Record<string, unknown>[] {
  const list = Array.isArray(value) ? value : [value];
  return list.map(asObject).filter((row) => Object.keys(row).length > 0);
}

export type ExtractedRows = {
  rows: Record<string, unknown>[];
  total: number;
  /** 선언된 키가 아니라 형태 폴백으로 찾았을 때의 경고 */
  warnings: string[];
};

/**
 * 검색 응답에서 행 배열과 총건수를 뽑는다.
 *
 * 1) 선언된 컨테이너·행 키 → 2) 컨테이너 안의 "객체 배열인 값" → 3) 최상위의 임의 컨테이너 순으로
 * 내려가며 찾는다. 어떤 단계로도 못 찾으면 **예외 대신 0건 + 경고**다 — upstream 스키마 변경이
 * 도구 크래시가 되면 안 되고, 조용한 0건이 되어서도 안 된다.
 */
export function extractRows(root: unknown, descriptor: SourceDescriptor): ExtractedRows {
  const rootObj = asObject(root);
  const warnings: string[] = [];

  const containers: Array<[string, Record<string, unknown>]> = [];
  const declared = asObject(rootObj[descriptor.container]);
  if (Object.keys(declared).length > 0) {
    containers.push([descriptor.container, declared]);
  }
  for (const key of Object.keys(rootObj)) {
    if (key === descriptor.container) continue;
    const candidate = asObject(rootObj[key]);
    if (Object.keys(candidate).length > 0) containers.push([key, candidate]);
  }

  for (const [containerKey, container] of containers) {
    let rowKey: string | null = null;
    if (isRowSource(container[descriptor.rowKey])) {
      rowKey = descriptor.rowKey;
    } else {
      rowKey = Object.keys(container).find((key) => isRowSource(container[key])) ?? null;
    }
    if (!rowKey) continue;

    if (containerKey !== descriptor.container || rowKey !== descriptor.rowKey) {
      warnings.push(
        `${descriptor.label}(${descriptor.target}) 응답 구조가 실측값과 다르다 — `
        + `선언 ${descriptor.container}.${descriptor.rowKey} 대신 ${containerKey}.${rowKey} 로 읽었다.`,
      );
    }

    const rows = toRowArray(container[rowKey]);
    const totalRaw = pickString(container, ["totalCnt", "TotalCnt"]);
    const total = totalRaw ? Number(totalRaw) : rows.length;
    return { rows, total: Number.isFinite(total) ? total : rows.length, warnings };
  }

  // 정상적인 0건(totalCnt=0)과 구조 미상을 구분한다.
  const zeroContainer = containers.find(([, container]) => pickString(container, ["totalCnt", "TotalCnt"]) !== null);
  if (!zeroContainer && containers.length > 0) {
    warnings.push(
      `${descriptor.label}(${descriptor.target}) 응답에서 결과 배열을 찾지 못했다 — 0건으로 처리한다.`,
    );
  }
  return { rows: [], total: 0, warnings };
}

/** 행 하나를 표준 항목으로 변환한다. */
export function mapRow(
  row: Record<string, unknown>,
  descriptor: SourceDescriptor,
  index: number,
): SourceItem {
  const item: SourceItem = {
    source_id: pickString(row, descriptor.idKeys) ?? `unknown-${index + 1}`,
    title: pickString(row, descriptor.titleKeys),
  };
  for (const field of descriptor.fields) {
    item[field.as] = pickString(row, field.from);
  }
  return item;
}

export type SourceDetail = {
  source_id: string;
  source: string;
  /** 자치법규처럼 조문을 가진 법원만 채워진다 */
  articles?: Array<{ 조문번호: string | null; 조제목: string | null; 조내용: string | null }>;
  [key: string]: unknown;
};

/**
 * 단건 조회 응답을 표준 상세로 바꾼다. 찾지 못하면 null(→ 도구가 NOT_FOUND 로 응답).
 *
 * 필드는 컨테이너 직속 → **한 단계 아래 중첩 객체** 순으로 찾는다. 자치법규가 기본정보를
 * `LawService.자치법규기본정보` 안에 넣기 때문이다(다른 법원은 평평하다).
 */
export function extractDetail(
  root: unknown,
  descriptor: SourceDescriptor,
  sourceId: string,
  decode: (value: string) => string = (value) => value,
): SourceDetail | null {
  const rootObj = asObject(root);
  const container = asObject(rootObj[descriptor.detail.container]);
  if (Object.keys(container).length === 0) return null;

  const nested = Object.values(container).map((value) => asObject(value));
  const lookup = (keys: string[]): string | null => {
    const direct = pickString(container, keys);
    if (direct !== null) return direct;
    for (const child of nested) {
      const found = pickString(child, keys);
      if (found !== null) return found;
    }
    return null;
  };

  const detail: SourceDetail = { source_id: sourceId, source: descriptor.label };
  let hasAnyField = false;
  for (const field of descriptor.detail.fields) {
    const value = lookup(field.from);
    if (value !== null) hasAnyField = true;
    detail[field.as] = value === null ? null : decode(value);
  }
  for (const section of descriptor.detail.listSections ?? []) {
    const sectionContainer = asObject(container[section.container]);
    const rows = toRowArray(sectionContainer[section.rowKey]);
    const lines = rows
      .map((row) => pickString(row, ["content", "조내용", "내용"]))
      .filter((line): line is string => line !== null)
      .map((line) => decode(line));
    if (lines.length > 0) hasAnyField = true;
    detail[section.as] = lines;
  }
  if (!hasAnyField) return null;

  const articlesPath = descriptor.detail.articlesPath;
  if (articlesPath) {
    const articleContainer = asObject(container[articlesPath.container]);
    const rows = articleContainer[articlesPath.rowKey];
    // 조문이 1건이면 배열이 아니라 객체로 온다(DRF 공통 습성).
    const list = isObjectArray(rows) ? rows : Object.keys(asObject(rows)).length > 0 ? [asObject(rows)] : [];
    detail.articles = list
      .filter((row) => Object.keys(row).length > 0)
      .map((row) => ({
        // 자치법규의 조문번호는 문자열이 아니라 배열이다(["000100","000100"]) — 실측.
        조문번호: Array.isArray(row.조문번호)
          ? (pickString({ v: row.조문번호[0] }, ["v"]))
          : pickString(row, ["조문번호"]),
        조제목: pickString(row, ["조제목"]),
        조내용: (() => {
          const text = pickString(row, ["조내용"]);
          return text === null ? null : decode(text);
        })(),
      }));
  }

  return detail;
}

export type LadderResult<T> = {
  items: T[];
  total: number;
  /**
   * 그 조회 자체가 만들어 낸 경고(예: 후보 풀 절단). 사다리는 **결과를 채택한 단계의 것만**
   * 실어 보낸다 — 버려진 단계의 경고를 실으면 사용자가 안 받은 목록을 설명하게 된다.
   */
  warnings?: string[];
};

/**
 * 검색 폴백 사다리 (이름 매칭 → 본문검색 → 완화 → 용어 브리지 → 브리지+완화).
 *
 * `searchLaw`/`searchAdminRules` 에 각각 복제돼 있던 사다리를 파라미터화한 것이다 — ib3 에서
 * 행정규칙만 사다리가 2칸이라 다단어 쿼리가 구제 없이 0건으로 끝난 비대칭 결함(#6)이 났었다.
 * 신규 법원도 같은 사다리를 타게 해 그 비대칭이 재발하지 않게 한다.
 *
 * `supportsBodySearch: false` 인 타깃은 mode 2 를 아예 쓰지 않고 같은 순서를 mode 1 로 탄다.
 */
export async function searchWithLadder<T, B extends { replaced: string }>(
  query: string,
  fetchOnce: (query: string, mode?: 1 | 2) => Promise<LadderResult<T>>,
  options: {
    /** 이름 매칭 0건 후 본문검색으로 넘어갈 때 붙일 경고 */
    primaryZeroWarning: string;
    /** 본문검색 결과에 항상 붙일 "관련도 정렬 아님" 경고 */
    bodySearchWarning: string;
    supportsBodySearch: boolean;
    relaxQuery: (query: string) => string | null;
    bridgeTerm: (query: string) => B | null;
    formatBridgeWarning: (bridged: B, query: string) => string;
    bridgeThenRelaxSearch: (
      query: string,
      bridged: B,
      fetchOnce: (query: string) => Promise<LadderResult<T>>,
    ) => Promise<(LadderResult<T> & { warning: string }) | null>;
  },
): Promise<{ query: string; total: number; items: T[]; warnings: string[] }> {
  const fallbackMode: 1 | 2 | undefined = options.supportsBodySearch ? 2 : undefined;
  // 본문검색 미지원 타깃에서는 "관련도 정렬 아님" 경고가 해당 없다.
  const bodyWarnings = options.supportsBodySearch ? [options.bodySearchWarning] : [];

  const primary = await fetchOnce(query);
  if (primary.items.length > 0) {
    return { query, total: primary.total, items: primary.items, warnings: [...(primary.warnings ?? [])] };
  }

  if (options.supportsBodySearch) {
    const bodySearch = await fetchOnce(query, 2);
    if (bodySearch.items.length > 0) {
      return {
        query,
        total: bodySearch.total,
        items: bodySearch.items,
        warnings: [options.primaryZeroWarning, ...bodyWarnings, ...(bodySearch.warnings ?? [])],
      };
    }
  }

  const relaxed = options.relaxQuery(query);
  if (relaxed) {
    const relaxedSearch = await fetchOnce(relaxed, fallbackMode);
    if (relaxedSearch.items.length > 0) {
      return {
        query,
        total: relaxedSearch.total,
        items: relaxedSearch.items,
        warnings: [
          `원 쿼리 0건 → '${relaxed}'로 재검색(본문 검색).`,
          ...bodyWarnings,
          ...(relaxedSearch.warnings ?? []),
        ],
      };
    }
  }

  const bridged = options.bridgeTerm(query);
  if (bridged) {
    const bridgeSearch = await fetchOnce(bridged.replaced, fallbackMode);
    if (bridgeSearch.items.length > 0) {
      return {
        query,
        total: bridgeSearch.total,
        items: bridgeSearch.items,
        warnings: [
          options.formatBridgeWarning(bridged, query),
          ...bodyWarnings,
          ...(bridgeSearch.warnings ?? []),
        ],
      };
    }

    const bridgeRelax = await options.bridgeThenRelaxSearch(query, bridged, (q) =>
      fetchOnce(q, fallbackMode),
    );
    if (bridgeRelax) {
      return {
        query,
        total: bridgeRelax.total,
        items: bridgeRelax.items,
        warnings: [bridgeRelax.warning, ...bodyWarnings, ...(bridgeRelax.warnings ?? [])],
      };
    }
  }

  return { query, total: 0, items: [], warnings: [] };
}
