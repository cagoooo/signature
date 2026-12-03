import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = await mkdtemp(join(tmpdir(), 'consent-review-'));
try {
    const outfile = join(dir, 'review.mjs');
    await build({ entryPoints: [resolve('src/utils/consentReview.ts')], bundle: true, platform: 'node', format: 'esm', outfile, logLevel: 'silent' });
    const { reviewConsentRecords, hasSuspiciousInput } = await import(pathToFileURL(outfile).href);
    const base = { city: '桃園市', school: '石門國小', grade: '1', cls: '4', seat: '14', studentName: '合成學生', parentName: '合成家長', signatureUrl: 'signature', pdfUrl: 'pdf' };
    const records = [{ ...base, id: 'a' }, { ...base, id: 'b', seat: '17' }, { ...base, id: 'c', city: '臺北市' }, { ...base, id: 'd', school: 'www', studentName: '22', pdfUrl: '' }];
    const result = reviewConsentRecords(records);
    assert.match(result.get('a').join(), /重複/);
    assert.match(result.get('b').join(), /重複/);
    assert.equal(result.has('c'), false);
    assert.match(result.get('d').join(), /測試/);
    assert.match(result.get('d').join(), /缺少/);
    assert.equal(hasSuspiciousInput('www', '22', '22'), true);
    assert.equal(hasSuspiciousInput('石門國小', '合成學生', '合成家長'), false);
    console.log('通過：重複、跨縣市、疑似測試與缺少附件的提示');
} finally { await rm(dir, { recursive: true, force: true }); }
