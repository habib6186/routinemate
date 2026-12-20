// Checks the university's public notice pages for a new class routine, exam
// routine or seat plan, rebuilds the app's data from it, and refreshes the
// faculty list (initials, names, photos) from the public faculty pages.
// Run by GitHub Actions every 3 hours (.github/workflows/update-routine.yml),
// or by hand: node tools/update-from-website.mjs
//
// Only public pages and their attached files are read. Nothing behind a login.
//
// How it works:
//   1. Each department has a notice page (/department-notice/cse, the
//      "notice" name in data/departments.json). It finds the newest class
//      routine, final exam routine and seat plan listed there.
//   2. If that notice is new since the last run, it opens the notice
//      (/noticed/4046) and downloads the attached PDF or Excel file.
//   3. The file is parsed with the same code the app uses, and that
//      department's data/<dept>/*.json is rewritten.
//   4. The workflow commits the change; the app picks it up the next time it opens.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readXlsx } from '../js/xlsx-reader.js';
import { parseRoutine } from '../js/parser.js';
import { parseExamGrid, parseExamPdfItems, parseListExamPdfItems, parseSeatPlan } from '../js/exam-parser.js';
import { parseClassRoutinePdfItems, parseLtsRoutinePdfItems, parseSeatPlanPdfItems } from '../js/pdf-routine.js';
import { parseFacultyDirectory, parseFacultyProfile, parseInitialsTable, itemsToTable, buildFaculty } from '../js/faculty.js';
import { pdfItems } from './pdf-lines.mjs';
import { pdfItemsToSheets } from './pdf-rows.mjs';

const ROOT = new URL('../', import.meta.url);
const config = JSON.parse(readFileSync(new URL('tools/sources.json', ROOT)));
const departments = JSON.parse(readFileSync(new URL('data/departments.json', ROOT)));
const STATE_FILE = new URL('data/update-state.json', ROOT);
const state = existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE)) : { lastNotice: config.startAfterNotice, found: {} };
const HEADERS = { 'User-Agent': 'RoutineMate routine updater (student project)' };

const readJson = (path, fallback) => (existsSync(new URL(path, ROOT)) ? JSON.parse(readFileSync(new URL(path, ROOT))) : fallback);
const writeJson = (path, value) => {
  const url = new URL(path, ROOT);
  mkdirSync(dirname(fileURLToPath(url)), { recursive: true });
  writeFileSync(url, JSON.stringify(value));
};
const today = () => new Date().toISOString().slice(0, 10);

export function noticeTitle(html) {
  const h = html.match(/<title>([\s\S]*?)<\/title>/i) || html.match(/<h[12][^>]*>([\s\S]*?)<\/h[12]>/i);
  return h ? h[1].replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim() : '';
}

export function attachedFiles(html, base) {
  const links = [...html.matchAll(/href\s*=\s*["']([^"']+)["']/gi)].map(m => m[1])
    .filter(h => /noticeFile|download-file/i.test(h));
  return [...new Set(links.map(h => new URL(h.replace(/ /g, '%20'), base).href))];
}

// The department a notice title is about. When several match ("Software
// Engineering" also contains "Engineering"), the longest matching text wins.
export function departmentFor(title, depts = departments) {
  let best = null, bestLen = 0;
  for (const d of depts) {
    const m = title.match(new RegExp(d.match, 'i'));
    if (m && m[0].length > bestLen) { best = d; bestLen = m[0].length; }
  }
  return best;
}

export function noticeType(title) {
  if (new RegExp(config.seatPlan, 'i').test(title)) return 'seat';
  if (new RegExp(config.examRoutine, 'i').test(title)) return 'exam';
  if (new RegExp(config.classRoutine, 'i').test(title)) return 'class';
  return null;
}

async function get(url) {
  const res = await fetch(url, { headers: HEADERS, redirect: 'follow' });
  return res.ok ? res : null;
}

// Read a downloaded file as sheets (xlsx) or positioned text (pdf).
async function readFile(buf) {
  const head = new TextDecoder().decode(buf.slice(0, 5));
  if (head.startsWith('PK')) return { kind: 'xlsx', sheets: await readXlsx(buf) };
  if (head.startsWith('%PDF')) return { kind: 'pdf', items: await pdfItems(buf) };
  return null;
}

// A seat plan belongs to one exam routine. When a new routine comes (next
// semester), an old seat plan whose dates are not in it is dropped, so last
// semester's rooms are never shown for this semester's exams.
export function seatsFor(seats = [], exams = []) {
  const dates = new Set(exams.map(e => e.date));
  return seats.length && seats.some(x => dates.has(x.date)) ? seats : [];
}

// exams with a date, a start time and a batch or section are usable
const goodExams = p => p.exams.filter(e => e.date && e.start && (e.batch || e.sections?.length)).length;

function best(tries, score) {
  let top = null, topScore = -1;
  for (const t of tries) {
    let r;
    try { r = t(); } catch { continue; }
    const sc = score(r);
    if (sc > topScore) { top = r; topScore = sc; }
  }
  return top;
}

async function handle(dept, type, notice, fileUrl) {
  const res = await get(fileUrl);
  if (!res) return false;
  const file = await readFile(await res.arrayBuffer());
  if (!file) return false;
  const meta = { title: notice.title, updated: today(), source: notice.url };

  if (type === 'class') {
    // Departments lay their routines out differently; try each reader and
    // keep the one that finds the most classes.
    const tries = file.kind === 'xlsx' ? [() => parseRoutine(file.sheets)]
      : [() => parseClassRoutinePdfItems(file.items), () => parseLtsRoutinePdfItems(file.items), () => parseRoutine(pdfItemsToSheets(file.items))];
    const parsed = best(tries, p => p.entries.length);
    // a handful of classes means the layout was misread, not a real routine
    // a handful of classes, or classes with no section, means the layout was
    // misread; better no routine than a wrong one
    const n = parsed?.entries.length || 0;
    const roomLooksLikeCourse = parsed?.entries.filter(e => /[A-Z]{2,4}\s?\d{3}/.test(e.room)).length || 0;
    if (n < 20 || parsed.entries.filter(e => e.section).length < 0.6 * n || roomLooksLikeCourse > 0.2 * n) { console.log(`  could not read the classes in ${fileUrl} (${n})`); return false; }
    writeJson(dept.file, { meta, ...parsed });
    console.log(`  class routine: ${parsed.entries.length} classes`);
  } else {
    const current = readJson(dept.exams, { slots: [], exams: [], seats: [] });
    if (type === 'exam') {
      const parsed = file.kind === 'xlsx' ? parseExamGrid(file.sheets)
        : best([() => parseExamPdfItems(file.items), () => parseListExamPdfItems(file.items)], goodExams);
      const n = parsed?.exams.length || 0;
      if (n < 3 || goodExams(parsed) < 0.6 * n) { console.log(`  could not read the exams in ${fileUrl} (${n})`); return false; }
      writeJson(dept.exams, { ...current, meta, slots: parsed.slots, exams: parsed.exams, seats: seatsFor(current.seats, parsed.exams) });
      console.log(`  exam routine: ${parsed.exams.length} exams`);
    } else {
      const seats = file.kind === 'xlsx' ? parseSeatPlan(file.sheets) : parseSeatPlanPdfItems(file.items);
      if (seats.length < 10 || seats.filter(x => x.room && x.section).length < 0.6 * seats.length) { console.log(`  could not read the seat plan in ${fileUrl} (${seats.length})`); return false; }
      writeJson(dept.exams, { ...current, seats, seatMeta: meta });
      console.log(`  seat plan: ${seats.length} rows`);
    }
  }
  state.found[dept.id] ||= {};
  state.found[dept.id][type] = { notice: notice.id, title: notice.title, file: fileUrl, date: today() };
  return true;
}

// The notices listed on a department's notice page: id, title and the
// category DIU gives each one ("Class Schedule", "Examination", ...).
export function noticeList(html) {
  const out = [];
  // a notice link is either href=".../noticed/4046" or href="#" with
  // onclick="myFunction(17,4095)" / data-bs-ref="4095"
  const re = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  const idOf = attrs => (attrs.match(/\/noticed\/(\d+)/) || attrs.match(/myFunction\(\s*\d+\s*,\s*(\d+)\s*\)/) || attrs.match(/data-bs-ref=["'](\d+)/) || [])[1];
  const hits = [...html.matchAll(re)].filter(m => idOf(m[1])).map(m => Object.assign(m, { id: +idOf(m[1]) }));
  hits.forEach((m, i) => {
    const title = m[2].replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
    if (!title || out.some(o => o.id === m.id)) return;
    const after = html.slice(m.index + m[0].length, hits[i + 1]?.index ?? m.index + 3000).replace(/<[^>]+>/g, ' ');
    const category = (after.match(/Class Schedule|Examination|Academic|Administrative|Tuition Fee/i) || [''])[0];
    const d = after.match(/(\d{1,2})(?:st|nd|rd|th)?\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{4})/i);
    const date = d ? new Date(`${d[2]} ${d[1]}, ${d[3]} UTC`).toISOString().slice(0, 10) : '';
    out.push({ id: m.id, title: title.replace(/&#0?39;/g, "'"), category, date });
  });
  return out;
}

// Which kind of routine a listed notice holds. Only the final exam routine
// and its seat plan count; midterm, retake and improvement ones are skipped.
export function listedType(n) {
  const t = n.title;
  if (/mid[\s-]?term|miterm|retake|improvement|make[\s-]?up|re-?schedul/i.test(t)) return null;
  const type = noticeType(t);
  if (type) return type;
  if (/class schedule/i.test(n.category) && !/exam/i.test(t)) return 'class';
  return null;
}

// Posted within the last 150 days (about one semester), going by the date
// listed with the notice.
export function isRecent(n, now = Date.now()) {
  return !!n.date && now - Date.parse(n.date) < 150 * 86400000;
}

// Each department has its own notice page on DIU's site
// (/department-notice/cse). The newest class routine, final exam routine and
// seat plan listed there are read, unless they were read on an earlier run.
async function checkNotices() {
  for (const dept of departments) {
    if (!dept.notice) continue;
    const listUrl = config.site + config.deptNoticePage.replace('{dept}', dept.notice);
    const res = await get(listUrl).catch(() => null);
    if (!res) { console.log(`${dept.short}: notice page not reachable`); continue; }
    const notices = noticeList(await res.text());
    if (notices.length) state.lastNotice = Math.max(state.lastNotice || 0, ...notices.map(n => n.id));
    const done = new Set();
    for (const n of notices) {
      if (!isRecent(n)) continue; // an old semester's routine is no use
      const type = listedType(n);
      if (!type || done.has(type)) continue;
      done.add(type); // only the newest of each kind
      if (state.found[dept.id]?.[type]?.notice === n.id) continue;
      const url = config.site + config.noticePage.replace('{id}', n.id);
      const page = await get(url).catch(() => null);
      if (!page) continue;
      console.log(`${dept.short} #${n.id} ${n.title} -> ${type}`);
      for (const f of attachedFiles(await page.text(), url)) {
        if (await handle(dept, type, { id: n.id, title: n.title, url }, f).catch(e => { console.log('  ' + e.message); return false; })) break;
      }
      await new Promise(r => setTimeout(r, 300));
    }
  }
}

// Faculty: the directory pages (name, designation, photo, profile link), the
// contact details on each profile page (email, phone as DIU publishes them),
// and matching each routine initial to a name. Profiles are re-read at most
// once a week so the university site is not loaded every 3 hours.
async function updateFaculty() {
  for (const dept of departments) {
    if (!dept.facultyPage) continue;
    const old = readJson(dept.faculty, { directory: [], initials: {} });
    const fresh = old.checked && Date.now() - Date.parse(old.checked) < 7 * 86400000;
    const routine = readJson(dept.file, { entries: [] });
    const inis = [...new Set(routine.entries.map(e => e.teacher))].filter(t => /^[A-Z]{2,6}$/.test(t));
    // within the week, only redo the initials when the routine's initials changed
    if (fresh && inis.length === Object.keys(old.initials || {}).length && inis.every(i => old.initials[i])) continue;

    const directory = fresh ? old.directory : [];
    for (let page = 0; !fresh && page < 30; page++) {
      const url = config.facultySite + (page === 0
        ? config.facultyListPage.replace('{dept}', dept.facultyPage)
        : config.facultyListMore.replace('{dept}', dept.facultyPage).replace('{offset}', page * 20));
      const res = await get(url).catch(() => null);
      if (!res) break;
      const people = parseFacultyDirectory(await res.text(), url).filter(p => !directory.some(d => d.profile === p.profile));
      if (!people.length) break;
      directory.push(...people);
    }
    if (!directory.length) continue;
    // a page that failed half way gives a short list; keep the full old one
    if (!fresh && directory.length < 0.7 * old.directory.length) {
      console.log(`${dept.short}: faculty page gave ${directory.length} people, before ${old.directory.length}; kept the old list`);
      continue;
    }

    for (const d of fresh ? [] : directory) {
      const before = old.directory.find(o => o.profile === d.profile) || {};
      Object.assign(d, { email: before.email || '', phone: before.phone || '', cell: before.cell || '' });
      if (!d.profile) continue;
      await new Promise(r => setTimeout(r, 300)); // be gentle with the university site
      const res = await get(d.profile).catch(() => null);
      // a field the profile no longer shows (or a changed page) never erases a known one
      if (res) for (const [k, v] of Object.entries(parseFacultyProfile(await res.text()))) if (v) d[k] = v;
    }

    let official = {};
    for (const url of config.facultyInitials?.[dept.id] || []) {
      const res = await get(url).catch(() => null);
      const file = res && await readFile(await res.arrayBuffer());
      if (!file) continue;
      const rows = file.kind === 'pdf' ? itemsToTable(file.items) : file.sheets.flatMap(s => s.rows);
      official = { ...official, ...parseInitialsTable(rows) };
    }
    const overrides = readJson(`data/${dept.id}/faculty-overrides.json`, {});
    const built = buildFaculty(directory, inis, official, overrides);
    writeJson(dept.faculty, { updated: today(), checked: fresh ? old.checked : new Date().toISOString(), source: config.facultySite, ...built });
    const counts = {};
    for (const v of Object.values(built.initials)) counts[v.status] = (counts[v.status] || 0) + 1;
    console.log(`${dept.short}: ${directory.length} faculty in the directory; initials ${JSON.stringify(counts)}`);
  }
}

export async function run() {
  const before = JSON.stringify(state);
  await checkNotices();
  await updateFaculty();
  // Only write when something changed, so the workflow makes no empty commits.
  if (JSON.stringify(state) !== before) writeFileSync(STATE_FILE, JSON.stringify(state, null, 1) + '\n');
  console.log(`Checked up to notice #${state.lastNotice}.`);
}

if (import.meta.url === `file://${process.argv[1]}`) run();
