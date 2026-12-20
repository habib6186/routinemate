import test from 'node:test';
import assert from 'node:assert/strict';
import { parseClassRoutinePdfItems, parseSeatPlanPdfItems } from '../js/pdf-routine.js';
import { parseFacultyDirectory, parseInitialsTable, joinFaculty, normName, itemsToTable } from '../js/faculty.js';

// Positions copied from the shape of the real Fall 2026 files (made-up rows).
const it = (x, y, text, page = 1) => ({ page, x, y, text });

test('class routine PDF: room printed in every slot, wrapped sections, lab rows', () => {
  const items = [
    it(575, 101, 'SATURDAY'),
    it(121, 113, '08:30-10:00'), it(303, 113, '10:00-11:30'),
    it(71, 126, 'Room'), it(130, 126, 'Course'), it(189, 126, 'Teacher'), it(252, 126, 'Room'),
    it(68, 151, 'KT-208'), it(116, 151, 'PHY101(72_B)'), it(192, 151, 'MAK'), it(250, 151, 'KT-208'), it(298, 151, 'CSE431(65_D)'), it(375, 151, 'MSS'),
    it(116, 160, 'CSE113(RE_C(3'), it(68, 168, 'KT-218'), it(192, 168, 'MB'), it(128, 176, 'C))'), it(250, 168, 'KT-218'), it(298, 168, 'Tutorial Class'),
    // next page: no header, same day continues; a lab room on three lines
    it(68, 63, 'KT-504', 2), it(250, 63, 'KT-504', 2), it(114, 82, 'CSE454(65_N)', 2), it(196, 82, 'MSK', 2), it(64, 95, '(COM LAB)', 2), it(245, 95, '(COM LAB)', 2),
  ];
  const r = parseClassRoutinePdfItems(items);
  assert.deepEqual(r.entries.map(e => [e.day, e.start, e.room, e.course, e.section, e.teacher]), [
    ['Saturday', '08:30', 'KT-208', 'PHY101', '72_B', 'MAK'],
    ['Saturday', '10:00', 'KT-208', 'CSE431', '65_D', 'MSS'],
    ['Saturday', '08:30', 'KT-218', 'CSE113', 'RE_C', 'MB'],
    ['Saturday', '08:30', 'KT-504', 'CSE454', '65_N', 'MSK'],
  ]);
  assert.deepEqual(r.rooms, ['KT-208', 'KT-218', 'KT-504']);
});

test('seat plan PDF: rooms listed under each section', () => {
  const items = [
    it(141, 58, 'Date: 21-12-2026'), it(263, 58, 'Slot: A (09:00 AM - 11:00 AM)'),
    it(77, 124, 'Course Code'), it(186, 124, 'Course Title'), it(287, 124, 'Tech. Int.'), it(348, 124, 'Section'), it(400, 124, 'Room No'), it(464, 124, 'Seat(s)'), it(526, 124, 'Total'),
    it(31, 153, 'Depart'), it(74, 153, 'CSE453'), it(159, 153, 'Wireless Sensor Network'), it(287, 153, 'EHL'), it(344, 153, '65_N'), it(401, 153, '514'), it(458, 153, '5'), it(514, 153, '50'),
    it(31, 165, 'ment of'), it(401, 173, '515'), it(458, 173, '8'),
  ];
  const s = parseSeatPlanPdfItems(items);
  assert.deepEqual(s.map(x => [x.date, x.slot, x.course, x.section, x.teacher, x.room, x.seats, x.batch]), [
    ['2026-12-21', 'A', 'CSE453', '65_N', 'EHL', '514', 5, '65'],
    ['2026-12-21', 'A', 'CSE453', '65_N', 'EHL', '515', 8, '65'],
  ]);
});

test('faculty: directory page, initials list, and joining by name', () => {
  const html = `<div class="card"><a href="/profile/cse/rashed.html"><img src="/images/teacher/abc.jpg"></a>
    <h4><a href="/profile/cse/rashed.html">Professor Dr. Sheak Rashed Haider Noori</a></h4><p>Professor &amp; Head</p></div>
    <div class="card"><a href="/profile/cse/x.html"><img src="/images/teacher/pic.jpg"></a><h4>Mr. Example Person</h4><p>Lecturer</p></div>`;
  const dir = parseFacultyDirectory(html, 'https://faculty.daffodilvarsity.edu.bd/teachers/cse.html');
  assert.equal(dir.length, 2);
  assert.equal(dir[0].name, 'Professor Dr. Sheak Rashed Haider Noori');
  assert.equal(dir[0].designation, 'Professor & Head');
  assert.equal(dir[0].photo, 'https://faculty.daffodilvarsity.edu.bd/images/teacher/abc.jpg');
  assert.equal(dir[0].profile, 'https://faculty.daffodilvarsity.edu.bd/profile/cse/rashed.html');
  assert.equal(dir[1].photo, ''); // placeholder picture

  const table = itemsToTable([it(40, 50, 'Name'), it(220, 50, 'Initial'), it(300, 50, 'Designation'),
    it(40, 70, 'Dr. Sheak Rashed Haider Noori'), it(220, 70, 'SRH'), it(300, 70, 'Professor'),
    it(40, 90, 'Unknown Teacher'), it(220, 90, 'UTX'), it(300, 90, 'Lecturer')]);
  const initials = parseInitialsTable(table);
  assert.deepEqual(Object.keys(initials), ['SRH', 'UTX']);
  const members = joinFaculty(initials, dir);
  assert.equal(members.SRH.photo, dir[0].photo);
  assert.equal(members.UTX.photo, ''); // no exact name match, so no photo
  assert.equal(normName('Professor Dr. Md. Fokhray Hossain'), 'fokhray hossain');
});

import { initialsFromName, buildFaculty, parseFacultyProfile } from '../js/faculty.js';

test('initials from a name, with and without a leading Md.', () => {
  assert.deepEqual(initialsFromName('Ms. Syada Tasmia Alvi'), ['STA']);
  assert.ok(initialsFromName('Mr. Md. Shah Jalal').includes('MSJ'));
  assert.ok(initialsFromName('Mr. Md. Shah Jalal').includes('SJ'));
});

test('matching routine initials: likely, possible, confirmed, and leave excluded', () => {
  const dir = [
    { name: 'Ms. Syada Tasmia Alvi', designation: 'Lecturer', profile: 'p/sta' },
    { name: 'Mr. Shamim Hossain', designation: 'Lecturer', profile: 'p/sh1' },
    { name: 'Mr. Shahadat Hossain', designation: 'Assistant Professor', profile: 'p/sh2' },
    { name: 'Mr. Tanvir Ahmed Kabir', designation: 'Lecturer (Study Leave)', profile: 'p/tak' },
  ];
  const f = buildFaculty(dir, ['STA', 'SH', 'TAK', 'ZZZ'], {}, { ZZZ: 'p/sh1' });
  assert.deepEqual(f.initials.STA, { status: 'likely', profile: 'p/sta' });
  assert.deepEqual(f.initials.SH, { status: 'possible', candidates: ['p/sh1', 'p/sh2'] });
  assert.equal(f.initials.TAK, undefined); // on study leave, so not matched
  assert.deepEqual(f.initials.ZZZ, { status: 'confirmed', profile: 'p/sh1' });
});

test('contact details from a profile page', () => {
  const html = '<div><h2>Ms. Example</h2><p>Lecturer</p><p>E-mail: <a href="mailto:example.cse@diu.edu.bd">example.cse@diu.edu.bd</a></p>' +
    '<p>Phone</p><p>+880-2-1234567, Ext-111</p><p>Cell-Phone</p><p>01700-000000</p></div>';
  assert.deepEqual(parseFacultyProfile(html), { email: 'example.cse@diu.edu.bd', phone: '+880-2-1234567, Ext-111', cell: '01700-000000' });
});
