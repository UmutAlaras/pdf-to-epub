import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeAndReflowBook, buildEpubBytes, crc32, escapeXml } from '../src/core.js';
import { unzip } from './unzip.mjs';

const line = (text, y, x0 = 50, x1 = 400, fs = 11) => ({ text, y, x0, x1, fs, pageWidth: 450 });
const filler = (y) => line('An ordinary line of text that fills the page width', y);

test('CRC-32 matches the standard check value', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

test('XML text is escaped and control characters are removed', () => {
  assert.equal(escapeXml('a\u0001<b> & "c"'), 'a&lt;b&gt; &amp; &quot;c&quot;');
});

test('a word split across two lines is joined', () => {
  const { chapters } = analyzeAndReflowBook([[filler(500), line('and then the wea-', 486), line('ther changed again before noon.', 472)]]);
  assert.match(chapters[0].paragraphs.join(' '), /the weather changed/);
});

test('repeated headers and page numbers are removed', () => {
  const pages = Array.from({ length: 5 }, (_, i) => [line('My Running Header', 600, 150, 300), filler(560), filler(546), filler(532), line(String(i + 1), 30, 220, 230)]);
  const text = analyzeAndReflowBook(pages).chapters.flatMap((c) => c.paragraphs).join(' ');
  assert.doesNotMatch(text, /Running Header|\d/);
});

test('headings ending in a non-ASCII letter are recognised', () => {
  const { chapters } = analyzeAndReflowBook([[line('Giriş', 600, 50, 90), filler(550), filler(536), filler(522)]], { language: 'tr' });
  assert.equal(chapters[0].title, 'Giriş');
});

test('generated words follow the book language', async () => {
  for (const [language, word] of [['en', 'Contents'], ['de', 'Inhalt'], ['tr', 'İçindekiler']]) {
    const files = unzip(await buildEpubBytes({ title: 'T', language, chapters: [] }));
    assert.match(files.get('OEBPS/nav.xhtml').toString(), new RegExp(`<h1>${word}</h1>`));
    assert.match(files.get('OEBPS/content.opf').toString(), new RegExp(`<dc:language>${language}<`));
  }
});

test('the committed index.html matches the sources', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pdf-to-epub-build-'));
  try {
    const out = join(dir, 'index.html');
    execFileSync(process.execPath, [fileURLToPath(new URL('../build.mjs', import.meta.url)), out]);
    // gzip bytes may differ between zlib versions, so compare everything except the embedded libraries.
    const strip = (path) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n').replace(/(-gz">)[^<]+/g, '$1');
    assert.equal(strip(new URL('../index.html', import.meta.url)), strip(out));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
