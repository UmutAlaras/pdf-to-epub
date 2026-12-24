// Regenerates tests/samples/*.pdf. All text here was written for this project.
import { mkdirSync, writeFileSync } from 'node:fs';
import { launch } from './chrome.mjs';

const dir = new URL('./samples/', import.meta.url);
mkdirSync(dir, { recursive: true });
const browser = await launch();
const page = await browser.open('data:text/html,<title>samples</title>');

const sentences = [
  'The harbour was quiet when the first boat came in.',
  'Nobody had expected the weather to change so quickly, and the ropes were still wet from the night before.',
  'Mara counted the crates twice and wrote the number in her small green book.',
  'A gull landed on the railing and looked at her as if it had a complaint to make.',
  'She decided that the paperwork could wait until the tea was ready.',
];
const paragraph = (n) => '<p>' + Array.from({ length: 5 }, (_, i) => sentences[(i + n) % 5]).join(' ') + '</p>';
const body = (count, from = 0) => Array.from({ length: count }, (_, i) => paragraph(i + from)).join('');
const css = 'body{font:11pt/1.4 Georgia,serif;margin:0}h1{font-size:20pt;break-before:page;margin:0 0 24pt}p{margin:0;text-indent:18pt;text-align:justify}';

async function pdf(name, title, html, options = {}) {
  await page.eval(`document.open();document.write(${JSON.stringify(`<html lang="en"><title>${title}</title><style>${css}</style>${html}`)});document.close();`);
  await page.eval('Promise.all([...document.images].map((i) => i.decode()))');
  const { data } = await page.send('Page.printToPDF', { paperWidth: 5.8, paperHeight: 8.3, marginTop: 0.8, marginBottom: 0.8, marginLeft: 0.7, marginRight: 0.7, printBackground: true, ...options });
  writeFileSync(new URL(name, dir), Buffer.from(data, 'base64'));
  console.log(name);
}
const edges = {
  displayHeaderFooter: true,
  headerTemplate: '<div style="font-size:8pt;width:100%;text-align:center">The Green Book of Harbours</div>',
  footerTemplate: '<div style="font-size:8pt;width:100%;text-align:center"><span class="pageNumber"></span></div>',
};
await pdf('book.pdf', 'The Green Book', `<h1>Chapter 1</h1>${body(12)}<h1>Chapter 2</h1>${body(12, 2)}`, edges);
await pdf('turkish.pdf', 'Küçük Işık', '<h1>Giriş</h1><p>Çocuk, ığdır ağacının gölgesinde öğle uykusuna daldı. Şehir uzakta, güneş ise tam tepedeydi.</p><h1>Bölüm 1</h1><p>İstasyonda kimse yoktu. Yağmur, eski çatının üstünde usulca dolaşıyordu.</p>');
const column = (word) => `<div style="width:47%">${Array.from({ length: 14 }, (_, i) => `<div>${word} column line ${i + 1}.</div>`).join('')}</div>`;
await pdf('two-column.pdf', 'Two Columns', `<div style="display:flex;justify-content:space-between">${column('Left')}${column('Right')}</div>`);

// A scan is a page that contains only a picture.
const image = await page.eval(`(() => {
  const c = document.createElement('canvas'); c.width = 660; c.height = 990;
  const x = c.getContext('2d'); x.fillStyle = '#f4f4f0'; x.fillRect(0, 0, 660, 990);
  x.fillStyle = '#222'; x.font = '26px Georgia';
  for (let i = 0; i < 20; i++) x.fillText('This line exists only as pixels.', 60, 90 + i * 42);
  return c.toDataURL('image/jpeg', 0.7);
})()`);
await pdf('scanned.pdf', 'Scanned Pages', `<img src="${image}" style="width:100%;display:block;break-after:page">`.repeat(3));
await browser.close();
