import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createZip, crc32 } from '../../extension/lib/zip.js';

test('crc32 matches the standard check value', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

test('createZip output is readable by a standard unzip implementation', async (t) => {
  const bytes = await createZip([
    { name: 'guide.md', data: '# Hello\n' },
    { name: 'images/step-01.png', data: new Uint8Array([137, 80, 78, 71, 1, 2, 3]) },
    { name: 'naïve – name.txt', data: new Blob(['blob data']) }
  ]);

  let python = null;
  for (const cmd of ['python', 'python3']) {
    try {
      execFileSync(cmd, ['--version'], { stdio: 'ignore' });
      python = cmd;
      break;
    } catch { /* try next */ }
  }
  if (!python) {
    t.skip('python not available to cross-check the archive');
    return;
  }

  const dir = mkdtempSync(join(tmpdir(), 'zip-test-'));
  try {
    const file = join(dir, 'out.zip');
    writeFileSync(file, bytes);
    const script = [
      'import zipfile, sys, json',
      'z = zipfile.ZipFile(sys.argv[1])',
      'assert z.testzip() is None',
      'print(json.dumps({n: z.read(n).decode("latin-1") for n in z.namelist()}))'
    ].join('\n');
    const out = JSON.parse(execFileSync(python, ['-c', script, file], { encoding: 'utf8' }));
    assert.deepEqual(Object.keys(out), ['guide.md', 'images/step-01.png', 'naïve – name.txt']);
    assert.equal(out['guide.md'], '# Hello\n');
    assert.equal(out['naïve – name.txt'], 'blob data');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
