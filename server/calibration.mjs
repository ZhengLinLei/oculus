import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const bucketOf = visitor => createHash('sha256').update(visitor).digest().readUInt32BE(0) % 5;

export function calibrate(records) {
  const clean = records.filter(record => record?.consent === true && typeof record.visitor === 'string' &&
    typeof record.segment === 'string' && typeof record.converted === 'boolean');
  const heldOut = [];
  const training = new Map();
  let trainingCount = 0;
  let trainingConversions = 0;
  for (const record of clean) {
    if (bucketOf(record.visitor) === 0) {
      heldOut.push(record);
      continue;
    }
    const group = training.get(record.segment) ?? { total: 0, converted: 0 };
    group.total++;
    group.converted += Number(record.converted);
    training.set(record.segment, group);
    trainingCount++;
    trainingConversions += Number(record.converted);
  }
  if (!trainingCount || !heldOut.length) throw new RangeError('Training and held-out cohorts both require consented labels');
  const baseline = (trainingConversions + 1) / (trainingCount + 2);
  const bins = Array.from({ length: 10 }, () => ({ count: 0, prediction: 0, observed: 0 }));
  let brier = 0;
  let logLoss = 0;
  let baselineBrier = 0;
  for (const record of heldOut) {
    const group = training.get(record.segment);
    const prediction = group && group.total >= 5 ? (group.converted + 1) / (group.total + 2) : baseline;
    const label = Number(record.converted);
    brier += (prediction - label) ** 2;
    baselineBrier += (baseline - label) ** 2;
    logLoss -= label * Math.log(prediction) + (1 - label) * Math.log(1 - prediction);
    const bin = bins[Math.floor(prediction * 10)];
    bin.count++;
    bin.prediction += prediction;
    bin.observed += label;
  }
  return {
    trainingCount, heldOutCount: heldOut.length,
    brier: brier / heldOut.length, baselineBrier: baselineBrier / heldOut.length, logLoss: logLoss / heldOut.length,
    calibration: bins.flatMap((bin, index) => bin.count ? [{
      bin: index, count: bin.count, predicted: bin.prediction / bin.count, observed: bin.observed / bin.count
    }] : [])
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw new Error('Provide a JSON file with consented labeled examples');
  console.log(JSON.stringify(calibrate(JSON.parse(await readFile(process.argv[2], 'utf8'))), null, 2));
}
