import {execFileSync} from 'node:child_process';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';

const hook=execFileSync('git',['rev-parse','--git-path','hooks/pre-commit'],{encoding:'utf8'}).trim();
const body=`#!/bin/sh
# WebCAD local geometry gate. Keep other Git hooks unchanged.
[ -f scripts/quality/impacts.mjs ] || exit 0
git diff --cached --quiet -- src services/WebCADServices/native contracts tests scripts/quality scripts/test.mjs scripts/select-change-impacts.mjs scripts/check-contracts.mjs package.json package-lock.json
status=$?
[ "$status" = 0 ] && exit 0
[ "$status" = 1 ] || exit "$status"
exec npm run test:quick
`;
if(existsSync(hook)){
  if(readFileSync(hook,'utf8')!==body) throw Error('Existing pre-commit hook preserved. Integrate npm run test:quick manually.');
} else {
  writeFileSync(hook,body,{flag:'wx',mode:0o755});
}
console.log('Installed '+hook);
