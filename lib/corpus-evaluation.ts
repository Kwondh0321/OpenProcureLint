export type CsvRow = Record<string, string>;

export function parseCsv(source: string): CsvRow[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quoted) {
      if (character === '"' && source[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (character === '"') quoted = false;
      else cell += character;
    } else if (character === '"') quoted = true;
    else if (character === ',') {
      row.push(cell);
      cell = '';
    } else if (character === '\n') {
      row.push(cell.replace(/\r$/, ''));
      if (row.some(Boolean)) rows.push(row);
      row = [];
      cell = '';
    } else cell += character;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  const headers = rows.shift() ?? [];
  return rows.map((values) => Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ''])));
}

export function binaryLabel(value: string): boolean | null {
  const normalized = value.trim().toLowerCase();
  if (['yes', 'y', '1', 'true', '있음', '예'].includes(normalized)) return true;
  if (['no', 'n', '0', 'false', '없음', '아니오'].includes(normalized)) return false;
  return null;
}

export function ratio(numerator: number, denominator: number): number {
  return denominator ? numerator / denominator : 0;
}

export function roundedPercent(value: number): number {
  return Number((value * 100).toFixed(1));
}

export function wilsonInterval(successRate: number, effectiveN: number): [number, number] {
  if (!effectiveN) return [0, 0];
  const z = 1.96;
  const denominator = 1 + z * z / effectiveN;
  const center = (successRate + z * z / (2 * effectiveN)) / denominator;
  const margin = z * Math.sqrt((successRate * (1 - successRate) + z * z / (4 * effectiveN)) / effectiveN) / denominator;
  return [roundedPercent(Math.max(0, center - margin)), roundedPercent(Math.min(1, center + margin))];
}

export function effectiveSampleSize(weights: number[]): number {
  const sum = weights.reduce((total, value) => total + value, 0);
  const squared = weights.reduce((total, value) => total + value * value, 0);
  return squared ? sum * sum / squared : 0;
}

export function cohenKappa(pairs: Array<[boolean, boolean]>): number | null {
  if (!pairs.length) return null;
  const agreement = pairs.filter(([a, b]) => a === b).length / pairs.length;
  const aPositive = pairs.filter(([a]) => a).length / pairs.length;
  const bPositive = pairs.filter(([, b]) => b).length / pairs.length;
  const expected = aPositive * bPositive + (1 - aPositive) * (1 - bPositive);
  return expected === 1 ? 1 : (agreement - expected) / (1 - expected);
}

export function weightedAuc(items: Array<{ actual: boolean; score: number; weight: number }>): number | null {
  const positives = items.filter((item) => item.actual);
  const negatives = items.filter((item) => !item.actual);
  let favorable = 0;
  let total = 0;
  for (const positive of positives) {
    for (const negative of negatives) {
      const pairWeight = positive.weight * negative.weight;
      total += pairWeight;
      if (positive.score > negative.score) favorable += pairWeight;
      else if (positive.score === negative.score) favorable += pairWeight * 0.5;
    }
  }
  return total ? favorable / total : null;
}
