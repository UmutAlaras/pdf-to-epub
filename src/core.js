const TE = new TextEncoder();

// Words written into the EPUB itself. They follow the book language, not the interface language.
const BOOK_STRINGS = {
  en: { text: 'Text', chapter: 'Chapter', page: 'Page', pageShort: 'p.', cover: 'Cover', contents: 'Contents', unknown: 'Unknown', untitled: 'Untitled book', empty: '(No text found)' },
  tr: { text: 'Metin', chapter: 'Bölüm', page: 'Sayfa', pageShort: 's.', cover: 'Kapak', contents: 'İçindekiler', unknown: 'Bilinmiyor', untitled: 'Adsız Kitap', empty: '(Metin bulunamadı)' },
  de: { text: 'Text', chapter: 'Kapitel', page: 'Seite', pageShort: 'S.', cover: 'Umschlag', contents: 'Inhalt', unknown: 'Unbekannt', untitled: 'Unbenanntes Buch', empty: '(Kein Text gefunden)' },
};

export function bookStrings(language) {
  return BOOK_STRINGS[language] || BOOK_STRINGS.en;
}

export function sanitizeXmlText(str) {
  if (!str) return '';
  let out = '';
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code < 0x20 && code !== 0x09 && code !== 0x0A && code !== 0x0D) continue;
    if (code === 0x7F) continue;
    if (code >= 0xD800 && code <= 0xDBFF) {
      if (i + 1 < str.length) {
        const low = str.charCodeAt(i + 1);
        if (low >= 0xDC00 && low <= 0xDFFF) {
          out += str[i] + str[i + 1];
          i++;
        }
      }
      continue;
    }
    if (code >= 0xDC00 && code <= 0xDFFF) continue;
    out += str[i];
  }
  return out;
}

export function escapeXml(str) {
  return sanitizeXmlText(String(str || ''))
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

async function deflateRaw(bytes) {
  if (typeof CompressionStream !== 'function') return null;
  try {
    const cs = new CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    const writeAll = (async () => {
      await writer.write(bytes);
      await writer.close();
    })();
    const chunks = [];
    const reader = cs.readable.getReader();
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.length;
    }
    await writeAll;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.length;
    }
    return out;
  } catch {
    return null;
  }
}

function dosTimeDate(d) {
  const year = Math.max(1980, d.getFullYear());
  const time = ((d.getHours() & 0x1F) << 11) | ((d.getMinutes() & 0x3F) << 5) | ((d.getSeconds() >> 1) & 0x1F);
  const date = (((year - 1980) & 0x7F) << 9) | (((d.getMonth() + 1) & 0x0F) << 5) | (d.getDate() & 0x1F);
  return { time, date };
}

export async function createZip(entries) {
  const now = dosTimeDate(new Date());
  const prepared = [];
  let localTotal = 0;
  let cdTotal = 0;

  for (const entry of entries) {
    const nameBytes = TE.encode(entry.name);
    const rawBytes = typeof entry.data === 'string' ? TE.encode(entry.data) : entry.data;
    const crc = crc32(rawBytes);
    let compBytes = rawBytes;
    let method = 0;
    if (entry.compress) {
      const deflated = await deflateRaw(rawBytes);
      if (deflated && deflated.length < rawBytes.length) {
        compBytes = deflated;
        method = 8;
      }
    }
    prepared.push({
      nameBytes,
      rawSize: rawBytes.length,
      compSize: compBytes.length,
      compBytes,
      crc,
      method,
      offset: localTotal,
    });
    localTotal += 30 + nameBytes.length + compBytes.length;
    cdTotal += 46 + nameBytes.length;
  }

  const out = new Uint8Array(localTotal + cdTotal + 22);
  const view = new DataView(out.buffer);
  let pos = 0;

  for (const p of prepared) {
    view.setUint32(pos, 0x04034B50, true);
    view.setUint16(pos + 4, 20, true);
    view.setUint16(pos + 6, 0x0800, true);
    view.setUint16(pos + 8, p.method, true);
    view.setUint16(pos + 10, now.time, true);
    view.setUint16(pos + 12, now.date, true);
    view.setUint32(pos + 14, p.crc, true);
    view.setUint32(pos + 18, p.compSize, true);
    view.setUint32(pos + 22, p.rawSize, true);
    view.setUint16(pos + 26, p.nameBytes.length, true);
    view.setUint16(pos + 28, 0, true);
    pos += 30;
    out.set(p.nameBytes, pos);
    pos += p.nameBytes.length;
    out.set(p.compBytes, pos);
    pos += p.compBytes.length;
  }

  const cdOffset = pos;
  for (const p of prepared) {
    view.setUint32(pos, 0x02014B50, true);
    view.setUint16(pos + 4, 20, true);
    view.setUint16(pos + 6, 20, true);
    view.setUint16(pos + 8, 0x0800, true);
    view.setUint16(pos + 10, p.method, true);
    view.setUint16(pos + 12, now.time, true);
    view.setUint16(pos + 14, now.date, true);
    view.setUint32(pos + 16, p.crc, true);
    view.setUint32(pos + 20, p.compSize, true);
    view.setUint32(pos + 24, p.rawSize, true);
    view.setUint16(pos + 28, p.nameBytes.length, true);
    view.setUint16(pos + 30, 0, true);
    view.setUint16(pos + 32, 0, true);
    view.setUint16(pos + 34, 0, true);
    view.setUint16(pos + 36, 0, true);
    view.setUint32(pos + 38, 0, true);
    view.setUint32(pos + 42, p.offset, true);
    pos += 46;
    out.set(p.nameBytes, pos);
    pos += p.nameBytes.length;
  }

  view.setUint32(pos, 0x06054B50, true);
  view.setUint16(pos + 4, 0, true);
  view.setUint16(pos + 6, 0, true);
  view.setUint16(pos + 8, prepared.length, true);
  view.setUint16(pos + 10, prepared.length, true);
  view.setUint32(pos + 12, cdTotal, true);
  view.setUint32(pos + 16, cdOffset, true);
  view.setUint16(pos + 20, 0, true);
  return out;
}

function median(nums) {
  if (!nums.length) return 0;
  const s = nums.slice().sort((a, b) => a - b);
  const mid = s.length >> 1;
  return (s.length & 1) ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function extractLinesFromItems(items, pageWidth = 600) {
  const tokens = [];
  for (const it of items) {
    if (!it || typeof it.str !== 'string') continue;
    const raw = it.str.replace(/\u00A0/g, ' ');
    if (raw.trim() === '') continue;
    const tr = it.transform || [12, 0, 0, 12, 0, 0];
    const fs = Math.max(4, Math.hypot(tr[0], tr[1]) || it.height || 11);
    const x = tr[4] || 0;
    const y = tr[5] || 0;
    const w = Math.max(0, it.width || 0);
    tokens.push({ text: raw, x, y, w, fs });
  }
  if (!tokens.length) return [];

  tokens.sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const tok of tokens) {
    const tol = Math.max(2.5, tok.fs * 0.45);
    let target = null;
    for (let i = lines.length - 1; i >= Math.max(0, lines.length - 6); i--) {
      if (Math.abs(lines[i].y - tok.y) <= tol) {
        target = lines[i];
        break;
      }
    }
    if (!target) {
      target = { y: tok.y, tokens: [] };
      lines.push(target);
    }
    target.tokens.push(tok);
  }

  lines.sort((a, b) => b.y - a.y);
  const out = [];
  for (const line of lines) {
    line.tokens.sort((a, b) => a.x - b.x);
    let text = '';
    let prevEnd = null;
    let minX = Infinity;
    let maxX = 0;
    const sizes = [];
    for (const tok of line.tokens) {
      const clean = tok.text.replace(/\s+/g, ' ');
      const trimmedLeft = clean.replace(/^\s+/, '');
      if (!trimmedLeft) continue;
      if (prevEnd !== null) {
        const gap = tok.x - prevEnd;
        const spaceGap = Math.max(1.2, tok.fs * 0.18);
        if (gap > spaceGap && !text.endsWith(' ') && !clean.startsWith(' ')) {
          text += ' ';
        }
      }
      text += (text === '' ? trimmedLeft : clean);
      prevEnd = Math.max(prevEnd ?? 0, tok.x + tok.w);
      minX = Math.min(minX, tok.x);
      maxX = Math.max(maxX, tok.x + tok.w);
      sizes.push(tok.fs);
    }
    const finalText = text.replace(/\s+/g, ' ').trim();
    if (finalText) {
      out.push({
        text: finalText,
        y: line.y,
        x0: minX,
        x1: maxX,
        fs: median(sizes),
        pageWidth,
      });
    }
  }
  return out;
}

const PAGE_NUM_RE = /^(?:[-–—]\s*)?\d{1,5}(?:\s*[-–—])?$|^(?:sayfa|page|seite|s\.?|p\.?)\s*\d{1,5}(?:\s*(?:\/|of|de|von)\s*\d{1,5})?$/i;

function normalizeHeaderFooter(text) {
  return text.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
}

const CHAPTER_RE = /^(?:(?:bölüm|kapitel|kısım|kisim|ünite|unite|chapter|part|section|book)\s+(?:\d+|[ivxlcdm]+)\b|(?:önsöz|onsoz|giriş|giris|sunuş|sunus|ön\s*söz|sonuç|sonuc|ekler|kaynakça|kaynakca|içindekiler|icindekiler|prologue|epilogue|preface|introduction|conclusion|appendix)(?![\p{L}\p{N}])|[IVXLCDM]{1,6}(?:\s*[.:—-]\s+.*)?$)/iu;

const LOWER_LETTER_RE = /^[a-zçğıöşüäâêîôû]/;
const SENTENCE_END_RE = /[.!?…"”»')\]\:]\s*$/;
const DIALOG_START_RE = /^[-–—•*]\s+/;

export function analyzeAndReflowBook(pagesLines, options = {}) {
  const {
    cleanHeaders = true,
    reflowParagraphs = true,
    detectChapters = true,
    chunkPages = 25,
    language = 'en',
  } = options;
  const words = bookStrings(language);

  const repeatedEdges = new Set();
  if (cleanHeaders && pagesLines.length >= 4) {
    const edgeCounts = new Map();
    for (const lines of pagesLines) {
      if (!lines.length) continue;
      const seenOnPage = new Set();
      const candidates = [
        ...lines.slice(0, 2),
        ...lines.slice(Math.max(0, lines.length - 2)),
      ];
      for (const l of candidates) {
        if (l.text.length > 90) continue;
        const key = normalizeHeaderFooter(l.text);
        if (!key || seenOnPage.has(key)) continue;
        seenOnPage.add(key);
        edgeCounts.set(key, (edgeCounts.get(key) || 0) + 1);
      }
    }
    const minCount = Math.max(3, Math.ceil(pagesLines.length * 0.25));
    for (const [k, count] of edgeCounts.entries()) {
      if (count >= minCount) repeatedEdges.add(k);
    }
  }

  const allFontSizes = [];
  const allDys = [];
  const allLefts = [];
  const allRights = [];

  const cleanedPages = pagesLines.map((lines) => {
    const filtered = [];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (cleanHeaders) {
        const atEdge = i < 2 || i >= lines.length - 2;
        if (atEdge && PAGE_NUM_RE.test(l.text)) continue;
        if (atEdge && repeatedEdges.has(normalizeHeaderFooter(l.text))) continue;
      }
      filtered.push(l);
      if (l.text.length > 18) {
        allFontSizes.push(l.fs);
        allLefts.push(l.x0);
        allRights.push(l.x1);
      }
    }
    for (let i = 1; i < filtered.length; i++) {
      const dy = filtered[i - 1].y - filtered[i].y;
      if (dy > 2 && dy < filtered[i].fs * 3.2) allDys.push(dy);
    }
    return filtered;
  });

  const bodyFs = median(allFontSizes) || 11;
  const medianDy = median(allDys) || (bodyFs * 1.3);
  const leftMargin = allLefts.length ? allLefts.slice().sort((a, b) => a - b)[Math.floor(allLefts.length * 0.15)] : 50;
  const rightEdge = allRights.length ? allRights.slice().sort((a, b) => a - b)[Math.floor(allRights.length * 0.85)] : 500;
  const textWidth = Math.max(120, rightEdge - leftMargin);

  const isHeading = (line, prevLine, nextLine) => {
    if (!detectChapters) return false;
    const t = line.text;
    if (t.length < 2 || t.length > 120) return false;
    if (/[.!?,;]\s*$/.test(t) && t.length > 45) return false;
    const bigFont = line.fs >= bodyFs * 1.24;
    const patternMatch = CHAPTER_RE.test(t);
    const isolated = (!prevLine || (prevLine.y - line.y) > medianDy * 1.35) &&
                     (!nextLine || (line.y - nextLine.y) > medianDy * 1.35);
    if (bigFont && t.length <= 95) return true;
    if (patternMatch && (bigFont || line.fs >= bodyFs * 1.05 || isolated)) return true;
    return false;
  };

  const events = [];
  for (let pIdx = 0; pIdx < cleanedPages.length; pIdx++) {
    const lines = cleanedPages[pIdx];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const prev = i > 0 ? lines[i - 1] : null;
      const next = i + 1 < lines.length ? lines[i + 1] : null;
      if (isHeading(l, prev, next)) {
        events.push({ type: 'heading', text: l.text, pageIdx: pIdx });
      } else {
        events.push({
          type: 'line',
          text: l.text,
          line: l,
          prevLine: prev,
          newPage: i === 0 && pIdx > 0,
          pageIdx: pIdx,
        });
      }
    }
  }

  const rawChapters = [];
  let current = { title: words.text, startPage: 0, items: [] };

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev.type === 'heading') {
      let headingTitle = ev.text;
      if (i + 1 < events.length && events[i + 1].type === 'heading' && events[i + 1].pageIdx === ev.pageIdx) {
        const nextTitle = events[i + 1].text;
        if ((headingTitle.length + nextTitle.length) < 110) {
          headingTitle = headingTitle + ' — ' + nextTitle;
          i++;
        }
      }
      if (current.items.length > 0) {
        rawChapters.push(current);
      }
      current = { title: headingTitle, startPage: ev.pageIdx, items: [] };
    } else {
      current.items.push(ev);
    }
  }
  if (current.items.length > 0 || rawChapters.length === 0) {
    rawChapters.push(current);
  }

  let chaptersSource = rawChapters;
  if (rawChapters.length === 1 && cleanedPages.length > 35) {
    const chunked = [];
    let partIdx = 1;
    let bucket = { title: `${words.chapter} 1`, items: [] };
    let bucketStartPage = 0;
    for (const ev of rawChapters[0].items) {
      if (ev.pageIdx - bucketStartPage >= chunkPages && bucket.items.length > 0) {
        chunked.push(bucket);
        partIdx++;
        bucketStartPage = ev.pageIdx;
        bucket = { title: `${words.chapter} ${partIdx} (${words.pageShort} ${ev.pageIdx + 1})`, items: [] };
      }
      bucket.items.push(ev);
    }
    if (bucket.items.length > 0 || chunked.length === 0) chunked.push(bucket);
    chaptersSource = chunked;
  }

  const chapters = chaptersSource.map((ch, idx) => {
    const paragraphs = [];
    let buf = '';
    let prevEv = null;

    const flush = () => {
      const clean = buf.replace(/\s+/g, ' ').trim();
      if (clean) paragraphs.push(clean);
      buf = '';
    };

    const appendLine = (text) => {
      if (!buf) {
        buf = text;
        return;
      }
      if (/[^\s\u00AD][-\u00AD]$/.test(buf) && LOWER_LETTER_RE.test(text)) {
        buf = buf.slice(0, -1) + text;
      } else {
        buf += ' ' + text;
      }
    };

    for (const ev of ch.items) {
      if (!reflowParagraphs) {
        paragraphs.push(ev.text);
        continue;
      }
      if (!buf) {
        appendLine(ev.text);
        prevEv = ev;
        continue;
      }
      const l = ev.line;
      const prevL = ev.prevLine;
      let startNewPara = false;

      if (DIALOG_START_RE.test(ev.text)) {
        startNewPara = true;
      } else if (!ev.newPage && prevL) {
        const dy = prevL.y - l.y;
        const indented = (l.x0 - leftMargin) >= bodyFs * 1.1;
        const prevShort = (prevL.x1 - leftMargin) < textWidth * 0.80 && SENTENCE_END_RE.test(buf);
        if (dy > medianDy * 1.32 || (indented && SENTENCE_END_RE.test(buf)) || prevShort) {
          startNewPara = true;
        }
      } else if (ev.newPage && SENTENCE_END_RE.test(buf) && prevEv) {
        const indented = (l.x0 - leftMargin) >= bodyFs * 1.1;
        if (indented) startNewPara = true;
      }

      if (startNewPara) {
        flush();
        appendLine(ev.text);
      } else {
        appendLine(ev.text);
      }
      prevEv = ev;
    }
    flush();

    return {
      id: `ch${String(idx + 1).padStart(3, '0')}`,
      href: `ch${String(idx + 1).padStart(3, '0')}.xhtml`,
      title: ch.title || `${words.chapter} ${idx + 1}`,
      paragraphs,
    };
  }).filter((c) => c.paragraphs.length > 0);

  const totalWords = chapters.reduce((sum, ch) => sum + ch.paragraphs.reduce((s, p) => s + (p ? p.split(/\s+/).length : 0), 0), 0);
  return {
    chapters,
    bodyFontSize: bodyFs,
    strippedEdges: repeatedEdges.size,
    totalWords,
  };
}

function makeUuid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return '00000000-0000-4000-8000-000000000001';
}

const EPUB_CSS = `body {
  font-family: Georgia, "Times New Roman", serif;
  line-height: 1.55;
  margin: 0;
  padding: 0 2%;
}
h1, h2 {
  font-weight: bold;
  line-height: 1.25;
  margin: 1.2em 0 0.8em;
  page-break-after: avoid;
}
p {
  margin: 0 0 0.45em;
  text-indent: 1.2em;
  text-align: justify;
}
p.first {
  text-indent: 0;
}
.cover-page {
  text-align: center;
  margin: 0;
  padding: 0;
}
.cover-page img {
  max-width: 100%;
  max-height: 98vh;
  height: auto;
}
.page-img {
  text-align: center;
  margin: 0;
  padding: 0;
  page-break-after: always;
}
.page-img img {
  max-width: 100%;
  height: auto;
}
nav#toc ol {
  padding-left: 1.2em;
}
nav#toc li {
  margin-bottom: 0.4em;
}
`;

export async function buildEpubBytes(spec) {
  const {
    language = 'en',
    title = bookStrings(language).untitled,
    author = bookStrings(language).unknown,
    chapters = [],
    coverJpeg = null,
    imagePages = null,
    uuid = makeUuid(),
  } = spec;

  const words = bookStrings(language);
  const modifiedIso = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const safeTitle = escapeXml(title);
  const safeAuthor = escapeXml(author || words.unknown);
  const safeLang = escapeXml(language || 'en');

  const zipEntries = [
    { name: 'mimetype', data: 'application/epub+zip', compress: false },
    {
      name: 'META-INF/container.xml',
      data: `<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`,
      compress: true,
    },
    { name: 'OEBPS/styles.css', data: EPUB_CSS, compress: true },
  ];

  const manifestItems = [
    `<item id="css" href="styles.css" media-type="text/css"/>`,
    `<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>`,
    `<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>`,
  ];
  const spineItems = [];
  const navEntries = [];
  let coverMeta = '';

  if (coverJpeg && coverJpeg.length > 0) {
    coverMeta = `<meta name="cover" content="cover-image"/>`;
    manifestItems.push(`<item id="cover-image" href="cover.jpg" media-type="image/jpeg" properties="cover-image"/>`);
    manifestItems.push(`<item id="cover-page" href="cover.xhtml" media-type="application/xhtml+xml"/>`);
    spineItems.push(`<itemref idref="cover-page"/>`);
    zipEntries.push({ name: 'OEBPS/cover.jpg', data: coverJpeg, compress: false });
    zipEntries.push({
      name: 'OEBPS/cover.xhtml',
      data: `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${safeLang}">
<head>
  <meta charset="utf-8"/>
  <title>${words.cover}</title>
  <link rel="stylesheet" type="text/css" href="styles.css"/>
</head>
<body class="cover-page">
  <img src="cover.jpg" alt="${safeTitle}"/>
</body>
</html>`,
      compress: true,
    });
  }

  if (imagePages && imagePages.length > 0) {
    for (let i = 0; i < imagePages.length; i++) {
      const num = String(i + 1).padStart(4, '0');
      const imgHref = `img_${num}.jpg`;
      const xhtmlHref = `page_${num}.xhtml`;
      manifestItems.push(`<item id="img_${num}" href="${imgHref}" media-type="image/jpeg"/>`);
      manifestItems.push(`<item id="pg_${num}" href="${xhtmlHref}" media-type="application/xhtml+xml"/>`);
      spineItems.push(`<itemref idref="pg_${num}"/>`);
      if (i === 0 || i % 10 === 0) {
        navEntries.push({ href: xhtmlHref, title: `${words.page} ${i + 1}` });
      }
      zipEntries.push({ name: `OEBPS/${imgHref}`, data: imagePages[i], compress: false });
      zipEntries.push({
        name: `OEBPS/${xhtmlHref}`,
        data: `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${safeLang}">
<head>
  <meta charset="utf-8"/>
  <title>${words.page} ${i + 1}</title>
  <link rel="stylesheet" type="text/css" href="styles.css"/>
</head>
<body class="page-img">
  <img src="${imgHref}" alt="${words.page} ${i + 1}"/>
</body>
</html>`,
        compress: true,
      });
    }
  } else {
    const effectiveChapters = chapters.length ? chapters : [{ id: 'ch001', href: 'ch001.xhtml', title: title, paragraphs: [words.empty] }];
    for (let i = 0; i < effectiveChapters.length; i++) {
      const ch = effectiveChapters[i];
      const id = ch.id || `ch${String(i + 1).padStart(3, '0')}`;
      const href = ch.href || `${id}.xhtml`;
      const chTitle = escapeXml(ch.title || `${words.chapter} ${i + 1}`);
      manifestItems.push(`<item id="${id}" href="${href}" media-type="application/xhtml+xml"/>`);
      spineItems.push(`<itemref idref="${id}"/>`);
      navEntries.push({ href, title: ch.title || `${words.chapter} ${i + 1}` });

      const bodyParas = ch.paragraphs
        .map((p, pIdx) => `  <p${pIdx === 0 ? ' class="first"' : ''}>${escapeXml(p)}</p>`)
        .join('\n');

      zipEntries.push({
        name: `OEBPS/${href}`,
        data: `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${safeLang}">
<head>
  <meta charset="utf-8"/>
  <title>${chTitle}</title>
  <link rel="stylesheet" type="text/css" href="styles.css"/>
</head>
<body>
  <h1>${chTitle}</h1>
${bodyParas}
</body>
</html>`,
        compress: true,
      });
    }
  }

  const navLis = navEntries
    .map((n) => `      <li><a href="${escapeXml(n.href)}">${escapeXml(n.title)}</a></li>`)
    .join('\n');

  zipEntries.push({
    name: 'OEBPS/nav.xhtml',
    data: `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${safeLang}">
<head>
  <meta charset="utf-8"/>
  <title>${words.contents}</title>
  <link rel="stylesheet" type="text/css" href="styles.css"/>
</head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>${words.contents}</h1>
    <ol>
${navLis}
    </ol>
  </nav>
</body>
</html>`,
    compress: true,
  });

  const ncxPoints = navEntries
    .map((n, idx) => `    <navPoint id="navPoint-${idx + 1}" playOrder="${idx + 1}">
      <navLabel><text>${escapeXml(n.title)}</text></navLabel>
      <content src="${escapeXml(n.href)}"/>
    </navPoint>`)
    .join('\n');

  zipEntries.push({
    name: 'OEBPS/toc.ncx',
    data: `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="urn:uuid:${escapeXml(uuid)}"/>
    <meta name="dtb:depth" content="1"/>
    <meta name="dtb:totalPageCount" content="0"/>
    <meta name="dtb:maxPageNumber" content="0"/>
  </head>
  <docTitle><text>${safeTitle}</text></docTitle>
  <navMap>
${ncxPoints}
  </navMap>
</ncx>`,
    compress: true,
  });

  zipEntries.push({
    name: 'OEBPS/content.opf',
    data: `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="bookid" version="3.0" xml:lang="${safeLang}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">urn:uuid:${escapeXml(uuid)}</dc:identifier>
    <dc:title>${safeTitle}</dc:title>
    <dc:creator>${safeAuthor}</dc:creator>
    <dc:language>${safeLang}</dc:language>
    <meta property="dcterms:modified">${modifiedIso}</meta>
    ${coverMeta}
  </metadata>
  <manifest>
    ${manifestItems.join('\n    ')}
  </manifest>
  <spine toc="ncx">
    ${spineItems.join('\n    ')}
  </spine>
</package>`,
    compress: true,
  });

  return await createZip(zipEntries);
}

if (typeof globalThis !== 'undefined') {
  globalThis.__PDF_TO_EPUB_CORE__ = {
    sanitizeXmlText,
    escapeXml,
    crc32,
    createZip,
    extractLinesFromItems,
    analyzeAndReflowBook,
    buildEpubBytes,
    bookStrings,
  };
}
