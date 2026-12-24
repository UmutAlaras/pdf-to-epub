const {
  extractLinesFromItems,
  analyzeAndReflowBook,
  buildEpubBytes,
  bookStrings,
} = globalThis.__PDF_TO_EPUB_CORE__;

const $ = (id) => document.getElementById(id);
const dropzone = $('dropzone');
const fileInput = $('fileInput');
const dropSub = $('dropSub');
const progressWrap = $('progressWrap');
const barFill = $('barFill');
const statusLine = $('statusLine');
const uiLang = $('uiLang');
const metaTitle = $('metaTitle');
const metaFileName = $('metaFileName');
const metaAuthor = $('metaAuthor');
const metaLang = $('metaLang');
const optAuto = $('optAuto');
const optReflow = $('optReflow');
const optClean = $('optClean');
const optChapters = $('optChapters');
const optCover = $('optCover');
const optImageMode = $('optImageMode');
const resultCard = $('resultCard');
const coverBox = $('coverBox');
const statsLine = $('statsLine');
const saveHint = $('saveHint');
const downloadBtn = $('downloadBtn');
const previewBox = $('previewBox');

let pdfjsLib = null;
let engine = { key: 'enginePreparing', args: {} };
let bookLangTouched = false;
let lang = 'en';
try {
  if (I18N[localStorage.getItem('uiLang')]) lang = localStorage.getItem('uiLang');
} catch {}

function t(key, args = {}) {
  return I18N[lang][key].replace(/\{(\w+)\}/g, (_, name) => args[name]);
}

function setEngine(key, args = {}) {
  engine = { key, args };
  dropSub.textContent = t(key, args);
}

function applyLanguage() {
  document.documentElement.lang = lang;
  document.title = t('pageTitle');
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of document.querySelectorAll('[data-i18n-placeholder]')) el.placeholder = t(el.dataset.i18nPlaceholder);
  dropzone.setAttribute('aria-label', t('dropLabel'));
  dropSub.textContent = t(engine.key, engine.args);
  uiLang.value = lang;
  if (!bookLangTouched && !currentState.fileName) metaLang.value = lang;
}
let currentState = {
  fileName: '',
  fileNameEdited: false,
  rawBytes: null,
  pagesLines: null,
  coverJpeg: null,
  epubBytes: null,
  epubName: '',
};

function setStatus(text, kind = '', pct = null) {
  progressWrap.classList.add('active');
  statusLine.textContent = text;
  statusLine.className = 'status-line' + (kind ? ' ' + kind : '');
  if (pct !== null) barFill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
}

function b64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function gunzipB64(b64) {
  const compressed = b64ToBytes(b64);
  const ds = new DecompressionStream('gzip');
  const writer = ds.writable.getWriter();
  const writeDone = (async () => {
    await writer.write(compressed);
    await writer.close();
  })();
  const chunks = [];
  const reader = ds.readable.getReader();
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.length;
  }
  await writeDone;
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

// Embedded decoders for JPEG 2000 and JBIG2 images, common in scanned PDFs.
class EmbeddedDataFactory {
  async fetch({ filename }) {
    const el = $(String(filename).replace(/\.wasm$/, '') + '-wasm-gz');
    if (!el) throw new Error('Missing embedded file: ' + filename);
    return gunzipB64(el.textContent.trim());
  }
}

function openPdf(data) {
  return pdfjsLib.getDocument({ data, BinaryDataFactory: EmbeddedDataFactory, useWorkerFetch: false }).promise;
}

async function initPdfJs() {
  try {
    const workerBytes = await gunzipB64($('pdfjs-worker-gz').textContent.trim());
    const workerUrl = URL.createObjectURL(new Blob([workerBytes], { type: 'text/javascript' }));
    globalThis.pdfjsWorker = await import(workerUrl);

    const mainBytes = await gunzipB64($('pdfjs-gz').textContent.trim());
    const mainUrl = URL.createObjectURL(new Blob([mainBytes], { type: 'text/javascript' }));
    pdfjsLib = await import(mainUrl);
    pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

    setEngine('engineReady');
  } catch (err) {
    setEngine('engineFailed', { message: err.message });
    setStatus(t('engineFailed', { message: err.message }), 'err', 0);
  }
}

async function renderPageToJpeg(page, maxWidth = 900, quality = 0.85) {
  const baseVp = page.getViewport({ scale: 1 });
  const scale = Math.min(2.2, Math.max(0.5, maxWidth / (baseVp.width || 600)));
  const vp = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(vp.width);
  canvas.height = Math.round(vp.height);
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  return new Uint8Array(await blob.arrayBuffer());
}

function triggerDownload(bytes, filename) {
  const blob = new Blob([bytes], { type: 'application/epub+zip' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function cleanBaseName(fileName) {
  return fileName.replace(/\.pdf$/i, '').replace(/[_]+/g, ' ').trim() || t('defaultName');
}

function makeSafeFilename(customName, title, fallbackName) {
  const raw = (customName || title || fallbackName || t('defaultName')).replace(/\.epub$/i, '');
  const base = raw.replace(/[\\/:*?"<>|]/g, '-').trim();
  return (base || t('defaultName')) + '.epub';
}

function refreshSaveHint() {
  const title = metaTitle.value.trim() || cleanBaseName(currentState.fileName);
  const name = makeSafeFilename(metaFileName.value.trim(), title, currentState.fileName);
  currentState.epubName = name;
  if (saveHint) {
    saveHint.innerHTML = `${t('willSaveAs')} <b>${name.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</b>`;
  }
  return name;
}

async function buildAndRender(autoDownload) {
  const title = metaTitle.value.trim() || cleanBaseName(currentState.fileName);
  const language = metaLang.value || 'en';
  const author = metaAuthor.value.trim() || bookStrings(language).unknown;
  const coverJpeg = optCover.checked ? currentState.coverJpeg : null;
  const outName = refreshSaveHint();

  if (coverJpeg) {
    const url = URL.createObjectURL(new Blob([coverJpeg], { type: 'image/jpeg' }));
    coverBox.innerHTML = `<img src="${url}" alt="${t('cover')}"/>`;
  } else {
    coverBox.textContent = t('noCover');
  }

  if (optImageMode.checked && currentState.rawBytes) {
    setStatus(t('imagePreparing'), '', 5);
    const pdf = await openPdf(currentState.rawBytes.slice());
    const imagePages = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      setStatus(t('imagePage', { page: i, total: pdf.numPages }), '', Math.round((i / pdf.numPages) * 85));
      const page = await pdf.getPage(i);
      imagePages.push(await renderPageToJpeg(page, 1072, 0.82));
    }
    setStatus(t('packing'), '', 92);
    const epubBytes = await buildEpubBytes({
      title,
      author,
      language,
      coverJpeg: coverJpeg || imagePages[0],
      imagePages,
    });
    currentState.epubBytes = epubBytes;
    currentState.epubName = outName;
    statsLine.innerHTML = t('imageStats', { pages: pdf.numPages, size: (epubBytes.length / 1024 / 1024).toFixed(2) });
    previewBox.innerHTML = `<p>${t('imageMode', { pages: pdf.numPages })}</p><p>${t('imageNote')}</p>`;
    resultCard.classList.add('active');
    setStatus(autoDownload ? t('downloaded', { name: outName }) : t('ready'), 'ok', 100);
    if (autoDownload) triggerDownload(epubBytes, outName);
    return;
  }

  const analyzed = analyzeAndReflowBook(currentState.pagesLines, {
    cleanHeaders: optClean.checked,
    reflowParagraphs: optReflow.checked,
    detectChapters: optChapters.checked,
    language,
  });

  setStatus(t('packing'), '', 92);
  const epubBytes = await buildEpubBytes({
    title,
    author,
    language,
    chapters: analyzed.chapters,
    coverJpeg,
  });

  currentState.epubBytes = epubBytes;
  currentState.epubName = outName;

  const kb = Math.max(1, Math.round(epubBytes.length / 1024));
  statsLine.innerHTML = t('textStats', { chapters: analyzed.chapters.length, words: analyzed.totalWords.toLocaleString(lang), kb });

  const firstCh = analyzed.chapters[0];
  if (firstCh) {
    const sampleParas = firstCh.paragraphs.slice(0, 4).map((p) => {
      const el = document.createElement('p');
      el.textContent = p;
      return el.outerHTML;
    }).join('');
    const h = document.createElement('p');
    h.textContent = firstCh.title;
    previewBox.innerHTML = h.outerHTML + sampleParas;
  } else {
    previewBox.innerHTML = `<p>${t('noText')}</p>`;
  }

  resultCard.classList.add('active');
  setStatus(autoDownload ? t('downloaded', { name: outName }) : t('ready'), 'ok', 100);
  if (autoDownload) triggerDownload(epubBytes, outName);
}

async function handlePdfFile(file) {
  if (!file) return;
  if (!pdfjsLib) {
    await initPdfJs();
    if (!pdfjsLib) return;
  }

  resultCard.classList.remove('active');
  currentState.fileName = file.name;
  currentState.fileNameEdited = false;
  if (currentState.autoImageMode) {
    optImageMode.checked = false;
    currentState.autoImageMode = false;
  }

  try {
    setStatus(t('reading', { name: file.name }), '', 4);
    const buf = new Uint8Array(await file.arrayBuffer());
    currentState.rawBytes = buf;

    const pdf = await openPdf(buf.slice());
    let pdfTitle = '';
    let pdfAuthor = '';
    try {
      const meta = await pdf.getMetadata();
      pdfTitle = (meta?.info?.Title || '').trim();
      pdfAuthor = (meta?.info?.Author || '').trim();
    } catch {}

    const initialTitle = pdfTitle || cleanBaseName(file.name);
    metaTitle.value = initialTitle;
    metaFileName.value = initialTitle.replace(/[\\/:*?"<>|]/g, '-').trim();
    metaAuthor.value = pdfAuthor || '';

    setStatus(t('makingCover'), '', 8);
    let coverJpeg = null;
    try {
      const p1 = await pdf.getPage(1);
      coverJpeg = await renderPageToJpeg(p1, 900, 0.85);
    } catch {
      coverJpeg = null;
    }
    currentState.coverJpeg = coverJpeg;

    const pagesLines = [];
    let totalChars = 0;
    for (let i = 1; i <= pdf.numPages; i++) {
      const pct = 10 + Math.round((i / pdf.numPages) * 76);
      setStatus(t('readingPage', { page: i, total: pdf.numPages }), '', pct);
      const page = await pdf.getPage(i);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      const lines = extractLinesFromItems(tc.items, vp.width || 600);
      for (const l of lines) totalChars += l.text.length;
      pagesLines.push(lines);
    }
    currentState.pagesLines = pagesLines;

    const avgChars = pdf.numPages ? (totalChars / pdf.numPages) : 0;
    if (avgChars < 25 && !optImageMode.checked) {
      optImageMode.checked = true;
      currentState.autoImageMode = true;
      setStatus(t('scanned'), 'warn', 88);
    }

    await buildAndRender(optAuto.checked);
    if (!optAuto.checked) {
      metaTitle.focus();
      metaTitle.select();
    }
  } catch (err) {
    setStatus(t('error', { message: err?.message || err }), 'err', 0);
  }
}

dropzone.addEventListener('click', () => fileInput.click());
dropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    fileInput.click();
  }
});
dropzone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropzone.classList.add('dragover');
});
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropzone.classList.remove('dragover');
  const file = e.dataTransfer?.files?.[0];
  if (file) handlePdfFile(file);
});
fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  if (file) handlePdfFile(file);
  fileInput.value = '';
});

metaTitle.addEventListener('input', () => {
  if (!currentState.fileNameEdited) {
    metaFileName.value = metaTitle.value.replace(/[\\/:*?"<>|]/g, '-').trim();
  }
  if (currentState.fileName) refreshSaveHint();
});
metaFileName.addEventListener('input', () => {
  currentState.fileNameEdited = metaFileName.value.trim().length > 0;
  if (currentState.fileName) refreshSaveHint();
});

for (const inp of [metaTitle, metaFileName, metaAuthor]) {
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (currentState.pagesLines || currentState.rawBytes)) {
      e.preventDefault();
      downloadBtn.click();
    }
  });
}

for (const chk of [optReflow, optClean, optChapters, optCover]) {
  chk.addEventListener('change', async () => {
    if (currentState.pagesLines && !optImageMode.checked) {
      await buildAndRender(false);
    }
  });
}

downloadBtn.addEventListener('click', async () => {
  if (!currentState.pagesLines && !currentState.rawBytes) return;
  await buildAndRender(true);
});

metaLang.addEventListener('change', async () => {
  bookLangTouched = true;
  if (currentState.pagesLines && !optImageMode.checked) await buildAndRender(false);
});
uiLang.addEventListener('change', () => {
  lang = uiLang.value;
  try { localStorage.setItem('uiLang', lang); } catch {}
  applyLanguage();
  if (currentState.fileName) refreshSaveHint();
});

applyLanguage();
initPdfJs();
