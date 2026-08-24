import { describe, expect, it } from 'vitest';
import cases from './fixtures/golden-cases.json';
import rules from '@/data/rules-ko.json';
import { analyzeText, getRulePackMetadata } from '@/lib/analyzer';

interface GoldenCase {
  id: string;
  text: string;
  expectedRuleIds: string[];
  minScore?: number;
  maxScore?: number;
}

describe('OpenProcureLint analyzer', () => {
  it('loads a versioned, contribution-ready rule pack', () => {
    const metadata = getRulePackMetadata();
    expect(metadata.schemaVersion).toBe('1.0');
    expect(metadata.riskRuleCount).toBeGreaterThanOrEqual(14);
    expect(metadata.mitigationRuleCount).toBeGreaterThanOrEqual(4);
  });

  it('keeps rule ids unique and every regular expression compilable', () => {
    const allRules = [...rules.riskRules, ...rules.mitigationRules];
    expect(new Set(allRules.map((rule) => rule.id)).size).toBe(allRules.length);
    for (const rule of allRules) expect(() => new RegExp(rule.pattern, 'giu')).not.toThrow();
  });

  for (const testCase of cases as GoldenCase[]) {
    it(`matches golden case: ${testCase.id}`, () => {
      const result = analyzeText(testCase.text);
      const actual = result.findings.filter((finding) => finding.impact > 0).map((finding) => finding.id);
      expect(new Set(actual)).toEqual(new Set(testCase.expectedRuleIds));
      if (typeof testCase.minScore === 'number') expect(result.score).toBeGreaterThanOrEqual(testCase.minScore);
      if (typeof testCase.maxScore === 'number') expect(result.score).toBeLessThanOrEqual(testCase.maxScore);
    });
  }

  it('does not present evidence strength as statistical accuracy', () => {
    const result = analyzeText('VMware vSphere를 반드시 사용하여야 한다. 제조사 기술지원 확약서를 제출해야 한다.');
    expect(result.evidenceStrength).toBeGreaterThan(0);
    expect(result.methodology).toContain('법률 판정이나 통계적 위법 확률이 아닙니다');
    expect('confidence' in result).toBe(false);
  });

  it('caps repeated mentions by category', () => {
    const repeated = Array.from({ length: 50 }, () => 'VMware vSphere를 반드시 사용해야 한다.').join('\n');
    const result = analyzeText(repeated);
    expect(result.categoryScores.find((category) => category.category === 'named-product')?.capped).toBeLessThanOrEqual(38);
  });
});
