import {auditLegacy, auditVerified} from './audit.mjs';

try {
  const args = process.argv.slice(2);
  const verifiedOnly = args[0] === '--verified-only';
  if (verifiedOnly) args.shift();
  const [buildId, dir, ...rest] = args;
  const legacyDir = verifiedOnly ? undefined : rest.shift();
  if (!dir || (!verifiedOnly && !legacyDir) || rest.length > 1) {
    throw Error('Usage: verify.mjs BUILD VERIFIED LEGACY [RETRY] or verify.mjs --verified-only BUILD VERIFIED [RETRY]');
  }
  const result = auditVerified(buildId, dir, rest[0]);
  if (!verifiedOnly) result.legacy = auditLegacy(buildId, legacyDir);
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.exitCode;
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
