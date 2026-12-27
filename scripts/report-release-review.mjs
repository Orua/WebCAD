// Read-only diagnostic for an integrated build stopped during license review.
// The inventory already exists at this point, even when the final manifest does not.
// Usage: node scripts/report-release-review.mjs <integrated-output-directory>
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const root = resolve(import.meta.dirname, '..');
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

export function reportReleaseReview(outputDirectory) {
  const edition = json(resolve(outputDirectory, 'edition.json'));
  const {identity, artifacts} = json(resolve(outputDirectory, 'open-source/inventory.json'));
  const inputs = json(resolve(outputDirectory, 'open-source/build-inputs.json'));
  if (edition.edition !== 'integrated' || identity.edition !== 'integrated' ||
      !identity.buildId || edition.buildId !== identity.buildId)
    throw Error('Expected an integrated candidate with matching inventory identity');

  const policy = json(resolve(root, 'docs/compliance/source-license-map.json'));
  const records = policy.records.filter(record => record.id === 'generated-automation-helpers');
  const [record] = records;
  if (records.length !== 1 || !record.distributionScopes.includes('integrated-web') ||
      !record.sourceFiles?.length || !record.files?.length)
    throw Error('Missing or ambiguous integrated helper review evidence');

  const differences = [];
  const inventoryMismatches = [];
  function compare(file, kind, base, path, inventory) {
    if (!path || /[\\:]/.test(path) || path.split('/').some(part => ['', '.', '..'].includes(part)))
      throw Error('Invalid review evidence path');
    const normalized = kind === 'source' && Boolean(file.normalizedSha256);
    const expected = normalized ? file.normalizedSha256 : file.sha256;
    if (!/^[a-f0-9]{64}$/.test(expected)) throw Error('Invalid review digest for ' + file.path);
    let bytes;
    try {
      bytes = readFileSync(resolve(base, path));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    const raw = bytes ? digest(bytes) : null;
    const actual = normalized && bytes ? digest(bytes.toString('utf8').replaceAll('\r\n', '\n')) : raw;
    const entries = inventory.filter(entry => entry.path === path);
    const inventoryMatches = Boolean(bytes && entries.length === 1 &&
      entries[0].sha256 === raw && entries[0].sizeBytes === bytes.length);
    if (!inventoryMatches) inventoryMismatches.push(file.path);
    if (actual !== expected) {
      differences.push({kind, path: file.path, comparison: normalized ? 'normalizedSha256' : 'sha256',
        expected, actual, inventoryMatches});
    }
  }
  for (const file of record.sourceFiles) compare(file, 'source', root, file.path, inputs);
  for (const file of record.files) {
    if (!file.path.startsWith('public/')) throw Error('Expected a public helper path');
    compare(file, 'artifact', outputDirectory, file.path.slice('public/'.length), artifacts);
  }
  return {diagnosticOnly: true, scope: 'integrated-web', buildId: identity.buildId, record: record.id,
    checked: {sources: record.sourceFiles.length, artifacts: record.files.length}, differences, inventoryMismatches};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3 || !process.argv[2])
    throw Error('Usage: node scripts/report-release-review.mjs <integrated-output-directory>');
  const report = reportReleaseReview(resolve(process.argv[2]));
  console.log(JSON.stringify(report, null, 2));
  if (report.differences.length || report.inventoryMismatches.length) process.exitCode = 1;
}
