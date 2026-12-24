# Third-party software

`index.html` embeds these files. They are unmodified copies from the npm package [`pdfjs-dist` 6.5.438](https://www.npmjs.com/package/pdfjs-dist/v/6.5.438), and are also kept in `vendor/pdfjs/`.

| File | Path in the package | License |
| --- | --- | --- |
| `pdf.min.mjs` | `legacy/build/` | [Apache-2.0](vendor/pdfjs/licenses/LICENSE_PDFJS) (Mozilla PDF.js) |
| `pdf.worker.min.mjs` | `legacy/build/` | [Apache-2.0](vendor/pdfjs/licenses/LICENSE_PDFJS) (Mozilla PDF.js) |
| `openjpeg.wasm` | `wasm/` | [BSD-2-Clause](vendor/pdfjs/licenses/LICENSE_OPENJPEG) (OpenJPEG), [BSD-2-Clause](vendor/pdfjs/licenses/LICENSE_PDFJS_OPENJPEG) (Mozilla build) |
| `jbig2.wasm` | `wasm/` | [BSD-3-Clause](vendor/pdfjs/licenses/LICENSE_JBIG2) (PDFium), [Apache-2.0](vendor/pdfjs/licenses/LICENSE_PDFJS_JBIG2) (Mozilla build) |

SHA-256:

```
522ad2c83bc8a0010e7f0cc60d0892b77c8d2bf2c9702dc12288311d94270f42  pdf.min.mjs
b4c8353ded0d88d2e2009574a29eb4e0c3ff7e942ecdf51ef5f71566a9667f31  pdf.worker.min.mjs
466f45c2a61a698152fb5400c27e56ff2ceb73dcb71fde3fc366a502308eaab0  jbig2.wasm
7ea4b2b04613370ad4e9c1162da750cc88b4b176eac0d0c164b3caff23fc0a46  openjpeg.wasm
```
