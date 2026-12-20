// Read the text of a PDF with positions, using pdf.js (npm package pdfjs-dist).
// Returns [{ page, x, y, text }], with y growing downwards like on screen.
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

export async function pdfItems(bytes) {
  const doc = await getDocument({ data: new Uint8Array(bytes), useSystemFonts: true, isEvalSupported: false }).promise;
  const items = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const height = page.getViewport({ scale: 1 }).height;
    const content = await page.getTextContent();
    for (const it of content.items) {
      const text = (it.str || '').trim();
      if (!text) continue;
      items.push({ page: p, x: it.transform[4], y: height - it.transform[5], text });
    }
  }
  return items;
}
