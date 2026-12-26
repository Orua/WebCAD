import {execFileSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {hostFiles, hostIntegrations} from './host-integrations.mjs';

const [ref, output] = process.argv.slice(2);
if (!ref || !output) throw new Error('Usage: node host-preview-patch.mjs <host-git-ref> <output.patch>');
const base = execFileSync('git', ['rev-parse', '--verify', '--end-of-options', ref + '^{commit}'], {
  encoding: 'utf8',
}).trim();
const plugins = hostIntegrations();
const files = hostFiles.map(file => {
  const source = execFileSync('git', ['show', base + ':' + file], {encoding: 'utf8'}).replaceAll('\r\n', '\n');
  const fileId = resolve(file).replaceAll('\\', '/');
  const preview = plugins.reduce((code, plugin) => plugin.transform(code, fileId)?.code ?? code, source);
  return {file, source, preview};
});
const script = `
import difflib
import json
import sys

data = json.loads(sys.stdin.buffer.read().decode('utf-8'))
patch = ''.join(line for item in data for line in difflib.unified_diff(
    item['source'].splitlines(keepends=True), item['preview'].splitlines(keepends=True),
    fromfile='a/' + item['file'], tofile='b/' + item['file']))
sys.stdout.buffer.write(patch.encode('utf-8'))
`;
const result = execFileSync(process.env.E_PYTHON || 'python', ['-c', script], {
  input: JSON.stringify(files), maxBuffer: 8 * 1024 * 1024,
});
writeFileSync(output, result);
console.log(JSON.stringify({base, output, files: files.filter(item => item.source !== item.preview).map(item => item.file)}));
