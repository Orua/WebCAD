import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {impactRows,affectedRows} from '../../scripts/quality/impacts.mjs';

const map=JSON.parse(readFileSync('contracts/operation-impact-map.json'));
test('new and legacy impact groups retain their regression files',()=>{
  for(const row of impactRows(map)){
    for(const file of row.requiredTests||row.targetedTests||[]) assert.ok(existsSync(file),file);
  }
  const tests=paths=>affectedRows(map,paths).flatMap(row=>row.requiredTests||row.targetedTests||[]);
  assert.ok(tests(['src/history-edit-safety.js']).includes('tests/history-selector-coverage.test.mjs'));
  assert.ok(tests(['src/modeling/shell-solid.js']).includes('tests/loft-and-bend-regression.test.mjs'));
  assert.ok(tests(['src/modeling/details/raisedSpan.js']).includes('tests/precise-details.test.mjs'));
  assert.deepEqual(tests(['unrelated.txt']),[]);
});

test('default runner classifies all top-level tests',()=>{
  const result=spawnSync(process.execPath,['scripts/test.mjs','manifest'],{encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stdout,/PASS/);
});
