// Downloads the newest class routine, final exam routine and seat plan file
// of every department into samples/, so a new file layout can be studied and
// the parsers taught to read it. Run by hand from the Actions tab
// (.github/workflows/collect-samples.yml); the files stay in a short-lived
// workflow artifact and are never committed.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { pdfItems } from './pdf-lines.mjs';
import { readXlsx } from '../js/xlsx-reader.js';
import { noticeList, listedType, isRecent, attachedFiles } from './update-from-website.mjs';

const ROOT = new URL('../', import.meta.url);
const config = JSON.parse(readFileSync(new URL('tools/sources.json', ROOT)));
const departments = JSON.parse(readFileSync(new URL('data/departments.json', ROOT)));
const HEADERS = { 'User-Agent': 'RoutineMate routine updater (student project)' };
const get = url => fetch(url, { headers: HEADERS }).then(r => (r.ok ? r : null)).catch(() => null);

mkdirSync(new URL('samples/', ROOT), { recursive: true });
const index = [];
for (const dept of departments) {
  if (!dept.notice) continue;
  const res = await get(config.site + config.deptNoticePage.replace('{dept}', dept.notice));
  if (!res) continue;
  const html = await res.text();
  // a short look at the page, to see how notices are listed there
  if (process.env.DUMP) {
    const at = html.search(/Latest Notice/i);
    console.log(`@@HTML ${dept.id} ` + html.slice(at, at + 2500).replace(/\s+/g, ' '));
  }
  const done = new Set();
  for (const n of noticeList(html)) {
    const type = isRecent(n) && listedType(n);
    if (!type || done.has(type)) continue;
    done.add(type);
    const url = config.site + config.noticePage.replace('{id}', n.id);
    const page = await get(url);
    if (!page) continue;
    let i = 0;
    for (const f of attachedFiles(await page.text(), url)) {
      const file = await get(f);
      if (!file) continue;
      const buf = new Uint8Array(await file.arrayBuffer());
      const head = new TextDecoder().decode(buf.slice(0, 4));
      const ext = head.startsWith('%PDF') ? 'pdf' : head.startsWith('PK') ? 'xlsx' : 'bin';
      const name = `${dept.id}_${type}_${i++}.${ext}`;
      writeFileSync(new URL(`samples/${name}`, ROOT), buf);
      index.push({ dept: dept.id, type, notice: n.id, title: n.title, date: n.date, file: f, name });
      console.log(name, '<-', n.title);
      if (process.env.DUMP && ext === 'pdf') {
        console.log(`@@FILE ${name}`);
        for (const it of await pdfItems(buf)) console.log(`@@ ${it.page}|${Math.round(it.x)}|${Math.round(it.y)}|${it.text}`);
      } else if (process.env.DUMP && ext === 'xlsx') {
        console.log(`@@FILE ${name}`);
        for (const sh of await readXlsx(buf.buffer)) {
          console.log(`@@SHEET ${sh.name}`);
          for (const r of sh.rows.slice(0, 400)) console.log('@@ ' + r.map(v => v ?? '').join('\t'));
        }
      }
    }
  }
}
writeFileSync(new URL('samples/index.json', ROOT), JSON.stringify(index, null, 1));
