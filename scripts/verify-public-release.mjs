// Default to public-web even if an ambient variable requests a different scope.
// The common verifier rejects conflicting inputs before selecting a runtime.
process.argv[3] ??= 'public-web';
await import('./verify-release.mjs');
