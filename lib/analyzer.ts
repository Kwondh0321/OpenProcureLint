export type FindingCategory =
  | 'named-product'
  | 'supplier-gate'
  | 'ecosystem-coupling'
  | 'proprietary-format'
  | 'license-coupling'
  | 'mitigation';

export type RiskLevel = 'critical' | 'high' | 'medium' | 'low';

export interface Finding {
  id: string;
  category: FindingCategory;
  categoryLabel: string;
  title: string;
  term: string;
  snippet: string;
  page?: number;
  occurrences: number;
  impact: number;
  explanation: string;
  alternatives: string[];
}

export interface AnalysisResult {
  score: number;
  level: RiskLevel;
  levelLabel: string;
  confidence: number;
  textLength: number;
  findingCount: number;
  positiveSignals: number;
  mitigationCount: number;
  findings: Finding[];
  topTerms: string[];
  summary: string;
  methodology: string;
}

interface Rule {
  id: string;
  category: Exclude<FindingCategory, 'mitigation'>;
  categoryLabel: string;
  title: string;
  pattern: RegExp;
  impact: number;
  repeatBonus?: number;
  explanation: string;
  alternatives: string[];
}

interface MitigationRule {
  id: string;
  title: string;
  pattern: RegExp;
  impact: number;
  explanation: string;
}

const RULES: Rule[] = [
  {
    id: 'vmware-stack',
    category: 'named-product',
    categoryLabel: '특정 제품',
    title: 'VMware 제품군 지정',
    pattern: /VMware\s*(?:vSphere|Cloud Foundation|ESXi|vCenter|Horizon)?|vMotion|Storage\s+vMotion/giu,
    impact: 28,
    repeatBonus: 4,
    explanation: '특정 가상화 제품군과 전용 관리·이관 기능을 직접 지정하면 다른 하이퍼바이저의 참여 비용이 커집니다.',
    alternatives: ['KVM/QEMU + Proxmox VE', 'OpenStack', 'Apache CloudStack'],
  },
  {
    id: 'cadence-platform',
    category: 'named-product',
    categoryLabel: '특정 제품',
    title: 'Cadence 설계 플랫폼 지정',
    pattern: /Cadence(?:\s+University\s+Program)?|Virtuoso(?:\s+\w+){0,4}|Spectre(?:\s+\w+){0,4}/giu,
    impact: 34,
    repeatBonus: 5,
    explanation: '제품군과 세부 모듈까지 고정되어 교육·설계 데이터와 운영 절차가 단일 공급자 생태계에 묶일 수 있습니다.',
    alternatives: ['KLayout', 'Xschem + ngspice', 'OpenROAD (디지털 플로우)'],
  },
  {
    id: 'oracle-stack',
    category: 'named-product',
    categoryLabel: '특정 제품',
    title: 'Oracle 제품군 지정',
    pattern: /Oracle\s*(?:Database|RAC|Real Application Clusters|WebLogic|Coherence|ZFS|KVM)?/giu,
    impact: 23,
    repeatBonus: 4,
    explanation: 'DBMS·WAS·스토리지 계층의 Oracle 제품 지정은 라이선스와 마이그레이션 비용을 동시에 높일 수 있습니다.',
    alternatives: ['PostgreSQL', 'MariaDB', 'WildFly/Quarkus'],
  },
  {
    id: 'microsoft-stack',
    category: 'named-product',
    categoryLabel: '특정 제품',
    title: 'Microsoft 서버 스택 지정',
    pattern: /Microsoft\s+Windows\s+Server|Windows\s+Server\s*20\d{2}|SQL\s+Server\s*20\d{2}|Active\s+Directory|Hyper-V/giu,
    impact: 20,
    repeatBonus: 3,
    explanation: '운영체제·DB·디렉터리 서비스를 하나의 상용 생태계로 고정할 가능성이 있습니다.',
    alternatives: ['Linux LTS', 'PostgreSQL', 'FreeIPA/Samba AD'],
  },
  {
    id: 'redhat-subscription',
    category: 'named-product',
    categoryLabel: '특정 제품',
    title: 'Red Hat 배포판 지정',
    pattern: /Red\s*Hat\s+Enterprise\s+Linux|\bRHEL\s*[78]?(?:\.\d+)?/giu,
    impact: 13,
    repeatBonus: 2,
    explanation: '리눅스 요구를 기능이나 지원 수준이 아니라 특정 배포판으로 한정하고 있습니다.',
    alternatives: ['Rocky Linux', 'AlmaLinux', 'Ubuntu LTS', '동등 지원수준 배포판 허용'],
  },
  {
    id: 'hardware-coupling',
    category: 'ecosystem-coupling',
    categoryLabel: '기존 환경 결합',
    title: '특정 하드웨어 생태계 결합',
    pattern: /HPE\s+SimpliVity|IBM\s+(?:FlashSystem|E950|S922|E870|X\d{4})|Hitachi\s+VSP|NetApp/giu,
    impact: 16,
    repeatBonus: 3,
    explanation: '특정 장비 또는 어플라이언스와의 결합 조건이 소프트웨어 대체 가능성을 좁힐 수 있습니다.',
    alternatives: ['표준 API·프로토콜 기준 명시', '동등 성능 장비 허용', '호환성 검증 절차 공개'],
  },
  {
    id: 'korean-security-products',
    category: 'named-product',
    categoryLabel: '특정 제품',
    title: '상용 보안 제품명 지정',
    pattern: /알약(?:\s*(?:서버|내PC지키미|PMS)?\s*\d+(?:\.\d+)?)?|HIWARE\s+PSM|iGRIFFIN|SolidStep|Zenius-SMS|V3\s+Net|KSignSecureDB|Chakra\s+Max|DB\s+SAFER|MagicLine4Web/giu,
    impact: 29,
    repeatBonus: 4,
    explanation: '기능·성능 대신 제품명과 버전을 직접 지정해 대체 제품의 입찰 참여를 제한할 수 있습니다.',
    alternatives: ['요구 기능 중심 규격', 'CC·GS 등 검증 기준 + 동등제품 허용', '공개 비교시험 절차'],
  },
  {
    id: 'other-commercial-products',
    category: 'named-product',
    categoryLabel: '특정 제품',
    title: '상용 솔루션명 지정',
    pattern: /Ontune|Polestar|OZ\s+Report|eXPortal|eXSignOn|eXbuilder5|SensMail\s+Cloud|IpMentor|TA-PRS/giu,
    impact: 21,
    repeatBonus: 3,
    explanation: '다수 상용 솔루션을 제품명 기준으로 나열해 후속 유지관리와 연계 개발이 기존 공급망에 의존할 수 있습니다.',
    alternatives: ['기능·SLA 중심 사양', '표준 API 제공 의무', '데이터 이관·종료 지원 조건'],
  },
  {
    id: 'supplier-certification',
    category: 'supplier-gate',
    categoryLabel: '공급자 제한',
    title: '제조사·총판 확약서 요구',
    pattern: /(?:제조사|총판|공급사).{0,32}(?:기술지원|정품공급|제품공급|물품공급).{0,10}확약서|Manufacture(?:r)?['’]?s\s+Certification/giu,
    impact: 18,
    repeatBonus: 2,
    explanation: '제조사 또는 총판이 발급하는 확약서는 독립 유지보수 사업자와 신규 공급자의 참여 장벽이 될 수 있습니다.',
    alternatives: ['객관적 기술인력·SLA 증빙', '제조사와 무관한 역량 인증', '에스크로·전환지원 계획'],
  },
  {
    id: 'authorized-partner',
    category: 'supplier-gate',
    categoryLabel: '공급자 제한',
    title: '공식 파트너·리셀러 자격 요구',
    pattern: /공식\s*(?:리셀러|파트너)|(?:IBM|Cisco|Oracle|VMware).{0,14}(?:Partner|파트너)|제조사가\s+인정하는\s+기술력/giu,
    impact: 15,
    repeatBonus: 2,
    explanation: '특정 공급자의 파트너 지위가 입찰 또는 수행 조건이 되면 경쟁 가능한 사업자 수가 줄어듭니다.',
    alternatives: ['동등 경력·자격 인정', '공개된 기술시험', '복수 공급채널 허용'],
  },
  {
    id: 'incumbent-compatibility',
    category: 'ecosystem-coupling',
    categoryLabel: '기존 환경 결합',
    title: '기존 제품과의 직접 호환 강제',
    pattern: /기\s*운영\s*중인.{0,45}(?:통합관리|호환|연계)|(?:VMware|HPE).{0,30}Compatibility\s+Guide|(?:HPE|VMware).{0,30}(?:인증|호환성)|기존.{0,30}(?:제품|솔루션).{0,20}(?:호환|연계)/giu,
    impact: 18,
    repeatBonus: 3,
    explanation: '기존 제품의 전용 호환 목록이나 관리도구 연결을 필수화하면 신규 대안이 구조적으로 불리합니다.',
    alternatives: ['표준 인터페이스로 호환성 정의', 'PoC 기반 동등성 검증', '마이그레이션 비용 별도 평가'],
  },
  {
    id: 'license-metric',
    category: 'license-coupling',
    categoryLabel: '라이선스 결합',
    title: '공급자 고유 라이선스 단위 요구',
    pattern: /(?:Core|User|Node)\s+License|License\s+Pack|\d+년\s*(?:구독|라이선스)|Time\s+Based\s+License|CAL\s*(?:포함|:)/giu,
    impact: 11,
    repeatBonus: 2,
    explanation: '코어·노드·사용자 단위의 특정 라이선스 구조를 규격으로 고정하면 장기 비용과 전환 제약이 커질 수 있습니다.',
    alternatives: ['총소유비용(TCO) 비교', '이용량 기반 중립적 지표', '종료·이관 비용 의무 공개'],
  },
  {
    id: 'proprietary-submission',
    category: 'proprietary-format',
    categoryLabel: '폐쇄형 포맷',
    title: '제출 문서 포맷 제한',
    pattern: /(?:USB에\s*저장하여\s*)?PDF로\s*제출|HWP(?:X)?\s*(?:파일|형식|포맷)(?:로)?\s*제출|한글\s*(?:파일|문서)로\s*제출/giu,
    impact: 7,
    repeatBonus: 1,
    explanation: '단일 파일 형식만 허용하면 접근성·재사용성과 도구 선택권이 줄어들 수 있습니다.',
    alternatives: ['PDF/A + ODF 병행', 'OOXML/ODF 중 선택 허용', '기계판독 가능한 텍스트 첨부'],
  },
];

const MITIGATIONS: MitigationRule[] = [
  {
    id: 'explicit-alternative',
    title: '대체 제품 명시 허용',
    pattern: /대체\s*제품으로\s*제안\s*가능|동등\s*(?:또는)?\s*그\s*이상의?\s*(?:제품|규격)|동등\s*이상의?\s*제품/giu,
    impact: -18,
    explanation: '동등 제품이나 대체 제품의 제안을 명시적으로 허용합니다.',
  },
  {
    id: 'broad-interoperability',
    title: '복수 플랫폼 상호운용성',
    pattern: /VMware,?\s*Nutanix,?\s*Hyper-V,?\s*Proxmox|Oracle,?\s*DB2,?\s*Tibero,?\s*MySQL|다양한\s*(?:국내외\s*)?(?:DBMS|운영체제|플랫폼)/giu,
    impact: -12,
    explanation: '복수 플랫폼과의 상호운용성을 요구해 단일 공급자 종속을 일부 완화합니다.',
  },
  {
    id: 'open-standards',
    title: '개방형 표준·오픈소스 우선',
    pattern: /개방형\s*표준|오픈\s*스탠다드|오픈소스|공개\s*API|ODF|OpenDocument/giu,
    impact: -15,
    explanation: '개방형 표준 또는 오픈소스 대안을 명시합니다.',
  },
];

const CATEGORY_ORDER: FindingCategory[] = [
  'named-product',
  'ecosystem-coupling',
  'supplier-gate',
  'license-coupling',
  'proprietary-format',
  'mitigation',
];

function normalizeText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[\u00a0\u2000-\u200b\u202f\u205f\u3000]/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n');
}

function getSnippet(text: string, index: number, matchLength: number): string {
  const left = Math.max(0, index - 90);
  const right = Math.min(text.length, index + matchLength + 140);
  let snippet = text.slice(left, right).replace(/\s+/g, ' ').trim();
  if (left > 0) snippet = `…${snippet}`;
  if (right < text.length) snippet = `${snippet}…`;
  return snippet;
}

function getPage(text: string, index: number): number | undefined {
  const pages = text.slice(0, index).split('\f').length;
  return pages > 1 || text.includes('\f') ? pages : undefined;
}

function collectMatches(text: string, pattern: RegExp): RegExpExecArray[] {
  const copy = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`);
  const matches: RegExpExecArray[] = [];
  let match: RegExpExecArray | null;
  while ((match = copy.exec(text)) && matches.length < 30) {
    matches.push(match);
    if (match[0].length === 0) copy.lastIndex += 1;
  }
  return matches;
}

function riskLevel(score: number): Pick<AnalysisResult, 'level' | 'levelLabel'> {
  if (score >= 85) return { level: 'critical', levelLabel: '매우 높은 위험' };
  if (score >= 65) return { level: 'high', levelLabel: '높은 위험' };
  if (score >= 40) return { level: 'medium', levelLabel: '주의 필요' };
  return { level: 'low', levelLabel: '낮은 위험' };
}

export function analyzeText(rawText: string): AnalysisResult {
  const text = normalizeText(rawText);
  const compactLength = text.replace(/\s/g, '').length;
  if (compactLength < 40) {
    throw new Error('분석할 수 있는 텍스트가 너무 적습니다. 스캔 PDF라면 OCR 처리가 필요합니다.');
  }

  const maintenanceMentions = collectMatches(text, /유지\s*(?:관리|보수)/giu).length;
  const isMaintenanceInventory = maintenanceMentions >= 6;
  const findings: Finding[] = [];

  for (const rule of RULES) {
    const matches = collectMatches(text, rule.pattern);
    if (!matches.length) continue;

    const first = matches[0];
    const snippet = getSnippet(text, first.index, first[0].length);
    const isBroadSupportList =
      rule.category === 'named-product' &&
      /다양한|지원/.test(snippet) &&
      (snippet.match(/Oracle|MySQL|PostgreSQL|Tibero|VMware|Nutanix|Hyper-V|Proxmox/gi)?.length ?? 0) >= 4;
    const inventoryDiscount =
      isMaintenanceInventory && rule.category === 'named-product' ? 0.58 : 1;
    const supportListDiscount = isBroadSupportList ? 0.18 : 1;
    const repeatBonus = Math.min(Math.max(matches.length - 1, 0), 3) * (rule.repeatBonus ?? 0);
    const impact = Math.max(2, Math.round((rule.impact + repeatBonus) * inventoryDiscount * supportListDiscount));

    findings.push({
      id: rule.id,
      category: rule.category,
      categoryLabel: rule.categoryLabel,
      title: rule.title,
      term: first[0].replace(/\s+/g, ' ').trim(),
      snippet,
      page: getPage(text, first.index),
      occurrences: matches.length,
      impact,
      explanation: isBroadSupportList
        ? `${rule.explanation} 다만 이 문맥은 복수 플랫폼 지원 목록이므로 위험도를 크게 낮춰 반영했습니다.`
        : rule.explanation,
      alternatives: rule.alternatives,
    });
  }

  for (const mitigation of MITIGATIONS) {
    const matches = collectMatches(text, mitigation.pattern);
    if (!matches.length) continue;
    const first = matches[0];
    findings.push({
      id: mitigation.id,
      category: 'mitigation',
      categoryLabel: '완화 신호',
      title: mitigation.title,
      term: first[0].replace(/\s+/g, ' ').trim(),
      snippet: getSnippet(text, first.index, first[0].length),
      page: getPage(text, first.index),
      occurrences: matches.length,
      impact: mitigation.impact,
      explanation: mitigation.explanation,
      alternatives: [],
    });
  }

  findings.sort((a, b) => {
    const categoryDiff = CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category);
    return categoryDiff || Math.abs(b.impact) - Math.abs(a.impact);
  });

  const rawScore = findings.reduce((total, finding) => total + finding.impact, 0);
  const score = Math.max(0, Math.min(100, rawScore));
  const positive = findings.filter((finding) => finding.impact > 0);
  const mitigationCount = findings.filter((finding) => finding.impact < 0).length;
  const highSignalCategories = new Set(positive.map((finding) => finding.category)).size;
  const confidence = Math.min(98, Math.round(52 + Math.min(compactLength / 900, 22) + positive.length * 4 + highSignalCategories * 3));
  const levelInfo = riskLevel(score);
  const topTerms = positive
    .slice()
    .sort((a, b) => b.impact - a.impact)
    .slice(0, 5)
    .map((finding) => finding.term);

  const topTitles = positive
    .slice()
    .sort((a, b) => b.impact - a.impact)
    .slice(0, 3)
    .map((finding) => finding.title);
  const summary = positive.length
    ? `${topTitles.join(', ')} 신호가 핵심 위험으로 확인됐습니다.${mitigationCount ? ` 완화 신호 ${mitigationCount}건도 함께 반영했습니다.` : ''}`
    : '직접적인 제품 고정이나 공급자 제한 신호를 찾지 못했습니다. 수동 검토로 누락 가능성을 확인하세요.';

  return {
    score,
    ...levelInfo,
    confidence,
    textLength: compactLength,
    findingCount: positive.length,
    positiveSignals: positive.length,
    mitigationCount,
    findings,
    topTerms,
    summary,
    methodology: '제품·공급자·기존 환경·라이선스·포맷 신호를 가중 합산하고, 동등제품·상호운용성·개방형 표준 문구는 감점했습니다. 유지관리 대상 목록의 단순 제품 언급은 별도 할인했습니다.',
  };
}
