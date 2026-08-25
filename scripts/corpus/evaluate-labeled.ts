import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CorpusAnalysisRecord } from '../../lib/corpus.ts';
import {
  binaryLabel,
  cohenKappa,
  effectiveSampleSize,
  parseCsv,
  ratio,
  roundedPercent,
  weightedAuc,
  wilsonInterval,
} from '../../lib/corpus-evaluation.ts';
import { argumentValue, corpusRootFromArgs, readJsonLines, writeJsonAtomic } from './common.ts';

function ids(value: string): Set<string> {
  return new Set(value.split(/[;|]/).map((item) => item.trim()).filter(Boolean));
}

async function main(): Promise<void> {
  const corpusRoot = corpusRootFromArgs();
  const threshold = Number(argumentValue('threshold') ?? 35);
  const split = argumentValue('split') ?? 'test';
  if (!['development', 'test', 'all'].includes(split)) throw new Error('--split은 development, test, all 중 하나여야 합니다.');
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 100) throw new Error('--threshold는 0~100 숫자여야 합니다.');
  const csvPath = argumentValue('labels') ?? join(corpusRoot, 'review', split === 'all' ? 'labels.csv' : `labels-${split}.csv`);
  const rows = parseCsv(await readFile(csvPath, 'utf8'));
  const analyses = await readJsonLines<CorpusAnalysisRecord>(join(corpusRoot, 'processed', 'analysis.jsonl'));
  const analysisById = new Map(analyses.map((analysis) => [analysis.documentId, analysis]));
  const splitRows = split === 'all' ? rows : rows.filter((row) => row.evaluation_split === split);
  const labeled = splitRows.flatMap((row) => {
    const actual = binaryLabel(row.adjudicated_lockin);
    const analysis = analysisById.get(row.document_id);
    if (actual === null || !analysis?.analysis) return [];
    return [{ row, actual, analysis, weight: Math.max(0.000001, Number(row.sampling_weight) || 1) }];
  });
  if (!labeled.length) throw new Error('adjudicated_lockin이 입력된 분석 가능 행이 없습니다. yes/no로 입력해 주세요.');

  let documentTp = 0, documentFp = 0, documentFn = 0, documentTn = 0;
  let ruleTp = 0, ruleFp = 0, ruleFn = 0;
  const precisionWeights: number[] = [];
  const recallWeights: number[] = [];
  for (const item of labeled) {
    const predicted = item.analysis.analysis!.score >= threshold;
    if (predicted && item.actual) documentTp += item.weight;
    else if (predicted) documentFp += item.weight;
    else if (item.actual) documentFn += item.weight;
    else documentTn += item.weight;
    if (predicted) precisionWeights.push(item.weight);
    if (item.actual) recallWeights.push(item.weight);
    const predictedRules = new Set(item.analysis.analysis!.findings.filter((finding) => finding.impact > 0).map((finding) => finding.id));
    const actualRules = ids(item.row.adjudicated_rule_ids);
    for (const rule of predictedRules) {
      if (actualRules.has(rule)) ruleTp += item.weight;
      else ruleFp += item.weight;
    }
    for (const rule of actualRules) if (!predictedRules.has(rule)) ruleFn += item.weight;
  }
  const precision = ratio(documentTp, documentTp + documentFp);
  const recall = ratio(documentTp, documentTp + documentFn);
  const f1 = ratio(2 * precision * recall, precision + recall);
  const rulePrecision = ratio(ruleTp, ruleTp + ruleFp);
  const ruleRecall = ratio(ruleTp, ruleTp + ruleFn);
  const pairs = splitRows.flatMap((row): Array<[boolean, boolean]> => {
    const a = binaryLabel(row.reviewer_a_lockin);
    const b = binaryLabel(row.reviewer_b_lockin);
    return a === null || b === null ? [] : [[a, b]];
  });
  const kappa = cohenKappa(pairs);
  const payload = {
    schemaVersion: '1.0',
    generatedAt: new Date().toISOString(),
    dataset: {
      labeledDocuments: labeled.length,
      requestedReviewSize: splitRows.length,
      corpusReviewSize: rows.length,
      evaluationSplit: split,
      dualReviewedDocuments: pairs.length,
      weightedForStratifiedSampling: true,
    },
    decisionRule: { positiveWhenScoreAtLeast: threshold },
    documentMetrics: {
      precision: roundedPercent(precision),
      precision95CI: wilsonInterval(precision, effectiveSampleSize(precisionWeights)),
      recall: roundedPercent(recall),
      recall95CI: wilsonInterval(recall, effectiveSampleSize(recallWeights)),
      f1: roundedPercent(f1),
      specificity: roundedPercent(ratio(documentTn, documentTn + documentFp)),
      auroc: (() => {
        const value = weightedAuc(labeled.map((item) => ({ actual: item.actual, score: item.analysis.analysis!.score, weight: item.weight })));
        return value === null ? null : roundedPercent(value);
      })(),
      weightedConfusion: { truePositive: documentTp, falsePositive: documentFp, falseNegative: documentFn, trueNegative: documentTn },
    },
    ruleMetrics: {
      precision: roundedPercent(rulePrecision),
      recall: roundedPercent(ruleRecall),
      f1: roundedPercent(ratio(2 * rulePrecision * ruleRecall, rulePrecision + ruleRecall)),
    },
    annotation: {
      cohenKappa: kappa === null ? null : Number(kappa.toFixed(3)),
      interpretation: kappa === null ? '두 검수자의 입력이 부족합니다.' : kappa >= 0.8 ? '매우 높은 일치' : kappa >= 0.6 ? '실질적 일치' : '라벨 지침 보완과 재조정이 필요',
    },
    readiness: split === 'test' && labeled.length >= 200 && pairs.length >= 200 && (kappa ?? 0) >= 0.6 ? 'ready-for-external-claim' : 'internal-validation-only',
    caveat: '층화 표본의 해당 split 포함확률 역수를 가중치로 사용했습니다. 신뢰구간은 가중치 유효표본크기를 사용한 근사치입니다. development에서만 규칙·임계값을 조정하고, test 결과를 본 뒤에는 같은 test에 맞춰 수정하지 않습니다.',
  };
  await writeJsonAtomic(join(corpusRoot, 'review', `evaluation-${split}.json`), payload);
  console.log(JSON.stringify(payload, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
