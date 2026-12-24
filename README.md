# PDF to EPUB

Turn a PDF book into an EPUB you can read comfortably on a Kindle or any other e-reader. It is one HTML file: no install, no account, no upload.

<img src="docs/screenshot.png" width="640" alt="The converter after reading a sample book, showing the cover, word count and a text preview.">

## Use it

1. Download [`index.html`](index.html) (use **Download raw file** on GitHub).
2. Open it in a recent version of Chrome or Edge.
3. Drop a PDF on the page, check the title, and press **Save EPUB**.

The interface is in English, with Turkish available from the menu in the corner.

## What it does

- Joins PDF lines into real paragraphs, including words hyphenated across lines
- Removes page numbers and repeated headers and footers
- Finds chapter headings and builds a table of contents
- Uses the first page as the cover
- Detects scanned PDFs and keeps their pages as images

## Privacy

Your book never leaves your computer. The page's Content Security Policy blocks network requests, and an automated test checks that a conversion makes none. You can disconnect from the internet and it still works.

## Limitations

- **No OCR.** Scanned pages become images, so their text cannot be resized or searched.
- **Two-column pages come out mixed.** Lines are read straight across the page, so the columns get interleaved.
- **Pictures inside text PDFs are dropped**, as are tables, footnote links, bold and italics.
- Chapter detection is based on font size and common heading words in English, Turkish and, partly, German. It can miss headings or find false ones.
- DRM-protected files are not supported.

For complex layouts, [Calibre](https://calibre-ebook.com/) offers far more control.

Please convert only books you have the right to copy.

## Development

You need Node.js 22 or newer. There are no npm dependencies.

```sh
node build.mjs     # combine src/ and vendor/ into index.html
npm test           # unit tests, plus real conversions in headless Chrome
npm run samples    # regenerate the sample PDFs
```

The browser tests look for Chrome or Edge in the usual places. Set `CHROME_PATH` if yours is elsewhere. The sample PDFs contain only text written for this project.

## License

[MIT](LICENSE). The embedded PDF.js, OpenJPEG and PDFium components keep their own licenses, listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

This project is not affiliated with Amazon or Mozilla.
