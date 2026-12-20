// Checks the university's public notice pages for a new class routine, exam
// routine or seat plan, rebuilds the app's data from it, and refreshes the
// faculty list (initials, names, photos) from the public faculty pages.
// Run by GitHub Actions every 3 hours (.github/workflows/update-routine.yml),
// or by hand: node tools/update-from-website.mjs
//
// Only public pages and their attached files are read. Nothing behind a login.
//
// How it works:
//   1. Notices have numbered pages (/noticed/3790, /noticed/3791, ...). Starting
//      after the last notice it checked, it opens the next few.
//   2. If a notice title names a department (data/departments.json "match")
//      and says "class routine", "exam routine" or "seat plan", it downloads
//      the attached file.
//   3. The file is parsed with the same code the app uses, and that
//      department's data/<dept>/*.json is rewritten.
//   4. The workflow commits the change; the app picks it up the next time it opens.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readXlsx } from '../js/xlsx-reader.js';
import { parseRoutine } from '../js/parser.js';
import { parseExamGrid, parseExamPdfItems, parseSeatPlan } from '../js/exam-parser.js';
import { parseClassRoutinePdfItems, parseSeatPlanPdfItems } from '../js/pdf-routine.js';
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
    .filter(h => /noticeFile|download-file|\.(pdf|xlsx)(\?|$)/i.test(h));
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

async function handle(dept, type, notice, fileUrl) {
  const res = await get(fileUrl);
  if (!res) return false;
  const file = await readFile(await res.arrayBuffer());
  if (!file) return false;
  const meta = { title: notice.title, updated: today(), source: notice.url };

  if (type === 'class') {
    let parsed = file.kind === 'xlsx' ? parseRoutine(file.sheets) : parseClassRoutinePdfItems(file.items);
    // a PDF with another layout: try reading it line by line
    if (!parsed.entries.length && file.kind === 'pdf') parsed = parseRoutine(pdfItemsToSheets(file.items));
    if (!parsed.entries.length) { console.log(`  no classes found in ${fileUrl}`); return false; }
    writeJson(dept.file, { meta, ...parsed });
    console.log(`  class routine: ${parsed.entries.length} classes`);
  } else {
    const current = readJson(dept.exams, { slots: [], exams: [], seats: [] });
    if (type === 'exam') {
      const parsed = file.kind === 'xlsx' ? parseExamGrid(file.sheets) : parseExamPdfItems(file.items);
      if (!parsed.exams.length) { console.log(`  no exams found in ${fileUrl}`); return false; }
      writeJson(dept.exams, { ...current, meta, slots: parsed.slots, exams: parsed.exams });
      console.log(`  exam routine: ${parsed.exams.length} exams`);
    } else {
      const seats = file.kind === 'xlsx' ? parseSeatPlan(file.sheets) : parseSeatPlanPdfItems(file.items);
      if (!seats.length) return false;
      writeJson(dept.exams, { ...current, seats, seatMeta: meta });
      console.log(`  seat plan: ${seats.length} rows`);
    }
  }
  state.found[dept.id] ||= {};
  state.found[dept.id][type] = { notice: notice.id, title: notice.title, file: fileUrl, date: today() };
  return true;
}

async function checkNotices() {
  let last = state.lastNotice;
  let misses = 0;
  for (let id = state.lastNotice + 1; id <= state.lastNotice + config.scanAhead && misses < 15; id++) {
    const url = config.site + config.noticePage.replace('{id}', id);
    const res = await get(url).catch(() => null);
    const html = res ? await res.text() : '';
    const title = noticeTitle(html);
    if (!title) { misses++; continue; }
    misses = 0;
    last = id;
    const type = noticeType(title);
    const dept = type && departmentFor(title);
    console.log(`#${id} ${title}${dept ? `  -> ${dept.short} ${type}` : ''}`);
    if (!dept) continue;
    for (const f of attachedFiles(html, url)) {
      if (await handle(dept, type, { id, title, url }, f).catch(e => { console.log('  ' + e.message); return false; })) break;
    }
  }
  state.lastNotice = last;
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
    if (fresh) continue;

    const directory = [];
    for (let page = 0; page < 30; page++) {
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

    for (const d of directory) {
      const before = old.directory.find(o => o.profile === d.profile) || {};
      Object.assign(d, { email: before.email || '', phone: before.phone || '', cell: before.cell || '' });
      if (!d.profile) continue;
      await new Promise(r => setTimeout(r, 300)); // be gentle with the university site
      const res = await get(d.profile).catch(() => null);
      if (res) Object.assign(d, parseFacultyProfile(await res.text()));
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
    const routine = readJson(dept.file, { entries: [] });
    const inis = [...new Set(routine.entries.map(e => e.teacher))].filter(t => /^[A-Z]{2,6}$/.test(t));
    const built = buildFaculty(directory, inis, official, overrides);
    writeJson(dept.faculty, { updated: today(), checked: new Date().toISOString(), source: config.facultySite, ...built });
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
