// Combines src/ and vendor/ into the single-file app, index.html. No dependencies.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = new URL('./', import.meta.url);
const text = (path) => readFileSync(new URL(path, root), 'utf8').replace(/\r\n/g, '\n').trimEnd();
const vendor = [
  ['openjpeg-wasm-gz', 'openjpeg.wasm'],
  ['jbig2-wasm-gz', 'jbig2.wasm'],
  ['pdfjs-gz', 'pdf.min.mjs'],
  ['pdfjs-worker-gz', 'pdf.worker.min.mjs'],
];
const parts = {
  '/*{{style.css}}*/': text('src/style.css'),
  '<!--{{vendor}}-->': vendor
    .map(([id, file]) => {
      const data = gzipSync(readFileSync(new URL('vendor/pdfjs/' + file, root)), { level: 9 });
      return `<script type="text/plain" id="${id}">${data.toString('base64')}</script>`;
    })
    .join('\n'),
  '/*{{core.js}}*/': text('src/core.js'),
  '/*{{i18n.js}}*/': text('src/i18n.js'),
  '/*{{ui.js}}*/': text('src/ui.js'),
  '/*{{licenses}}*/': readdirSync(new URL('vendor/pdfjs/licenses/', root))
    .sort()
    .map((file) => `===== ${file} =====\n${text('vendor/pdfjs/licenses/' + file)}`)
    .join('\n\n'),
};
let html = text('src/index.html');
for (const [marker, value] of Object.entries(parts)) {
  if (html.split(marker).length !== 2) throw Error('Expected exactly one ' + marker);
  if (marker !== '<!--{{vendor}}-->' && /<\/script/i.test(value)) throw Error('Unsafe content in ' + marker);
  html = html.replace(marker, () => value);
}
const out = process.argv[2] || fileURLToPath(new URL('index.html', root));
writeFileSync(out, html + '\n');
console.log(`${out} (${Math.round(html.length / 1024)} KB)`);
