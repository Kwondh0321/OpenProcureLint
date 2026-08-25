import { describe, expect, it } from 'vitest';
import { binaryLabel, cohenKappa, effectiveSampleSize, parseCsv, weightedAuc, wilsonInterval } from '@/lib/corpus-evaluation';

describe('real-document evaluation statistics', () => {
  it('parses quoted CSV cells without shifting label columns', () => {
    const rows = parseCsv('id,title,label\n1,"제목, 쉼표",yes\n2,"따옴표 ""포함""",no\n');
    expect(rows).toEqual([
      { id: '1', title: '제목, 쉼표', label: 'yes' },
      { id: '2', title: '따옴표 "포함"', label: 'no' },
    ]);
  });

  it('accepts explicit Korean and English binary labels while rejecting blanks', () => {
    expect(binaryLabel('yes')).toBe(true);
    expect(binaryLabel('없음')).toBe(false);
    expect(binaryLabel('')).toBeNull();
  });

  it('computes Wilson intervals and weighting effective sample size', () => {
    expect(wilsonInterval(0.5, 100)).toEqual([40.4, 59.6]);
    expect(effectiveSampleSize([1, 1, 1, 1])).toBe(4);
    expect(effectiveSampleSize([1, 3])).toBe(1.6);
  });

  it('reports ranking AUC without treating the score as a probability', () => {
    expect(weightedAuc([{ actual: true, score: 80, weight: 1 }, { actual: false, score: 20, weight: 1 }])).toBe(1);
    expect(weightedAuc([{ actual: true, score: 50, weight: 1 }, { actual: false, score: 50, weight: 1 }])).toBe(0.5);
    expect(weightedAuc([{ actual: true, score: 20, weight: 1 }, { actual: false, score: 80, weight: 1 }])).toBe(0);
    expect(weightedAuc([{ actual: true, score: 20, weight: 1 }])).toBeNull();
  });

  it('measures agreement independently of engine output', () => {
    expect(cohenKappa([[true, true], [false, false], [true, true], [false, false]])).toBe(1);
    expect(cohenKappa([])).toBeNull();
  });
});
