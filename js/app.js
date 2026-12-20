// app.js
// The user interface. Pages, picked by the URL hash:
//   #my            home: your section's classes today, now / next, the week
//   #search        routine by section, room or course
//   #faculty       faculty list (initial, name, photo)
//   #faculty-MSA   one faculty member: classes, rooms, free time, office room
//   #exams         your exams: date, time, course, room, invigilating teacher
//   #free          empty rooms for a day and time slot
//   #update        department and data settings, import files by hand

import { readXlsx } from './xlsx-reader.js';
import { parseRoutine, parseTeachers, DAYS } from './parser.js';
import { parseExamGrid, parseSeatPlan, examsForSection, roomsFor } from './exam-parser.js';
import * as R from './routine.js';
import { buildIcs } from './ics.js';

const app = document.getElementById('app');
const deptSelect = document.getElementById('dept');

// localStorage can be missing (private mode, some embedded viewers), so never let it crash the app.
const store = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* not saved, app still works */ } },
  remove: k => { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};
// Keys are per department, so CSE and SWE students keep their own section.
const KEY = {
  dept: 'routinemate.dept',
  studentId: 'routinemate.studentId',
  data: id => `routinemate.data.${id}`,
  exams: id => `routinemate.exams.${id}`,
  section: id => `routinemate.section.${id}`,
};

let departments = [];  // from data/departments.json
let dept = null;       // the selected department
let data = null;       // class routine: { meta, slots, rooms, entries, teachers }
let exams = null;      // exams: { meta, slots, exams, seats }
let directory = [];    // everyone on the department's DIU faculty page
const state = { myDay: null, searchType: 'section', searchText: '', freeDay: null, freeSlot: null, building: 'All', facultyDay: null, examSection: '' };

// ---------- helpers ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ic = name => `<svg class="i" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const todayName = () => R.dayName(R.dhakaNow());
// Saturday to Thursday, plus Friday when this department has Friday classes
const week = () => R.weekDays(data);
const defaultDay = () => (week().includes(todayName()) ? todayName() : 'Saturday');
const timeRange = c => `${R.prettyTime(c.start)} – ${R.prettyTime(c.end)}`;
const mySection = () => store.get(KEY.section(dept.id));
// Examples in the search boxes come from the department's own routine: the
// newest batch's section A ("73_A"), or the first level-term ("1-1_A").
function sectionExample() {
  const secs = (data?.entries || []).map(e => e.section).filter(Boolean);
  const batches = secs.map(s => +(s.match(/^(\d{2,3})_/) || [])[1]).filter(Boolean);
  if (batches.length) {
    const b = Math.max(...batches);
    return secs.includes(`${b}_A`) ? `${b}_A` : secs.filter(s => s.startsWith(`${b}_`)).sort()[0];
  }
  const lt = secs.filter(s => /^\d-\d_/.test(s)).sort();
  if (lt.length) return lt.includes(`${lt[0].slice(0, 3)}_A`) ? `${lt[0].slice(0, 3)}_A` : lt[0];
  return '';
}
const withExample = (label, ex) => (ex ? `${label}, for example ${ex}` : label);
const cleanSection = v => String(v || '').trim().toUpperCase().replace(/[\s-]/g, '_');
const pageHead = (title, sub) => `<div class="page-head"><h1>${title}</h1>${sub ? `<p>${sub}</p>` : ''}</div>`;
const emptyBox = (icon, text) => `<div class="empty">${ic(icon)}${text}</div>`;

// Photo from the DIU faculty page when known, otherwise the initials.
function avatar(t, big = false) {
  const cls = `avatar${big ? ' big' : ''}`;
  return t.photo && /^https:\/\//.test(t.photo)
    ? `<span class="${cls}"><img src="${esc(t.photo)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-initial="${esc(t.initial)}"></span>`
    : `<span class="${cls}">${esc(t.initial)}</span>`;
}

function classRow(c, show = ['room', 'teacher', 'section']) {
  const bits = [];
  if (show.includes('room')) bits.push(`<span>${ic('pin')}<b>${esc(c.room)}</b></span>`);
  if (show.includes('teacher') && c.teacher) bits.push(`<span>${ic('user')}<a href="#faculty-${esc(c.teacher)}"><b>${esc(c.teacher)}</b></a></span>`);
  if (show.includes('section') && c.section) bits.push(`<span>${ic('users')}<b>${esc(c.section)}</b></span>`);
  return `<div class="class">
    <div class="time">${R.prettyTime(c.start)}<span>${R.prettyTime(c.end)}</span></div>
    <div class="body"><div class="title">${esc(c.course)}</div><div class="meta">${bits.join('')}</div></div>
  </div>`;
}

function weekTable(classes, cellText, emptyText = '') {
  const head = data.slots.map(s => `<th>${R.prettyTime(s.start)}</th>`).join('');
  const rows = week().map(day => {
    const tds = data.slots.map(s => {
      const hits = classes.filter(c => c.day === day && c.start === s.start);
      return hits.length ? `<td class="has">${hits.map(cellText).join('<hr>')}</td>` : `<td class="free-cell">${emptyText}</td>`;
    }).join('');
    return `<tr><th>${day.slice(0, 3)}</th>${tds}</tr>`;
  }).join('');
  return `<div class="week-wrap"><table class="week"><thead><tr><th></th>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
}

// Free slots that touch each other become one range: 10:00 AM – 1:00 PM
function freeRanges(slots) {
  const out = [];
  for (const s of slots) {
    const last = out.at(-1);
    if (last && last.end === s.start) last.end = s.end;
    else out.push({ start: s.start, end: s.end });
  }
  return out.map(r => timeRange(r));
}

function dayChips(active, attr, marks = new Set()) {
  return `<div class="chips days" style="grid-template-columns:repeat(${week().length},minmax(0,1fr))">${week().map(d => `<button class="chip day ${d === active ? 'active' : ''}" aria-pressed="${d === active}" aria-label="${d}" data-${attr}="${d}">
    ${d.slice(0, 3)}<small>${d === todayName() ? 'Today' : '&nbsp;'}</small>${marks.has(d) ? '<span class="dot"></span>' : ''}</button>`).join('')}</div>`;
}

function datalist(id, items) {
  return `<datalist id="${id}">${items.map(i => `<option value="${esc(i)}">`).join('')}</datalist>`;
}

function sampleNotice(meta = data.meta) {
  if (meta === data.meta && data.imported) return `<div class="notice">${ic('info')}<span>You are seeing a routine file you imported, not the online one. <a href="#update">Settings</a> has the button to go back.</span></div>`;
  return meta?.sample ? `<div class="notice">${ic('info')}<span>This is <b>sample data</b>. The real routine shows here once it is loaded.</span></div>` : '';
}

function sourceLine(meta) {
  if (!meta?.title || meta.sample) return '';
  const src = meta.source && /^https:\/\//.test(meta.source) ? ` · <a href="${esc(meta.source)}" target="_blank" rel="noopener">notice</a>` : '';
  return `<p class="muted small" style="margin:12px 0 0">${esc(meta.title)}${meta.updated ? ` · updated ${esc(meta.updated)}` : ''}${src}</p>`;
}

function noRoutine() {
  return `${pageHead(esc(dept.name), '')}<div class="card">${emptyBox('cal', `No ${esc(dept.short)} routine yet.<br><span class="small">RoutineMate checks the DIU notice board every 3 hours and shows the routine here as soon as the department posts it.</span>`)}</div>`;
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------- page: home ----------
function pageMy() {
  if (!data.entries.length) return noRoutine();
  const section = mySection();

  if (!section) {
    return `${sampleNotice()}
    <div class="hero">
      <div class="hello">Welcome</div>
      <h1>Find your class routine</h1>
      <div class="sub">${esc(dept.name)}</div>
      <form class="row" id="pickSection" style="margin-top:14px">
        <input type="text" name="section" aria-label="Your section" list="secList" placeholder="${esc(withExample('Your section', sectionExample()))}" required autocomplete="off">
        <button class="btn primary">Show my routine</button>
      </form>${datalist('secList', R.listOf(data, 'section').filter(s => /^\d/.test(s) && !/\d$/.test(s)))}
    </div>
    <div class="card"><h3>${ic('info')}What you can do here</h3>
      <div class="meta muted" style="display:grid;gap:8px">
        <span>${ic('home')} Your classes today and the whole week</span>
        <span>${ic('users')} Any faculty member's classes, free time and office room</span>
        <span>${ic('exam')} Your exam dates, times and rooms</span>
        <span>${ic('door')} Rooms that are free right now</span>
      </div></div>`;
  }

  const classes = R.classesForSection(data, section);
  const { now, next, today } = R.nowAndNext(classes);
  state.myDay ||= defaultDay();
  const dayClasses = classes.filter(c => c.day === state.myDay);
  const dhaka = R.dhakaNow();
  const hour = dhaka.getHours();
  const hello = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const dateText = dhaka.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });

  const nn = (label, c, live) => `<div class="nn ${live && c ? 'live' : ''}">
      <div class="label">${label}</div>
      ${c ? `<div class="big">${esc(c.course)}</div><div class="muted">${R.prettyTime(c.start)} · ${esc(c.room)}${c.teacher ? ' · ' + esc(c.teacher) : ''}</div>`
          : `<div class="big" style="color:var(--muted);font-weight:600">${live ? 'Free now' : 'Done for today'}</div>`}
    </div>`;

  return `${sampleNotice()}
  <div class="hero">
    <div class="hello">${hello}</div>
    <h1>Section ${esc(section)}</h1>
    <div class="sub"><span class="badge accent">${esc(dept.short)}</span><span>${dateText}</span><span>·</span><span>${today.length ? `${today.length} class${today.length > 1 ? 'es' : ''} today` : 'No class today'}</span></div>
    <div class="nownext">${nn('Now', now, true)}${nn('Next', next, false)}</div>
  </div>

  <div class="card">
    <div class="card-head"><h3>${ic('cal')}Classes</h3><button class="btn link" id="changeSection">Change section</button></div>
    ${dayChips(state.myDay, 'myday', new Set(classes.map(c => c.day)))}
    ${dayClasses.length ? dayClasses.map(c => classRow(c, ['room', 'teacher'])).join('') : emptyBox('cal', `No class on ${state.myDay}`)}
  </div>

  <div class="card">
    <div class="card-head"><h3>${ic('book')}Whole week</h3>
      <div class="row no-print">
        <button class="btn" id="icsBtn">${ic('cal')}Add to calendar</button>
        <button class="btn" id="printBtn">${ic('print')}Print</button>
      </div>
    </div>
    ${weekTable(classes, c => `<b>${esc(c.course)}</b>${esc(c.room)}${c.teacher ? ' · ' + esc(c.teacher) : ''}`)}
    ${sourceLine(data.meta)}
  </div>`;
}

// ---------- page: search ----------
const SEARCH_TYPES = {
  section: { label: 'Section', key: 'section', find: R.classesForSection, hint: () => withExample('Section', sectionExample()), show: ['room', 'teacher'] },
  room:    { label: 'Room', key: 'room', find: R.classesForRoom, hint: () => withExample('Room', data?.rooms?.[0]), show: ['section', 'teacher'] },
  course:  { label: 'Course', key: 'course', find: R.classesForCourse, hint: () => withExample('Course code', data?.entries?.[0]?.course), show: ['section', 'room', 'teacher'] },
};

function pageSearch() {
  if (!data.entries.length) return noRoutine();
  const t = SEARCH_TYPES[state.searchType];
  const q = state.searchText.trim();
  const results = q ? t.find(data, q) : [];
  const groups = R.groupByDay(results);

  return `${sampleNotice()}${pageHead('Search', 'Any section, room or course in the routine. For a faculty member, open <a href="#faculty">Faculty</a>.')}
  <div class="card">
    <div class="chips">
      ${Object.entries(SEARCH_TYPES).map(([k, v]) => `<button class="chip ${k === state.searchType ? 'active' : ''}" data-stype="${k}">${v.label}</button>`).join('')}
    </div>
    <form class="row" id="searchForm">
      <label class="search-box">${ic('search')}<input type="search" name="q" aria-label="Search" list="sList" value="${esc(q)}" placeholder="${esc(t.hint())}" autocomplete="off"></label>
      <button class="btn primary">Search</button>
    </form>${datalist('sList', R.listOf(data, t.key))}
  </div>
  ${q ? `<div class="card">
      <div class="card-head"><h3>${t.label} ${esc(q.toUpperCase())}</h3><span class="badge">${results.length} classes</span></div>
      ${groups.length ? groups.map(g => `<p class="day-title">${g.day}</p>${g.classes.map(c => classRow(c, t.show)).join('')}`).join('')
        : emptyBox('search', `Nothing found for “${esc(q)}”. Check the spelling, or pick from the suggestions.`)}
    </div>` : ''}`;
}

// ---------- page: faculty list ----------
const slugOf = url => (String(url || '').match(/\/profile\/[^/]+\/([^/]+)\.html$/) || [])[1] || '';

function pageFaculty() {
  if (!data.entries.length && !directory.length) return noRoutine();
  const list = R.allTeachers(data).map(t => ({ ...data.teachers[t.initial], ...t, name: data.teachers[t.initial]?.name || '' }));
  const linked = new Set(list.map(t => t.profile).filter(Boolean));
  const others = directory.filter(d => !linked.has(d.profile));
  const sub = t => t.status === 'possible' ? `Could be ${t.candidates.length} people` : [t.name ? t.initial : '', t.designation].filter(Boolean).join(' · ') || 'Faculty';
  const findText = t => [t.initial, t.name, ...(t.candidates || []).map(c => c.name)].join(' ').toLowerCase();
  return `${sampleNotice()}${pageHead('Faculty', `Search by name or initial. ${list.length} initials in the ${esc(dept.short)} routine, ${directory.length} people on DIU's ${esc(dept.short)} faculty page.`)}
  <div class="card" style="padding:12px">
    <label class="search-box">${ic('search')}<input type="search" id="facultyFilter" aria-label="Search faculty" placeholder="Name or initial, for example Hasan or ABC" autocomplete="off"></label>
  </div>
  <p class="day-title" style="margin:4px 2px 8px">Teaching this semester</p>
  <div class="teacher-grid" id="facultyGrid">
    ${list.map(t => `<a class="teacher-card" href="#faculty-${esc(t.initial)}" data-find="${esc(findText(t))}">
        ${avatar(t)}
        <span><b>${esc(t.name || t.initial)}</b><span class="muted small">${esc(sub(t))}</span></span>
        <svg class="i go" aria-hidden="true"><use href="#i-chev"/></svg>
      </a>`).join('')}
  </div>
  ${others.length ? `<p class="day-title" style="margin:4px 2px 8px">More on DIU's faculty page</p>
  <div class="teacher-grid" id="facultyGrid2">
    ${others.map(d => `<a class="teacher-card" href="#person-${esc(slugOf(d.profile))}" data-find="${esc(d.name.toLowerCase())}">
        ${avatar({ ...d, initial: initialsOf(d.name) })}
        <span><b>${esc(d.name)}</b><span class="muted small">${esc(d.designation || '')}</span></span>
        <svg class="i go" aria-hidden="true"><use href="#i-chev"/></svg>
      </a>`).join('')}
  </div>` : ''}
  <div id="facultyNone" hidden>${emptyBox('users', 'No faculty member matches that search.')}</div>`;
}

const initialsOf = name => String(name).replace(/\b(Professor|Prof|Dr|Mr|Mrs|Ms|Engr|Md|Most|Mst)\b\.?/gi, ' ').split(/[\s.\-]+/).filter(Boolean).slice(0, 3).map(w => w[0].toUpperCase()).join('');

// Contact facts exactly as the DIU profile shows them.
function contactFacts(p) {
  const fact = (icon, label, value, href) => `<div class="fact"><span>${ic(icon)}${label}</span><b>${value
    ? (href ? `<a href="${esc(href)}">${esc(value)}</a>` : esc(value)) : '<span class="muted" style="font-weight:500">Not published</span>'}</b></div>`;
  // "+8809617901233, 9138234, Ext-65108" holds several numbers: call the first
  const tel = v => 'tel:' + String(v).split(/[,;/]|\bext\b|\bor\b/i)[0].replace(/[^\d+]/g, '');
  const firstEmail = v => String(v).split(/[,;\s]+/).find(x => x.includes('@')) || v;
  return `${fact('mail', 'Email', p.email, p.email ? 'mailto:' + firstEmail(p.email) : '')}
    ${fact('phone', 'Phone', p.phone, p.phone ? tel(p.phone) : '')}
    ${p.cell ? fact('phone', 'Cell phone', p.cell, tel(p.cell)) : ''}
    ${fact('pin', 'Office room', p.office)}`;
}
const profileLink = p => (p.profile && /^https:\/\//.test(p.profile)
  ? `<a class="small" href="${esc(p.profile)}" target="_blank" rel="noopener">View DIU profile</a>` : '');
const contactNote = p => (p.profile && !p.email && !p.phone
  ? '<p class="muted small" style="margin:10px 0 0">Email and phone load from the DIU profile with the next automatic update.</p>' : '');

// ---------- page: one faculty member (by routine initial) ----------
function pageFacultyMember(initial) {
  const t = R.teacherProfile(data, initial);
  if (!t.classes.length && !t.name && !t.candidates) {
    return `<a class="back" href="#faculty">${ic('back')}All faculty</a><div class="card">${emptyBox('user', `${esc(initial)} is not in the ${esc(dept.short)} routine.`)}</div>`;
  }
  const { now, next } = R.nowAndNext(t.classes);
  state.facultyDay ||= defaultDay();
  const day = t.week.find(d => d.day === state.facultyDay);
  const fact = (icon, label, value) => `<div class="fact"><span>${ic(icon)}${label}</span><b>${esc(value)}</b></div>`;
  const where = c => `${esc(c.course)} · ${esc(c.room)} · ${esc(c.section)}`;
  const matchNote = t.status === 'likely'
    ? `<div class="notice" style="margin:14px 0 0">${ic('info')}<span>DIU does not publish which initial belongs to whom, so this name is matched from the letters of <b>${esc(t.initial)}</b>. It is very likely right, but not confirmed.</span></div>` : '';
  const candidates = t.status === 'possible' ? `<div class="card">
      <h3>${ic('users')}Who is ${esc(t.initial)}?</h3>
      <p class="muted small" style="margin-top:-4px">More than one faculty member's name gives these letters. It is one of them:</p>
      <div class="teacher-grid" style="margin:0">${t.candidates.map(c => `<a class="teacher-card" href="#person-${esc(slugOf(c.profile))}">${avatar({ ...c, initial: t.initial })}<span><b>${esc(c.name)}</b><span class="muted small">${esc(c.designation || '')}</span></span></a>`).join('')}</div>
    </div>` : '';

  return `${sampleNotice()}<a class="back no-print" href="#faculty">${ic('back')}All faculty</a>
  <div class="card">
    <div class="profile">
      ${avatar(t, true)}
      <div><h2>${esc(t.name || t.initial)}</h2>
        <div class="muted">${t.name ? `<span class="badge accent">${esc(t.initial)}</span> ` : ''}${esc(t.designation || (t.name ? '' : `Faculty member, ${dept.short}`))}</div>
        ${profileLink(t)}
      </div>
    </div>
    ${matchNote}
    <div class="facts">
      ${t.name ? contactFacts(t) : ''}
      ${fact('cal', 'Classes a week', String(t.classes.length))}
      ${fact('book', 'Courses', t.courses.join(', ') || '-')}
    </div>
    ${t.name ? contactNote(t) : ''}
  </div>
  ${candidates}

  <div class="card">
    <h3>${ic('clock')}Right now</h3>
    <div class="nownext">
      <div class="nn ${now ? 'live' : ''}"><div class="label">Now</div>${now
        ? `<div class="big">In class</div><div class="muted">${where(now)}</div>`
        : `<div class="big">No class</div><div class="muted">${t.office ? 'May be in office ' + esc(t.office) : 'Not teaching now'}</div>`}</div>
      <div class="nn"><div class="label">Next class today</div>${next
        ? `<div class="big">${R.prettyTime(next.start)}</div><div class="muted">${where(next)}</div>`
        : '<div class="big" style="color:var(--muted);font-weight:600">None</div>'}</div>
    </div>
  </div>

  <div class="card">
    ${dayChips(state.facultyDay, 'fday2', new Set(t.classes.map(c => c.day)))}
    <h3>${ic('cal')}Classes on ${day.day}</h3>
    ${day.busy.length ? day.busy.map(c => classRow(c, ['room', 'section'])).join('') : emptyBox('cal', 'No class on this day')}
    <h3 style="margin-top:16px">${ic('clock')}Free time on ${day.day}</h3>
    ${day.free.length ? `<div class="free-list">${freeRanges(day.free).map(r => `<span class="free-pill">${r}</span>`).join('')}</div>` : '<div class="muted">Classes in every slot.</div>'}
  </div>

  <div class="card">
    <h3>${ic('book')}Whole week</h3>
    <p class="muted small" style="margin-top:-4px">Free means no class in the routine. Counselling hours may be set separately.</p>
    ${weekTable(t.classes, c => `<b>${esc(c.course)}</b>${esc(c.room)} · ${esc(c.section)}`, 'Free')}
  </div>`;
}

// ---------- page: a person from the DIU faculty page ----------
function pagePerson(slug) {
  const p = directory.find(d => slugOf(d.profile) === slug);
  if (!p) return `<a class="back" href="#faculty">${ic('back')}All faculty</a><div class="card">${emptyBox('user', 'Not found on the faculty page.')}</div>`;
  const inis = Object.entries(data.teachers).filter(([, t]) => t.profile === p.profile || t.candidates?.some(c => c.profile === p.profile)).map(([ini, t]) => ({ ini, sure: t.profile === p.profile }));
  return `<a class="back no-print" href="#faculty">${ic('back')}All faculty</a>
  <div class="card">
    <div class="profile">${avatar({ ...p, initial: initialsOf(p.name) }, true)}
      <div><h2>${esc(p.name)}</h2><div class="muted">${esc(p.designation || '')}</div>${profileLink(p)}</div>
    </div>
    <div class="facts">${contactFacts(p)}</div>
    ${contactNote(p)}
  </div>
  <div class="card">
    <h3>${ic('cal')}In the routine</h3>
    ${inis.length ? inis.map(x => `<p style="margin:4px 0"><a href="#faculty-${esc(x.ini)}"><b>${esc(x.ini)}</b></a> <span class="muted small">${x.sure ? 'likely this person' : 'could be this person'}</span></p>`).join('')
      : '<p class="muted" style="margin:0">No initial in this semester\'s routine is linked to this name.</p>'}
  </div>`;
}

// ---------- page: exams ----------
function dateParts(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return { day: d, mon: dt.toLocaleDateString('en-GB', { month: 'short' }), week: dt.toLocaleDateString('en-GB', { weekday: 'long' }) };
}
function daysUntil(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const t = R.dhakaNow(); t.setHours(0, 0, 0, 0);
  return Math.round((new Date(y, m - 1, d) - t) / 86400000);
}

// The exams for a section. If the seat plan lists the section, only the
// courses it is seated for count (so electives the section doesn't take drop out).
function myExams(section) {
  const sec = cleanSection(section);
  const all = examsForSection(exams.exams, sec);
  const seated = (exams.seats || []).filter(s => s.section === sec);
  return seated.length ? all.filter(e => seated.some(s => s.course === e.course && (!s.date || s.date === e.date))) : all;
}

function pageExams() {
  const section = state.examSection || mySection() || '';
  const studentId = store.get(KEY.studentId) || '';
  const list = section ? myExams(section) : [];
  const hasSeats = exams.seats?.length > 0;

  const card = e => {
    const n = daysUntil(e.date);
    const when = n < 0 ? 'Done' : n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : `In ${n} days`;
    const rooms = roomsFor(exams.seats || [], e, section, studentId);
    const teacher = rooms.find(r => r.teacher)?.teacher;
    const d = dateParts(e.date);
    return `<div class="exam ${n < 0 ? 'past' : ''}">
      <div class="date-badge"><b>${d.day}</b><small>${d.mon}</small></div>
      <div>
        <div class="title">${esc(e.course)} <span>${esc(e.title || '')}</span><span class="when ${n === 0 ? 'today' : n > 0 && n <= 3 ? 'soon' : ''}">${when}</span></div>
        <div class="meta">
          <span>${ic('cal')}<b>${d.week}</b></span>
          <span>${ic('clock')}<b>${e.start ? timeRange(e) : 'Slot ' + esc(e.slot)}</b></span>
          ${teacher ? `<span>${ic('user')}Course teacher <b>${esc(teacher)}</b></span>` : ''}
        </div>
        <div class="rooms-line">${ic('seat')}<span>Room</span>${rooms.length
          ? rooms.map(r => `<span class="room-tag">${esc(r.room)}${r.seats ? ` <small>${r.seats} seats</small>` : ''}</span>`).join('')
          : 'Room not published yet'}</div>
      </div>
    </div>`;
  };

  const upcoming = list.filter(e => daysUntil(e.date) >= 0);
  return `${sampleNotice(exams.meta)}${pageHead('Exams', 'Your exam dates, times and rooms from the exam routine and seat plan.')}
  <div class="card">
    <form class="form-grid" id="examForm">
      <input type="text" name="section" aria-label="Section" value="${esc(section)}" list="secList" placeholder="${esc(withExample('Section', sectionExample()))}" required autocomplete="off">
      ${exams.seats?.some(s => s.idFrom) ? `<input type="text" name="studentId" value="${esc(studentId)}" placeholder="Student ID (optional)" autocomplete="off" inputmode="numeric">` : ''}
      <button class="btn primary">Show exams</button>
    </form>${datalist('secList', R.listOf(data, 'section').filter(s => /^\d/.test(s) && !/\d$/.test(s)))}
    ${sourceLine(exams.meta)}
  </div>
  ${section ? `<div class="card">
    <div class="card-head"><h3>${ic('exam')}Section ${esc(section.toUpperCase())}</h3><span class="badge">${upcoming.length} upcoming</span></div>
    ${!hasSeats ? `<div class="notice">${ic('info')}<span>The seat plan is not published yet, so rooms are not known.</span></div>` : ''}
    ${list.length ? list.map(card).join('') : emptyBox('exam', 'No exams found for this section in the current exam routine.')}
    ${hasSeats && list.length ? '<p class="muted small" style="margin:10px 0 0">When a section is split across rooms, the room list shows all of them with their seat counts. Your exact room is on the list at the exam floor.</p>' : ''}
  </div>` : ''}`;
}

// ---------- page: free rooms ----------
function currentSlot() {
  const t = R.dhakaNow().toTimeString().slice(0, 5);
  const s = data.slots.find(s => t < s.end) || data.slots[0];
  return s?.start;
}

function pageFree() {
  if (!data.entries.length) return noRoutine();
  state.freeDay ||= defaultDay();
  state.freeSlot ||= currentSlot();
  const free = R.freeRooms(data, state.freeDay, state.freeSlot);
  const bOf = r => r.split(/[-\s]/)[0];
  const buildings = ['All', ...new Set(data.rooms.map(bOf))];
  const shown = state.building === 'All' ? free : free.filter(r => bOf(r) === state.building);

  return `${sampleNotice()}${pageHead('Free rooms', 'Rooms with no class in the routine. Labs may still be locked.')}
  <div class="card">
    <div class="field-label">Day</div>
    ${dayChips(state.freeDay, 'fday')}
    <div class="field-label">Time</div>
    <div class="chips">${data.slots.map(s => `<button class="chip ${s.start === state.freeSlot ? 'active' : ''}" data-fslot="${s.start}">${R.prettyTime(s.start)}</button>`).join('')}</div>
    ${buildings.length > 2 ? `<div class="field-label">Building</div><div class="chips">${buildings.map(b => `<button class="chip ${b === state.building ? 'active' : ''}" data-build="${esc(b)}">${esc(b)}</button>`).join('')}</div>` : ''}
  </div>
  <div class="card">
    <div class="row" style="gap:12px"><div class="count">${shown.length}</div><div class="muted small">free rooms<br>${state.freeDay}, ${R.prettyTime(state.freeSlot)}</div></div>
    ${shown.length ? `<div class="rooms">${shown.map(r => `<div class="room">${esc(r)}</div>`).join('')}</div>` : emptyBox('door', 'Every room is busy at this time.')}
  </div>`;
}

// ---------- page: settings and data ----------
function pageUpdate(message = '') {
  const m = data.meta || {};
  const fileBtn = (id, label, accept) => `<label class="btn"><input type="file" id="${id}" accept="${accept}" hidden>${ic('upload')}${label}</label>`;
  return `${message ? `<div class="notice">${ic('info')}<span>${message}</span></div>` : ''}${pageHead('Settings and data', '')}
  <div class="card">
    <h3>${ic('book')}Department</h3>
    <select id="deptPick" style="width:100%">${departments.map(d => `<option value="${esc(d.id)}" ${d.id === dept.id ? 'selected' : ''}>${esc(d.short)} · ${esc(d.name)}</option>`).join('')}</select>
  </div>
  <div class="card">
    <h3>${ic('cal')}${esc(dept.short)} data</h3>
    <p class="muted small" style="margin-top:-4px">The routine, exam routine, seat plan and faculty list update by themselves from DIU's public pages every 3 hours.</p>
    <div class="stats">
      <div class="stat"><b>${data.entries.length}</b><span class="muted small">classes</span></div>
      <div class="stat"><b>${R.listOf(data, 'section').length}</b><span class="muted small">sections</span></div>
      <div class="stat"><b>${R.allTeachers(data).length}</b><span class="muted small">faculty</span></div>
      <div class="stat"><b>${exams.exams.length}</b><span class="muted small">exams</span></div>
    </div>
    <p class="muted small">Routine: ${esc(m.title || 'not loaded yet')}${m.updated ? ` (${esc(m.updated)})` : ''}<br>
    Exams: ${esc(exams.meta?.title || 'not loaded yet')}${exams.meta?.updated ? ` (${esc(exams.meta.updated)})` : ''}</p>
  </div>
  <div class="card">
    <h3>${ic('upload')}Import by hand</h3>
    <p class="muted small" style="margin-top:-4px">Only if something is missing. Files are read on your device; nothing is uploaded anywhere.</p>
    <label class="drop" id="drop">
      <input type="file" id="file" accept=".xlsx" hidden>
      <b>Class routine (.xlsx)</b><br><span class="muted small">choose or drop the file here</span>
    </label>
    <div class="row" style="margin-top:12px">
      ${fileBtn('teacherFile', 'Faculty list', '.xlsx,.csv')}
      ${fileBtn('examFile', 'Exam routine', '.xlsx,.csv')}
      ${fileBtn('seatFile', 'Seat plan', '.xlsx,.csv')}
    </div>
    <div class="row" style="margin-top:12px">
      <button class="btn link" id="dlJson">Download data as JSON</button>
      ${store.get(KEY.data(dept.id)) || store.get(KEY.exams(dept.id)) ? '<button class="btn link" id="resetData">Go back to the online data</button>' : ''}
    </div>
  </div>`;
}

// ---------- routing ----------
function render(message) {
  const hash = location.hash.replace(/^#\/?/, '') || 'my';
  const member = hash.match(/^(?:faculty|teacher)-(.+)$/);
  const person = hash.match(/^person-(.+)$/);
  const page = member || person ? 'faculty' : hash === 'teachers' ? 'faculty' : hash;
  document.querySelectorAll('[data-tab]').forEach(a => a.classList.toggle('active', a.dataset.tab === page));
  if (deptSelect) {
    deptSelect.innerHTML = departments.map(d => `<option value="${esc(d.id)}" ${d.id === dept.id ? 'selected' : ''}>${esc(d.short)}</option>`).join('');
  }
  const pages = { my: pageMy, search: pageSearch, faculty: pageFaculty, exams: pageExams, free: pageFree, update: pageUpdate };
  const decode = v => { try { return decodeURIComponent(v); } catch { return v; } };
  app.innerHTML = member ? pageFacultyMember(decode(member[1]))
    : person ? pagePerson(decode(person[1]))
    : (pages[page] || pageMy)(message);
  window.scrollTo({ top: 0 });
}

// ---------- data loading ----------
async function fetchJson(path, fallback) {
  if (!path) return fallback;
  try {
    const res = await fetch(path, { cache: 'no-cache' });
    return res.ok ? await res.json() : fallback;
  } catch { return fallback; }
}

async function loadDepartment(id) {
  dept = departments.find(d => d.id === id) || departments[0];
  store.set(KEY.dept, dept.id);
  const emptyRoutine = { meta: {}, slots: [], rooms: [], entries: [], teachers: {} };
  // a saved copy from "import by hand"; a broken one is dropped, not fatal
  const saved = key => { try { return JSON.parse(store.get(key) || 'null'); } catch { store.remove(key); return null; } };
  const savedData = saved(KEY.data(dept.id));
  const savedExams = saved(KEY.exams(dept.id));
  const [routine, examData, faculty] = await Promise.all([
    savedData?.entries ? savedData : fetchJson(dept.file, emptyRoutine),
    savedExams?.exams ? savedExams : fetchJson(dept.exams, { meta: {}, slots: [], exams: [], seats: [] }),
    fetchJson(dept.faculty, { directory: [], initials: {} }),
  ]);
  data = { ...emptyRoutine, ...routine };
  data.imported = !!savedData?.entries;
  // Faculty: who each routine initial is (see js/faculty.js buildFaculty).
  directory = faculty.directory || [];
  const person = url => directory.find(d => d.profile === url);
  const teachers = { ...(data.teachers || {}) };
  for (const [ini, m] of Object.entries(faculty.initials || {})) {
    const p = m.profile && person(m.profile);
    if (p) teachers[ini] = { ...teachers[ini], ...p, initial: ini, status: m.status };
    else if (m.candidates) teachers[ini] = { ...teachers[ini], initial: ini, status: 'possible', candidates: m.candidates.map(person).filter(Boolean) };
    else if (m.name) teachers[ini] = { ...teachers[ini], ...m, initial: ini };
  }
  data.teachers = teachers;
  exams = examData;
  exams.seats ||= [];
  state.myDay = state.facultyDay = state.freeDay = state.freeSlot = null;
  state.building = 'All';
  state.examSection = '';
  state.searchText = '';
}

async function switchDepartment(id) {
  await loadDepartment(id);
  render();
}

const saveData = () => store.set(KEY.data(dept.id), JSON.stringify(data));
const saveExams = () => store.set(KEY.exams(dept.id), JSON.stringify(exams));

async function readRows(file) {
  if (/\.csv$/i.test(file.name)) {
    // Simple CSV: commas, optional double quotes.
    const text = await file.text();
    const rows = text.split(/\r?\n/).map(line => (line.match(/("([^"]|"")*"|[^,]*)(,|$)/g) || [])
      .map(c => c.replace(/,$/, '').replace(/^"|"$/g, '').replace(/""/g, '"').trim()));
    return [{ name: file.name, rows }];
  }
  return readXlsx(await file.arrayBuffer());
}

// One function for every "import by hand" button.
const IMPORTERS = {
  file: async (sheets, name) => {
    const parsed = parseRoutine(sheets);
    if (!parsed.entries.length) throw new Error('No classes were found. Is this the class routine file?');
    data = { meta: { title: name, updated: new Date().toLocaleDateString() }, ...parsed, teachers: { ...data.teachers, ...parsed.teachers }, imported: true };
    saveData();
    return `Imported <b>${parsed.entries.length}</b> classes.`;
  },
  teacherFile: async sheets => {
    const teachers = parseTeachers(sheets);
    const n = Object.keys(teachers).length;
    if (!n) throw new Error('No faculty found. The file needs a header row with "Initial" and "Name".');
    data.teachers = { ...data.teachers, ...teachers };
    saveData();
    return `Added details for <b>${n}</b> faculty members.`;
  },
  examFile: async (sheets, name) => {
    const parsed = parseExamGrid(sheets);
    if (!parsed.exams.length) throw new Error('No exams found. Entries should look like "CSE221: Title [780] Batch-65".');
    exams = { meta: { title: name, updated: new Date().toLocaleDateString() }, ...parsed, seats: exams.seats };
    saveExams();
    return `Imported <b>${parsed.exams.length}</b> exams.`;
  },
  seatFile: async sheets => {
    const seats = parseSeatPlan(sheets);
    if (!seats.length) throw new Error('No rooms found. The file needs columns like Batch or Section, and Room.');
    exams.seats = seats;
    saveExams();
    return `Imported <b>${seats.length}</b> seat plan rows.`;
  },
};

async function importFile(kind, file) {
  try {
    const msg = await IMPORTERS[kind](await readRows(file), file.name.replace(/\.(xlsx|csv)$/i, ''));
    render(`${msg} (${esc(file.name)})`);
  } catch (err) {
    render(`Could not read that file: ${esc(err.message)}`);
  }
}

// ---------- events ----------
app.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  const d = b.dataset;
  if (d.myday) { state.myDay = d.myday; render(); }
  else if (d.fday2) { state.facultyDay = d.fday2; render(); }
  else if (d.stype) { state.searchType = d.stype; state.searchText = ''; render(); }
  else if (d.fday) { state.freeDay = d.fday; render(); }
  else if (d.fslot) { state.freeSlot = d.fslot; render(); }
  else if (d.build) { state.building = d.build; render(); }
  else if (b.id === 'changeSection') { store.remove(KEY.section(dept.id)); render(); }
  else if (b.id === 'printBtn') { try { window.print(); } catch { /* printing blocked here */ } }
  else if (b.id === 'icsBtn') {
    const s = mySection();
    download(`routine-${s}.ics`, buildIcs(R.classesForSection(data, s), { title: `Routine ${s}` }), 'text/calendar');
  }
  else if (b.id === 'dlJson') download(`routinemate-${dept.id}.json`, JSON.stringify({ routine: data, exams }, null, 1), 'application/json');
  else if (b.id === 'resetData') { store.remove(KEY.data(dept.id)); store.remove(KEY.exams(dept.id)); switchDepartment(dept.id); }
});

app.addEventListener('submit', e => {
  e.preventDefault();
  const f = new FormData(e.target);
  if (e.target.id === 'pickSection') { store.set(KEY.section(dept.id), cleanSection(f.get('section'))); render(); }
  if (e.target.id === 'searchForm') { state.searchText = f.get('q'); render(); }
  if (e.target.id === 'examForm') {
    state.examSection = cleanSection(f.get('section'));
    const id = String(f.get('studentId') || '').trim();
    if (id) store.set(KEY.studentId, id); else store.remove(KEY.studentId);
    render();
  }
});

app.addEventListener('change', e => {
  const t = e.target;
  if (t.id in IMPORTERS && t.files?.[0]) importFile(t.id, t.files[0]);
  if (t.id === 'deptPick') switchDepartment(t.value);
});

// Live filter on the faculty list: hide cards instead of re-rendering, so typing is not interrupted.
app.addEventListener('input', e => {
  if (e.target.id !== 'facultyFilter') return;
  const q = e.target.value.trim().toLowerCase();
  let shown = 0;
  document.querySelectorAll('#facultyGrid .teacher-card, #facultyGrid2 .teacher-card').forEach(card => {
    const hit = card.dataset.find.includes(q);
    card.hidden = !hit;
    if (hit) shown++;
  });
  document.getElementById('facultyNone').hidden = shown > 0;
});

// A photo that fails to load (or is blocked) falls back to the initials.
app.addEventListener('error', e => {
  const img = e.target;
  if (img.tagName === 'IMG' && img.dataset.initial) img.parentElement.textContent = img.dataset.initial;
}, true);

app.addEventListener('dragover', e => { const z = e.target.closest('#drop'); if (z) { e.preventDefault(); z.classList.add('over'); } });
app.addEventListener('dragleave', e => e.target.closest('#drop')?.classList.remove('over'));
app.addEventListener('drop', e => {
  if (!e.target.closest('#drop')) return;
  e.preventDefault();
  const f = e.dataTransfer.files[0];
  if (f) importFile('file', f);
});
deptSelect?.addEventListener('change', e => switchDepartment(e.target.value));
window.addEventListener('hashchange', () => render());

async function boot() {
  departments = await fetchJson('data/departments.json', [{ id: 'cse', short: 'CSE', name: 'Computer Science and Engineering', file: 'data/cse/routine.json', exams: 'data/cse/exams.json', faculty: 'data/cse/faculty.json' }]);
  await loadDepartment(store.get(KEY.dept) || 'cse');
  render();
}

boot().catch(err => { app.innerHTML = `<div class="card">Could not load the routine. ${esc(err.message)}</div>`; });

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => { /* offline mode not available here */ });
}
