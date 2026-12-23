// Writes src/routes.before.json: every route's answers to every kind of caller, as
// given by the router of an earlier commit (f3db2fa, the last one before the routes
// became one table). Run once; routes.test.mjs compares today's answers with it.
//
//   node worker/scripts/record-old-routes.mjs [commit]
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const commit = process.argv[2] || 'f3db2fa';
const here = dirname(dirname(fileURLToPath(import.meta.url))), src = join(here, 'src');
const old = join(here, '.old-routes'); // inside the project, so its imports still find node_modules
rmSync(old, { recursive: true, force: true });
mkdirSync(old);
try {
  execFileSync('git', ['archive', '--format=tar', '-o', join(old, 'old.tar'), commit, 'worker/src'], { cwd: dirname(here) });
  execFileSync('tar', ['-xf', 'old.tar'], { cwd: old });
  const oldSrc = join(old, 'worker', 'src');
  for (const f of ['routes-recorder.mjs', 'test-fakes.mjs']) cpSync(join(src, f), join(oldSrc, f));
  writeFileSync(join(oldSrc, 'record.mjs'), `
    import worker from './index.ts';
    import { ApsRoom } from './room-do.ts';
    import { blankProject } from './room-state.ts';
    import { use, record } from './routes-recorder.mjs';
    import { writeFileSync } from 'node:fs';
    use({ worker, ApsRoom, blankProject });
    writeFileSync(process.argv[2], JSON.stringify(await record(), null, 1) + '\\n');
  `);
  execFileSync(process.execPath, ['--import', './worker/test-setup.mjs', join(oldSrc, 'record.mjs'), join(src, 'routes.before.json')], { cwd: dirname(here), stdio: 'inherit' });
} finally {
  rmSync(old, { recursive: true, force: true });
}
