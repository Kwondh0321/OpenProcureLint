import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { analyzeText, ENGINE_VERSION, RULE_PACK_VERSION } from '../lib/analyzer.ts';

interface GoldenCase {
  id: string;
  text: string;
  expectedRuleIds: string[];
  minScore?: number;
  maxScore?: number;
}

const projectRoot = resolve(import.meta.dirname, '..');
const cases = JSON.parse(readFileSync(resolve(projectRoot, 'tests/fixtures/golden-cases.json'), 'utf8')) as GoldenCase[];

let truePositives = 0;
let falsePositives = 0;
let falseNegatives = 0;
const failures: Array<{ id: string; expected: string[]; actual: string[]; score: number; reason: string }> = [];

for (const testCase of cases) {
  const result = analyzeText(testCase.text);
  const actual = result.findings.filter((finding) => finding.impact > 0).map((finding) => finding.id);
  const expectedSet = new Set(testCase.expectedRuleIds);
  const actualSet = new Set(actual);
  truePositives += actual.filter((id) => expectedSet.has(id)).length;
  falsePositives += actual.filter((id) => !expectedSet.has(id)).length;
  falseNegatives += testCase.expectedRuleIds.filter((id) => !actualSet.has(id)).length;
  const scoreTooLow = typeof testCase.minScore === 'number' && result.score < testCase.minScore;
  const scoreTooHigh = typeof testCase.maxScore === 'number' && result.score > testCase.maxScore;
  const idsDiffer = actual.length !== testCase.expectedRuleIds.length || actual.some((id) => !expectedSet.has(id));
  if (scoreTooLow || scoreTooHigh || idsDiffer) {
    failures.push({
      id: testCase.id,
      expected: testCase.expectedRuleIds,
      actual,
      score: result.score,
      reason: [scoreTooLow ? 'score-below-minimum' : '', scoreTooHigh ? 'score-above-maximum' : '', idsDiffer ? 'rule-id-mismatch' : ''].filter(Boolean).join(','),
    });
  }
}

const precision = truePositives + falsePositives ? truePositives / (truePositives + falsePositives) : 1;
const recall = truePositives + falseNegatives ? truePositives / (truePositives + falseNegatives) : 1;
const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
const round = (value: number) => Math.round(value * 1000) / 10;
const payload = {
  generatedAt: new Date().toISOString(),
  engineVersion: ENGINE_VERSION,
  rulePackVersion: RULE_PACK_VERSION,
  dataset: {
    name: 'OpenProcureLint Korean Golden Cases',
    version: '1.0.0',
    license: 'CC0-1.0',
    cases: cases.length,
    nature: '수동 작성 합성 문장 평가셋',
  },
  metrics: {
    precision: round(precision),
    recall: round(recall),
    f1: round(f1),
    truePositives,
    falsePositives,
    falseNegatives,
    scoreGuardPassRate: round((cases.length - failures.length) / cases.length),
  },
  failures,
  caveat: '합성 문장 평가 결과이며 실제 조달 문서 전체에 대한 일반화 성능을 뜻하지 않습니다. 실제 문서 정답셋을 지속적으로 확대해야 합니다.',
};

mkdirSync(resolve(projectRoot, 'data'), { recursive: true });
writeFileSync(resolve(projectRoot, 'data/evaluation-results.json'), `${JSON.stringify(payload, null, 2)}\n`);
console.log(JSON.stringify(payload, null, 2));
if (failures.length) process.exitCode = 1;
