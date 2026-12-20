import test from 'node:test';
import assert from 'node:assert/strict';
import { noticeTitle, attachedFiles } from '../tools/update-from-website.mjs';
import { pdfItemsToSheets } from '../tools/pdf-rows.mjs';
import { parseRoutine } from '../js/parser.js';

test('notice title and attached files', () => {
  const html = '<html><head><title>CSE Final Examination Routine, Fall-2026</title></head><body>' +
    '<a href="/noticeFile/cse exam routine.pdf">Download</a><a href="/about">About</a>' +
    '<a href="https://daffodilvarsity.edu.bd/download-file/4200">file</a><a href="/photos/pdf/Report.pdf">footer</a></body></html>';
  assert.equal(noticeTitle(html), 'CSE Final Examination Routine, Fall-2026');
  assert.deepEqual(attachedFiles(html, 'https://daffodilvarsity.edu.bd/noticed/3791'), [
    'https://daffodilvarsity.edu.bd/noticeFile/cse%20exam%20routine.pdf',
    'https://daffodilvarsity.edu.bd/download-file/4200']);
});

test('class routine PDF text becomes rows the parser can read', () => {
  const items = [
    { page: 1, x: 40, y: 50, text: 'Saturday' },
    { page: 1, x: 40, y: 70, text: 'Room' }, { page: 1, x: 120, y: 70, text: '08:30-10:00' }, { page: 1, x: 260, y: 70, text: '10:00-11:30' },
    { page: 1, x: 40, y: 90, text: 'KT-201' }, { page: 1, x: 120, y: 90, text: 'CSE221(65_N)' }, { page: 1, x: 190, y: 90, text: 'ARK' },
    { page: 1, x: 260, y: 90, text: 'CSE222(64_A) MSH' },
  ];
  const r = parseRoutine(pdfItemsToSheets(items));
  assert.deepEqual(r.entries.map(e => [e.day, e.start, e.room, e.course, e.section, e.teacher]), [
    ['Saturday', '08:30', 'KT-201', 'CSE221', '65_N', 'ARK'],
    ['Saturday', '10:00', 'KT-201', 'CSE222', '64_A', 'MSH']]);
});

import { departmentFor, noticeType } from '../tools/update-from-website.mjs';
import { readFileSync } from 'node:fs';
const depts = JSON.parse(readFileSync(new URL('../data/departments.json', import.meta.url)));

test('notice titles find the right department and type', () => {
  assert.equal(departmentFor('CSE Final Examination Routine, Fall-2026', depts).id, 'cse');
  assert.equal(departmentFor('Class Routine of Software Engineering, Spring 2027', depts).id, 'swe');
  assert.equal(departmentFor('Class Routine of Information Technology and Management (ITM)', depts).id, 'itm');
  assert.equal(departmentFor('Notice regarding Eid holiday', depts), null);
  assert.equal(noticeType('Seat Plan, Final Exam Fall 2026'), 'seat');
  assert.equal(noticeType('Final Examination Routine'), 'exam');
  assert.equal(noticeType('Main Class Routine (V5.1)'), 'class');
  assert.equal(depts.length, 34);
  assert.ok(depts.every(d => d.notice), 'every department has a notice page');
});

import { noticeList, listedType, isRecent } from '../tools/update-from-website.mjs';

test('department notice page: newest class routine, final exam routine and seat plan', () => {
  const row = (id, title, cat) => `<div class="item"><a href="https://webbackend.daffodilvarsity.edu.bd/noticed/${id}"><i class="fa"></i> ${title}</a>` +
    `<span>Computer Science and Engineering</span><span><i></i> ${cat}</span><span>15th December 2026</span></div>`;
  const html = row(4093, 'Final Examination Seat Plan (Fall-2026)', 'Examination') +
    row(4090, 'CSE Final Examination Routine, Fall-2026', 'Examination') +
    row(4068, "Fees Payment Schedule of Fall'2026 Final Examination", 'Tuition Fee') +
    row(4046, 'CSE Class Routine Version 5.1 - Fall 2026', 'Class Schedule') +
    row(4029, 'Updated Midterm Examination Routine and Seat Plan [Fall-2026]', 'Examination') +
    row(4004, 'CSE Class Routine Version 4.1 - Fall 2026', 'Class Schedule') +
    row(3999, 'Final Improvement Examination Routine for Summer 2026', 'Examination');
  const list = noticeList(html);
  assert.equal(list.length, 7);
  assert.deepEqual(list[3], { id: 4046, title: 'CSE Class Routine Version 5.1 - Fall 2026', category: 'Class Schedule', date: '2026-12-15' });
  assert.equal(isRecent(list[3], Date.parse('2026-12-21')), true);
  assert.equal(isRecent({ date: '2021-05-02' }, Date.parse('2026-12-21')), false);
  assert.equal(isRecent({ date: '' }), false);
  assert.deepEqual(list.map(listedType), ['seat', 'exam', null, 'class', null, 'class', null]);
  assert.equal(listedType({ title: 'Fall 2026 timetable (BBA)', category: 'Class Schedule' }), 'class');
  const ice = '<div class="notice-btn"><a href="#" onclick="myFunction(17,4095)" class="yourlink4095 noticeFile" data-bs-ref="4095"><strong>Final Exam Routine, Fall 2026 - Department of ICE </strong></a></div>' +
    '<div class="col-md-2"><i class="fas fa-edit"></i> Examination </div><div class="col-md-3"><i></i> 19th December 2026</div>';
  assert.deepEqual(noticeList(ice), [{ id: 4095, title: 'Final Exam Routine, Fall 2026 - Department of ICE', category: 'Examination', date: '2026-12-19' }]);
  assert.equal(listedType({ title: 'Routine of Final Examination Fall-2026' }), 'exam');
  assert.equal(listedType({ title: 'BSS (Hons) Final Exam Schedule, Fall 2026' }), 'exam');
});
