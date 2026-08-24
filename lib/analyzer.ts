import rulePackData from '@/data/rules-ko.json';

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
  evidenceStrength: number;
  contextLabel: string;
  explanation: string;
  alternatives: string[];
  reasonCodes: string[];
}

export interface CategoryScore {
  category: Exclude<FindingCategory, 'mitigation'>;
  label: string;
  raw: number;
  capped: number;
  cap: number;
}

export interface AnalysisResult {
  score: number;
  level: RiskLevel;
  levelLabel: string;
  evidenceStrength: number;
  textLength: number;
  findingCount: number;
  positiveSignals: number;
  mitigationCount: number;
  findings: Finding[];
  categoryScores: CategoryScore[];
  topTerms: string[];
  summary: string;
  methodology: string;
  engineVersion: string;
  rulePackVersion: string;
}

interface RiskRule {
  id: string;
  category: Exclude<FindingCategory, 'mitigation'>;
  categoryLabel: string;
  title: string;
  pattern: string;
  baseImpact: number;
  repeatBonus?: number;
  explanation: string;
  alternatives: string[];
}

interface MitigationRule {
  id: string;
  title: string;
  pattern: string;
  impact: number;
  explanation: string;
}

interface RulePack {
  schemaVersion: string;
  rulePackVersion: string;
  locale: string;
  description: string;
  riskRules: RiskRule[];
  mitigationRules: MitigationRule[];
}

interface ContextAssessment {
  multiplier: number;
  strength: number;
  label: string;
  reasonCodes: string[];
}

const RULE_PACK = rulePackData as RulePack;
export const ENGINE_VERSION = '0.2.0';
export const RULE_PACK_VERSION = RULE_PACK.rulePackVersion;

const CATEGORY_ORDER: FindingCategory[] = [
  'supplier-gate',
  'ecosystem-coupling',
  'named-product',
  'license-coupling',
  'proprietary-format',
  'mitigation',
];

const CATEGORY_CAPS: Record<Exclude<FindingCategory, 'mitigation'>, { label: string; cap: number }> = {
  'named-product': { label: '제품·버전 고정', cap: 38 },
  'supplier-gate': { label: '공급자 자격 제한', cap: 28 },
  'ecosystem-coupling': { label: '기존 환경·전용 규격 결합', cap: 26 },
  'license-coupling': { label: '라이선스 구조 결합', cap: 12 },
  'proprietary-format': { label: '제출 포맷 제한', cap: 8 },
};

const REQUIREMENT_PATTERN = /필수|반드시|하여야\s*한다|해야\s*한다|제출하여야|요구(?:한다|함|사항)?|적용해야|사용해야|구축해야|저장해야|준수해야|확약서|자격(?:을)?\s*보유/iu;
const INVENTORY_PATTERN = /유지\s*(?:관리|보수)\s*(?:대상|목록)?|보유\s*(?:현황|목록)|자산\s*(?:현황|목록)|도입\s*년도|수량|현재\s*운영|기존\s*보유/iu;
const EXAMPLE_PATTERN = /예시|참고|예를\s*들어|가능한\s*제품|지원\s*목록|호환\s*가능/iu;
const LOCAL_ALTERNATIVE_PATTERN = /동등\s*(?:또는)?\s*(?:그\s*)?이상|대체\s*(?:제품|DBMS|플랫폼|솔루션)|동등제품|복수\s*(?:제품|플랫폼)|또는\s*동등/iu;
const ALTERNATIVE_NEGATION_PATTERN = /(?:동등|대체).{0,18}(?:허용하지\s*않|인정하지\s*않|불가|금지)|다른.{0,16}(?:허용하지\s*않|인정하지\s*않)/iu;
const NEGATED_RESTRICTION_PATTERN = /특정\s*(?:회사|업체|제품|상표|브랜드).{0,28}(?:지정|요구|제한).{0,18}(?:금지|하지\s*않|없어야)|제품명.{0,20}명시하지\s*않/iu;
const BROAD_SUPPORT_TERMS = /Oracle|MySQL|PostgreSQL|Tibero|VMware|Nutanix|Hyper-V|Proxmox|KVM|Linux|Windows/giu;

function normalizeText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[\u00a0\u2000-\u200b\u202f\u205f\u3000]/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{4,}/g, '\n\n\n')
    .slice(0, 8_000_000);
}

function getContext(text: string, index: number, matchLength: number, radius = 190): string {
  const left = Math.max(0, index - radius);
  const right = Math.min(text.length, index + matchLength + radius);
  return text.slice(left, right).replace(/\s+/g, ' ').trim();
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

function collectMatches(text: string, source: string): RegExpExecArray[] {
  const pattern = new RegExp(source, 'giu');
  const matches: RegExpExecArray[] = [];
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) && matches.length < 40) {
    matches.push(match);
    if (match[0].length === 0) pattern.lastIndex += 1;
  }
  return matches;
}

function assessContext(context: string, category: Exclude<FindingCategory, 'mitigation'>): ContextAssessment | null {
  if (NEGATED_RESTRICTION_PATTERN.test(context)) return null;

  const reasonCodes: string[] = [];
  let multiplier = 0.56;
  let strength = 62;
  let label = '제품·조건 언급';

  if (REQUIREMENT_PATTERN.test(context)) {
    multiplier = 1;
    strength = 91;
    label = '필수·자격 요구 문맥';
    reasonCodes.push('mandatory-context');
  }

  if (category === 'supplier-gate') {
    multiplier = Math.max(multiplier, 1.05);
    strength = Math.max(strength, 94);
    label = '공급자 자격 제한 문맥';
    reasonCodes.push('supplier-gate');
  }

  if (INVENTORY_PATTERN.test(context) && category === 'named-product') {
    multiplier = Math.min(multiplier, 0.34);
    strength = Math.min(strength, 58);
    label = '기존 자산·유지보수 목록';
    reasonCodes.push('inventory-context');
  }

  if (EXAMPLE_PATTERN.test(context)) {
    multiplier = Math.min(multiplier, 0.4);
    strength = Math.min(strength, 55);
    label = '예시·지원 목록 문맥';
    reasonCodes.push('example-context');
  }

  const supportTerms = new Set(context.match(BROAD_SUPPORT_TERMS)?.map((term) => term.toLowerCase()) ?? []);
  if (supportTerms.size >= 4) {
    multiplier = Math.min(multiplier, 0.2);
    strength = Math.min(strength, 48);
    label = '복수 플랫폼 지원 목록';
    reasonCodes.push('broad-support-list');
  }

  if (LOCAL_ALTERNATIVE_PATTERN.test(context) && !ALTERNATIVE_NEGATION_PATTERN.test(context)) {
    multiplier = Math.min(multiplier, 0.28);
    strength = Math.min(strength, 52);
    label = '동등·대체 제품 허용 문맥';
    reasonCodes.push('local-alternative');
  }

  if (category === 'license-coupling' && !REQUIREMENT_PATTERN.test(context)) {
    multiplier = Math.min(multiplier, 0.52);
    strength = Math.min(strength, 60);
    label = '라이선스 조건 언급';
    reasonCodes.push('license-mention');
  }

  if (!reasonCodes.length) reasonCodes.push('unqualified-mention');
  return { multiplier, strength, label, reasonCodes };
}

function riskLevel(score: number): Pick<AnalysisResult, 'level' | 'levelLabel'> {
  if (score >= 80) return { level: 'critical', levelLabel: '매우 높은 위험' };
  if (score >= 60) return { level: 'high', levelLabel: '높은 위험' };
  if (score >= 35) return { level: 'medium', levelLabel: '주의 필요' };
  return { level: 'low', levelLabel: '낮은 위험' };
}

export function analyzeText(rawText: string): AnalysisResult {
  const text = normalizeText(rawText);
  const compactLength = text.replace(/\s/g, '').length;
  if (compactLength < 15) {
    throw new Error('분석할 수 있는 텍스트가 너무 적습니다. 스캔 PDF라면 OCR 처리가 필요합니다.');
  }

  const findings: Finding[] = [];

  for (const rule of RULE_PACK.riskRules) {
    const candidates = collectMatches(text, rule.pattern)
      .map((match) => ({
        match,
        context: assessContext(getContext(text, match.index, match[0].length), rule.category),
      }))
      .filter((candidate): candidate is { match: RegExpExecArray; context: ContextAssessment } => candidate.context !== null);
    if (!candidates.length) continue;

    candidates.sort((a, b) => b.context.multiplier - a.context.multiplier || b.context.strength - a.context.strength);
    const strongest = candidates[0];
    const repeatBonus = Math.min(Math.max(candidates.length - 1, 0), 3) * (rule.repeatBonus ?? 0);
    const impact = Math.max(1, Math.round((rule.baseImpact + repeatBonus) * strongest.context.multiplier));

    findings.push({
      id: rule.id,
      category: rule.category,
      categoryLabel: rule.categoryLabel,
      title: rule.title,
      term: strongest.match[0].replace(/\s+/g, ' ').trim(),
      snippet: getSnippet(text, strongest.match.index, strongest.match[0].length),
      page: getPage(text, strongest.match.index),
      occurrences: candidates.length,
      impact,
      evidenceStrength: strongest.context.strength,
      contextLabel: strongest.context.label,
      explanation: `${rule.explanation} 이 문장은 ‘${strongest.context.label}’로 분류해 가중치를 반영했습니다.`,
      alternatives: rule.alternatives,
      reasonCodes: strongest.context.reasonCodes,
    });
  }

  for (const mitigation of RULE_PACK.mitigationRules) {
    const matches = collectMatches(text, mitigation.pattern).filter((match) => {
      const context = getContext(text, match.index, match[0].length, 80);
      return !ALTERNATIVE_NEGATION_PATTERN.test(context);
    });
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
      evidenceStrength: 90,
      contextLabel: '명시적 완화 조건',
      explanation: mitigation.explanation,
      alternatives: [],
      reasonCodes: ['mitigation'],
    });
  }

  findings.sort((a, b) => {
    const categoryDiff = CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category);
    return categoryDiff || Math.abs(b.impact) - Math.abs(a.impact);
  });

  const positive = findings.filter((finding) => finding.impact > 0);
  const categoryScores = (Object.keys(CATEGORY_CAPS) as Array<Exclude<FindingCategory, 'mitigation'>>)
    .map((category) => {
      const raw = positive.filter((finding) => finding.category === category).reduce((sum, finding) => sum + finding.impact, 0);
      const config = CATEGORY_CAPS[category];
      return { category, label: config.label, raw, capped: Math.min(raw, config.cap), cap: config.cap };
    })
    .filter((category) => category.raw > 0);
  const positiveScore = categoryScores.reduce((sum, category) => sum + category.capped, 0);
  const mitigationScore = Math.max(-30, findings.filter((finding) => finding.impact < 0).reduce((sum, finding) => sum + finding.impact, 0));
  const score = Math.max(0, Math.min(100, positiveScore + mitigationScore));
  const mitigationCount = findings.filter((finding) => finding.impact < 0).length;
  const evidenceStrength = positive.length
    ? Math.round(positive.reduce((sum, finding) => sum + finding.evidenceStrength * finding.impact, 0) / positive.reduce((sum, finding) => sum + finding.impact, 0))
    : 0;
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
    ? `${topTitles.join(', ')} 신호가 핵심 검토 대상으로 확인됐습니다.${mitigationCount ? ` 완화 신호 ${mitigationCount}건도 함께 반영했습니다.` : ''}`
    : '직접적인 제품 고정이나 공급자 제한 신호를 찾지 못했습니다. 미탐 가능성을 고려해 중요한 조건은 수동 검토하세요.';

  return {
    score,
    ...levelInfo,
    evidenceStrength,
    textLength: compactLength,
    findingCount: positive.length,
    positiveSignals: positive.length,
    mitigationCount,
    findings,
    categoryScores,
    topTerms,
    summary,
    methodology: '문서에서 위험 후보를 찾은 뒤 필수 요구·자격 제한·유지보수 목록·예시·동등제품 허용 문맥을 구분합니다. 범주별 상한을 적용하고 명시적 완화 조건을 차감합니다. 점수는 법률 판정이나 통계적 위법 확률이 아닙니다.',
    engineVersion: ENGINE_VERSION,
    rulePackVersion: RULE_PACK_VERSION,
  };
}

export function getRulePackMetadata(): Pick<RulePack, 'schemaVersion' | 'rulePackVersion' | 'locale' | 'description'> & { riskRuleCount: number; mitigationRuleCount: number } {
  return {
    schemaVersion: RULE_PACK.schemaVersion,
    rulePackVersion: RULE_PACK.rulePackVersion,
    locale: RULE_PACK.locale,
    description: RULE_PACK.description,
    riskRuleCount: RULE_PACK.riskRules.length,
    mitigationRuleCount: RULE_PACK.mitigationRules.length,
  };
}
