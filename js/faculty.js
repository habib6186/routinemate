// faculty.js
// Joins three public sources into one faculty list keyed by the official
// initial (the code used in the routine, like "MSA"):
//   1. the department's faculty initials list (Name | Initial | Designation | Email)
//   2. the faculty directory on faculty.daffodilvarsity.edu.bd (name, designation, photo, profile link)
//   3. the class routine (which initials teach which classes)
// A photo is shown only when the name in the initials list and the name in
// the directory are the same, so a photo is never put on the wrong person.

// ---------- faculty directory page (HTML) ----------
// Each person on the page has a photo (images/teacher/...), a link to their
// profile (profile/<dept>/<slug>.html), a name and a designation.
const DESIGNATION = /(professor|lecturer|dean|head|instructor|chairman|coordinator|adjunct|emeritus|advisor|teacher)/i;

const textOf = html => html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>/gi, '\n')
  .replace(/<\/(p|div|h\d|li|span|a|strong|b|td)>/gi, '\n').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"');

export function parseFacultyDirectory(html, baseUrl) {
  const people = [];
  const imgs = [...html.matchAll(/<img\b[^>]*\bsrc\s*=\s*["']([^"']*images\/teacher\/[^"']+)["'][^>]*>/gi)];
  imgs.forEach((m, n) => {
    const from = m.index;
    const to = n + 1 < imgs.length ? imgs[n + 1].index : Math.min(html.length, from + 3000);
    const chunk = html.slice(Math.max(0, from - 600), to);
    const link = chunk.match(/href\s*=\s*["']([^"']*\/profile\/[^"']+\.html)["']/i);
    const lines = textOf(html.slice(from, to)).split('\n').map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
    const name = lines.find(l => !DESIGNATION.test(l) || /^(professor|prof\.)\s+dr/i.test(l)) || '';
    const designation = lines.find(l => l !== name && DESIGNATION.test(l)) || '';
    if (!name) return;
    const photo = new URL(m[1], baseUrl).href;
    people.push({
      name, designation,
      photo: /\/pic\.(jpe?g|png)$/i.test(photo) ? '' : photo,   // pic.jpg is the "no photo" placeholder
      profile: link ? new URL(link[1], baseUrl).href : '',
    });
  });
  return people;
}

// ---------- names ----------
// "Professor Dr. Md. Fokhray Hossain" -> "fokhray hossain"
const TITLES = /\b(professor|prof|dr|mr|mrs|ms|miss|engr|md|mohammad|mohammed|muhammad|mst|mosammat)\b\.?/gi;
export function normName(name) {
  return String(name || '').toLowerCase().replace(/\(.*?\)/g, ' ').replace(TITLES, ' ')
    .replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

// ---------- initials list as a table ----------
// rows: 2D array with a header row that has "Name" and "Initial" columns.
export function parseInitialsTable(rows) {
  let cols = null;
  const out = {};
  for (const row of rows) {
    const c = row.map(x => String(x ?? '').trim());
    const ni = c.findIndex(x => /^(name|faculty name|teacher'?s? name)$/i.test(x));
    const ii = c.findIndex(x => /initial/i.test(x) && x.length < 25);
    if (ni >= 0 && ii >= 0) {
      cols = { name: ni, initial: ii, designation: c.findIndex(x => /designation/i.test(x)), email: c.findIndex(x => /e-?mail/i.test(x)) };
      continue;
    }
    if (!cols) continue;
    const initial = (c[cols.initial] || '').toUpperCase().replace(/[^A-Z]/g, '');
    if (!/^[A-Z]{2,6}$/.test(initial) || !c[cols.name]) continue;
    out[initial] = {
      initial, name: c[cols.name],
      designation: cols.designation >= 0 ? c[cols.designation] || '' : '',
      email: cols.email >= 0 && /@/.test(c[cols.email] || '') ? c[cols.email] : '',
    };
  }
  return out;
}

// Positioned PDF text -> rows, using the header line ("Name", "Initial", ...) for the columns.
export function itemsToTable(items) {
  const rows = [];
  for (const p of [...new Set(items.map(i => i.page))]) {
    const lines = [];
    for (const it of items.filter(i => i.page === p).sort((a, b) => a.y - b.y || a.x - b.x)) {
      const line = lines.find(l => Math.abs(l.y - it.y) < 4);
      if (line) line.items.push(it); else lines.push({ y: it.y, items: [it] });
    }
    let heads = null;
    for (const line of lines) {
      const texts = line.items.map(i => i.text.trim());
      if (texts.some(t => /^name$/i.test(t)) && texts.some(t => /initial/i.test(t))) {
        heads = line.items.map(i => ({ x: i.x, text: i.text.trim() })).sort((a, b) => a.x - b.x);
        rows.push(heads.map(h => h.text));
        continue;
      }
      if (!heads) continue;
      const row = heads.map(() => '');
      for (const it of line.items) {
        let k = 0;
        while (k + 1 < heads.length && it.x >= heads[k + 1].x - 4) k++;
        row[k] = (row[k] + ' ' + it.text).trim();
      }
      rows.push(row);
    }
  }
  return rows;
}

// ---------- join ----------
// initials: { MSA: { name, designation, email } }, directory: [{ name, designation, photo, profile }]
export function joinFaculty(initials, directory) {
  const byName = new Map();
  for (const d of directory) {
    const key = normName(d.name);
    if (key && !byName.has(key)) byName.set(key, d);
  }
  const members = {};
  for (const [ini, t] of Object.entries(initials)) {
    const d = byName.get(normName(t.name));
    members[ini] = {
      initial: ini,
      name: d?.name || t.name,
      designation: t.designation || d?.designation || '',
      email: t.email || '',
      photo: d?.photo || '',
      profile: d?.profile || '',
    };
  }
  return members;
}

// ---------- one profile page ----------
// Reads the contact details a faculty profile shows: email, phone, cell phone.
// They are taken exactly as DIU publishes them for students to reach faculty.
export function parseFacultyProfile(html) {
  const text = textOf(html).replace(/[ \t]+/g, ' ');
  const mailto = html.match(/mailto:([^"'?\s>]+)/i);
  const plain = text.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/);
  const email = mailto ? mailto[1] : plain ? plain[0] : '';
  const grab = re => (text.match(re) || [])[1]?.trim().replace(/\s+/g, ' ') || '';
  const phone = grab(/(?:^|\n)\s*Phone\s*:?\s*\n?\s*([+\d][\d\s\-()+,ext.]{5,40})/i);
  const cell = grab(/Cell[\s-]*Phone\s*:?\s*\n?\s*([+\d][\d\s\-()+]{5,25})/i) || grab(/Mobile\s*:?\s*\n?\s*([+\d][\d\s\-()+]{5,25})/i);
  return { email: email.replace(/^mailto:/i, ''), phone, cell };
}

// ---------- initials from names ----------
// DIU initials are usually the first letters of the name, like
// "Syada Tasmia Alvi" -> STA. Leading "Md."/"Mohammad" may or may not count.
const NAME_TITLES = new Set(['professor', 'prof', 'dr', 'mr', 'mrs', 'ms', 'miss', 'engr', 'phd']);
const OPTIONAL_FIRST = new Set(['md', 'mohammad', 'mohammed', 'muhammad', 'muhammed', 'most', 'mst', 'muha', 'sheak', 'syed', 'syeda', 'sk']);
export function initialsFromName(name) {
  const words = String(name || '').replace(/\(.*?\)/g, ' ').split(/[\s.\-,]+/).filter(Boolean)
    .filter(w => !NAME_TITLES.has(w.toLowerCase()));
  const out = new Set();
  const variants = [words];
  if (words.length && OPTIONAL_FIRST.has(words[0].toLowerCase())) variants.push(words.slice(1));
  for (const v of variants) {
    const letters = v.map(w => w[0].toUpperCase()).join('');
    if (letters.length >= 2 && letters.length <= 6) out.add(letters);
  }
  return [...out];
}

// Everyone not on leave, visiting or emeritus is a candidate to teach this semester.
const NOT_TEACHING = /leave|emeritus|visiting|advisor/i;

// Build the faculty data for one department.
//   directory: [{ name, designation, photo, profile, email, phone, cell }]
//   routineInitials: ['STA', ...]   (from the class routine)
//   official: { STA: { name, ... } } from a DIU initials list, if one was found
//   overrides: { STA: 'https://faculty.../profile/cse/x.html' } checked by hand
// Each initial gets status "confirmed" (official list or hand-checked),
// "likely" (exactly one teaching faculty member's name gives these letters),
// or "possible" (several names give them; all are listed).
export function buildFaculty(directory, routineInitials, official = {}, overrides = {}) {
  const byProfile = new Map(directory.map(d => [d.profile, d]));
  const byName = new Map(directory.map(d => [normName(d.name), d]));
  const letters = new Map();
  for (const d of directory) {
    if (NOT_TEACHING.test(d.designation)) continue;
    for (const l of initialsFromName(d.name)) {
      if (!letters.has(l)) letters.set(l, []);
      letters.get(l).push(d.profile);
    }
  }
  const initials = {};
  for (const ini of new Set([...routineInitials, ...Object.keys(official), ...Object.keys(overrides)])) {
    if (overrides[ini] && byProfile.has(overrides[ini])) { initials[ini] = { status: 'confirmed', profile: overrides[ini] }; continue; }
    const off = official[ini] && byName.get(normName(official[ini].name));
    if (off) { initials[ini] = { status: 'confirmed', profile: off.profile }; continue; }
    if (official[ini]) { initials[ini] = { status: 'confirmed', name: official[ini].name, designation: official[ini].designation || '', email: official[ini].email || '' }; continue; }
    const c = letters.get(ini) || [];
    if (c.length === 1) initials[ini] = { status: 'likely', profile: c[0] };
    else if (c.length > 1) initials[ini] = { status: 'possible', candidates: c };
  }
  return { directory, initials };
}
