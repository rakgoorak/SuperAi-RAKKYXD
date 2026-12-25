import fs from 'node:fs/promises';
import path from 'node:path';
import type { LLMImage } from '@superai-rakkyxd/core';
import { attachmentExtension } from './AttachmentStore.js';
import { tr } from './i18n.js';

const PICTURE_TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
// Pictures grow by a third on the way (base64), and many services stop at about 20 MB for a request.
export const MAX_PICTURE_BYTES = 14 * 1024 * 1024;
const MAX_PICTURES = 10;
// Long enough for a contract or a report, short enough for the memory of an ordinary model.
export const MAX_PDF_TEXT = 60_000;
const MAX_ALL_PDF_TEXT = 120_000;
const MAX_PDF_PAGES = 300;

export interface PdfText { text: string; pages: number; read: number }
const pdfCache = new Map<string, PdfText>();

/** The words in a PDF. Every model can read them; few services accept the PDF itself. */
export async function readPdf(file: string): Promise<PdfText> {
  const { size, mtimeMs } = await fs.stat(file);
  const key = `${file}|${size}|${mtimeMs}`, known = pdfCache.get(key);
  if (known) return known;
  const { extractText, getDocumentProxy } = await import('unpdf');
  // verbosity 0: a damaged file is reported below, not in the app's log.
  const document = await getDocumentProxy(new Uint8Array(await fs.readFile(file)), { verbosity: 0 });
  try {
    const pages = document.numPages, last = Math.min(pages, MAX_PDF_PAGES);
    let text = '', read = 0;
    while (read < last && text.length < MAX_PDF_TEXT) {
      const page = await extractText(document, { pages: [read + 1], mergePages: false });
      // Letters a PDF has no text for arrive as control characters, which some services refuse.
      const words = page.text.join('\n').replace(/[\0-\x08\x0b\x0c\x0e-\x1f]/g, '').trim();
      if (words) text += `${text ? '\n\n' : ''}--- page ${read + 1} ---\n${words}`;
      read++;
      // One page at a time, so a long document does not hold up the rest of the app.
      await new Promise(resolve => setImmediate(resolve));
    }
    const result = { text: text.slice(0, MAX_PDF_TEXT), pages, read };
    pdfCache.set(key, result);
    if (pdfCache.size > 20) pdfCache.delete(pdfCache.keys().next().value!);
    return result;
  } finally { await document.loadingTask?.destroy?.().catch(() => {}); }
}

export interface AttachedFiles { images: LLMImage[]; text: string; notices: string[] }
export interface AttachmentRoom { pictures: number; pictureBytes: number; pdfText: number }
export const attachmentRoom = (): AttachmentRoom => ({ pictures: MAX_PICTURES, pictureBytes: MAX_PICTURE_BYTES, pdfText: MAX_ALL_PDF_TEXT });

/**
 * Attached files as an API model can take them: pictures as they are, a PDF as its text.
 * `earlier`: files of a message from before. What does not fit or is gone is then left out instead of
 * stopping the chat, and the model is told so.
 */
export async function loadAttachments(files: string[], room: AttachmentRoom, earlier = false): Promise<AttachedFiles> {
  const result: AttachedFiles = { images: [], text: '', notices: [] };
  for (const file of files) {
    const name = path.basename(file);
    try {
      const data = await fs.readFile(file).catch(() => { throw new Error(tr`ไม่พบไฟล์แนบ ${name} แล้ว แนบใหม่อีกครั้ง`); });
      const kind = attachmentExtension(data);
      if (kind && PICTURE_TYPES[kind]) {
        if (!room.pictures) throw new Error(tr`ส่งรูปให้ AI แบบ API ได้ครั้งละไม่เกิน ${MAX_PICTURES} รูป`);
        if (data.length > room.pictureBytes) throw new Error(tr`รูปที่แนบรวมกันใหญ่เกิน ${MAX_PICTURE_BYTES / 1024 / 1024} MB ย่อรูปหรือส่งทีละน้อยแล้วลองใหม่`);
        room.pictures--; room.pictureBytes -= data.length;
        result.images.push({ type: PICTURE_TYPES[kind], data: data.toString('base64') });
        result.text += `\n\n[Attached picture: ${name}]`;
      } else if (kind === 'pdf') {
        const pdf = await readPdf(file).catch(() => { throw new Error(tr`เปิด ${name} ไม่ได้ ไฟล์อาจเสียหรือตั้งรหัสผ่านไว้`); });
        if (!pdf.text) throw new Error(tr`${name} ไม่มีข้อความให้อ่าน น่าจะเป็นภาพสแกน ลองแนบหน้าที่ต้องการเป็นรูปแทน`);
        if (!room.pdfText) throw new Error(tr("ไฟล์ PDF ที่แนบยาวเกินไป ส่งทีละไฟล์แล้วลองใหม่"));
        const text = pdf.text.slice(0, room.pdfText);
        room.pdfText -= text.length;
        const whole = pdf.read === pdf.pages && text.length === pdf.text.length && text.length < MAX_PDF_TEXT;
        if (!whole && !earlier) result.notices.push(tr`${name} ยาว ${pdf.pages} หน้า ส่งให้ AI อ่านเฉพาะช่วงต้น ถ้าต้องการส่วนหลังให้แยกไฟล์แล้วแนบใหม่`);
        result.text += `\n\n[Attached PDF: ${name}, ${pdf.pages} pages${whole ? '' : ', only the beginning is included'}]\n${text}\n[End of ${name}]`;
      } else throw new Error(tr`${name} ไม่ใช่รูปหรือ PDF ที่รองรับ`);
    } catch (error) {
      if (!earlier) throw error;
      result.text += `\n\n[Attached earlier, no longer included: ${name}]`;
    }
  }
  return result;
}
