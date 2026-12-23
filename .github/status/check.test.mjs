import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';

test('a branded error page, truncated, changed or unparsable script fails status', async () => {
  // A missing validator should fail this case without hiding workflow failures.
  const { validApp } = await import('./check.mjs');
  function site(js) {
    const hash = createHash('sha256').update(js).digest('hex');
    return '<script data-app="'+hash+'">'+js+'</script><!-- TeamSync complete -->';
  }
  const ok = site('window.boot = function() {}');
  assert.equal(validApp(ok), true);
  for (const bad of ['TeamSync', ok.slice(0,-10), ok.replace('boot','oops'), site('var ='), site('')]) {
    assert.equal(validApp(bad), false);
  }
});

test('status workflow stops on failed history reads and protects concurrent updates', () => {
  const workflow = fs.readFileSync('.github/workflows/status.yml','utf8');
  assert.match(workflow, /^ +git fetch -q --depth 1 origin status-data\r?\n +git show FETCH_HEAD:status.json > status.json\r?$/m);
  assert.match(workflow, /git push .*--force-with-lease=refs\/heads\/status-data:/);
});

test('single build passes the tested Pages artifact to deployment', () => {
  const workflow = fs.readFileSync('.github/workflows/deploy.yml','utf8');
  assert.equal(workflow.match(/npm run build/g).length,1);
  assert.match(workflow,/npm run build[^]*npm test[^]*TEAMSYNC_SITE: _site[^]*upload-pages-artifact[^]*path: _site[^]*\n  deploy:/);
});
