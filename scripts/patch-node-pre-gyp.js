'use strict';
// Make the bundled @mapbox/node-pre-gyp@2.0.3 work with tar >= 8.
//
// tar 8 changed tar.extract(): without `file` it no longer returns a writable
// stream to pipe into, it returns a Promise and takes the archive as `input`.
// node-pre-gyp 2.0.3 still pipes the download into tar.extract(), which fails
// with "dest.on is not a function", so the prebuilt binary is never installed.
//
// This script rewrites node-pre-gyp's lib/install.js to pass the archive as
// `input` and await the result. It runs on `preinstall`, before node-pre-gyp is
// used, and is idempotent: an already patched file is left alone.
// Remove this script once node-pre-gyp supports tar 8.

const fs = require('fs');
const path = require('path');

const MARKER = '/* muhammara: patched for tar >= 8 */';

let npgDir;
try {
  npgDir = path.dirname(
    require.resolve('@mapbox/node-pre-gyp/package.json', { paths: [path.join(__dirname, '..')] }),
  );
} catch (e) {
  console.warn('[muhammara] @mapbox/node-pre-gyp not found, nothing to patch');
  process.exit(0);
}

const installJs = path.join(npgDir, 'lib', 'install.js');
let src = fs.readFileSync(installJs, 'utf8');
if (src.includes(MARKER)) {
  console.log('[muhammara] node-pre-gyp is already patched for tar >= 8');
} else {
  const replacements = [
    // download: give the response body to tar as `input` and wait for it
    [
      `        dataStream.pipe(extract(targetDir, countExtractions))
          .on('error', (e) => {
            reject(e);
          });
        dataStream.on('end', () => {
          resolve(\`extracted file count: \${extractions}\`);
        });
        dataStream.on('error', (e) => {
          reject(e);
        });`,
      `        dataStream.on('error', reject);
        extract(targetDir, countExtractions, { input: dataStream })
          .then(() => resolve(\`extracted file count: \${extractions}\`), reject);`,
    ],
    // local file: let tar read the file itself
    [
      `  fs.createReadStream(from).pipe(extract(targetDir, countExtractions))
    .on('close', afterExtract)
    .on('error', afterExtract);`,
      `  extract(targetDir, countExtractions, { file: from })
    .then(() => afterExtract(), afterExtract);`,
    ],
    // extract helper: accept the archive source
    [
      `function extract(to, onentry) {
  return tar.extract({
    cwd: to,
    strip: 1,
    onentry
  });
}`,
      `${MARKER}
function extract(to, onentry, source) {
  return tar.extract(Object.assign({
    cwd: to,
    strip: 1,
    onentry
  }, source));
}`,
    ],
  ];
  for (const [from, to] of replacements) {
    if (!src.includes(from)) {
      console.error(`[muhammara] cannot patch ${installJs}: expected code not found:\n${from}`);
      process.exit(1);
    }
    src = src.replace(from, to);
  }
  fs.writeFileSync(installJs, src);
  console.log('[muhammara] patched node-pre-gyp for tar >= 8');
}

// Keep the declared range in step with the tar that is actually bundled,
// so `npm ls` and the lockfile do not report an invalid tar.
const pkgJson = path.join(npgDir, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgJson, 'utf8'));
const want = require('../package.json').overrides.tar;
if (pkg.dependencies && pkg.dependencies.tar !== want) {
  pkg.dependencies.tar = want;
  fs.writeFileSync(pkgJson, JSON.stringify(pkg, null, 2) + '\n');
}
