import test from 'node:test';
import assert from 'node:assert/strict';
import { noticeTitle, attachedFiles } from '../tools/update-from-website.mjs';
import { pdfItemsToSheets } from '../tools/pdf-rows.mjs';
import { parseRoutine } from '../js/parser.js';

test('notice title and attached files', () => {
  const html = '<html><head><title>CSE Final Examination Routine, Fall-2026</title></head><body>' +
    '<a href="/noticeFile/cse exam routine.pdf">Download</a><a href="/about">About</a>' +
    '<a href="https://daffodilvarsity.edu.bd/download-file/4200">file</a></body></html>';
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
  assert.equal(depts.length, 33);
});
