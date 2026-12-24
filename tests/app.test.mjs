// Drives the built index.html in headless Chrome with real PDFs.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from './chrome.mjs';
import { unzip } from './unzip.mjs';

const app = new URL('../index.html', import.meta.url).href;
let browser, downloads;
before(async () => {
  browser = await launch();
  downloads = process.env.KEEP_EPUBS ? resolve(process.env.KEEP_EPUBS) : mkdtempSync(join(tmpdir(), 'pdf-to-epub-out-'));
  await browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
});
after(async () => {
  await browser?.close();
  if (!process.env.KEEP_EPUBS) rmSync(downloads, { recursive: true, force: true });
});

async function convert(sample, expectedName, setup = '') {
  const page = await browser.open(app);
  await page.until(`document.getElementById('dropSub').textContent.startsWith('Ready')`);
  if (setup) await page.eval(setup);
  const { root } = await page.send('DOM.getDocument');
  const { nodeId } = await page.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#fileInput' });
  await page.send('DOM.setFileInputFiles', { nodeId, files: [fileURLToPath(new URL('samples/' + sample, import.meta.url))] });
  await page.until(`document.getElementById('statusLine').classList.contains('ok')`);
  await page.eval(`document.getElementById('downloadBtn').click()`);
  const path = join(downloads, expectedName);
  for (let i = 0; i < 200 && !existsSync(path); i++) await new Promise((resolve) => setTimeout(resolve, 50));
  const bytes = readFileSync(path);
  const files = unzip(bytes);

  assert.equal([...files.keys()][0], 'mimetype');
  assert.equal(files.get('mimetype').toString(), 'application/epub+zip');
  for (const [name, data] of files) {
    if (!/\.(xhtml|xml|opf|ncx)$/.test(name)) continue;
    const bad = await page.eval(`!!new DOMParser().parseFromString(${JSON.stringify(data.toString())}, 'application/xml').querySelector('parsererror')`);
    assert.equal(bad, false, name + ' is not well-formed XML');
  }
  const opf = files.get('OEBPS/content.opf').toString();
  for (const [, href] of opf.matchAll(/<item [^>]*href="([^"]+)"/g)) assert.ok(files.has('OEBPS/' + href), 'missing ' + href);
  const remote = page.events.filter((e) => e.method === 'Network.requestWillBeSent' && !/^(file|blob|data):/.test(e.params.request.url));
  assert.deepEqual(remote, [], 'the app must not use the network');
  assert.deepEqual(page.events.filter((e) => e.method === 'Runtime.exceptionThrown'), []);
  const text = [...files].filter(([name]) => /\/ch\d+\.xhtml$/.test(name)).map(([, data]) => data.toString()).join('\n');
  return { page, files, opf, text };
}

test('book: chapters, cover, and no headers or page numbers', async () => {
  const { files, opf, text } = await convert('book.pdf', 'The Green Book.epub');
  assert.match(opf, /<dc:title>The Green Book</);
  assert.ok(files.has('OEBPS/cover.jpg'));
  const titles = [...text.matchAll(/<h1>(.*?)<\/h1>/g)].map((m) => m[1]);
  assert.deepEqual(titles, ['Chapter 1', 'Chapter 2']);
  assert.doesNotMatch(text, /Green Book of Harbours/);
  assert.doesNotMatch(text, /<p[^>]*>\d+<\/p>/);
  assert.equal(text.match(/<p[ >]/g).length, 24);
});

test('Turkish letters and headings survive', async () => {
  const { text } = await convert('turkish.pdf', 'Küçük Işık.epub', `document.getElementById('metaLang').value = 'tr'`);
  assert.match(text, /<h1>Giriş<\/h1>/);
  assert.match(text, /Çocuk, ığdır ağacının gölgesinde öğle uykusuna daldı\. Şehir/);
});

test('scanned PDF: pages are kept as images', async () => {
  const { files, page } = await convert('scanned.pdf', 'Scanned Pages.epub');
  assert.equal([...files.keys()].filter((name) => /img_\d+\.jpg$/.test(name)).length, 3);
  assert.equal(await page.eval(`document.getElementById('optImageMode').checked`), true);
});

test('two columns: every line is kept (reading order is a known limitation)', async () => {
  const { text } = await convert('two-column.pdf', 'Two Columns.epub');
  for (const side of ['Left', 'Right']) for (let i = 1; i <= 14; i++) assert.ok(text.includes(`${side} column line ${i}.`));
  console.log('two-column output:', text.match(/<p.*?<\/p>/)[0].slice(0, 160));
});

test('the interface can be switched to Turkish', async () => {
  const page = await browser.open(app);
  await page.until(`document.getElementById('dropSub').textContent.startsWith('Ready')`);
  assert.equal(await page.eval('document.documentElement.lang'), 'en');
  const missing = await page.eval(`(() => { const s = document.getElementById('uiLang'); s.value = 'tr'; s.dispatchEvent(new Event('change'));
    return [...document.querySelectorAll('[data-i18n]')].filter((e) => !e.textContent || e.textContent === 'undefined').length; })()`);
  assert.equal(missing, 0);
  assert.equal(await page.eval(`document.getElementById('downloadBtn').textContent`), 'EPUB olarak kaydet');
});
