// ics.js
// Builds a calendar file (.ics) so a student can add their weekly classes
// to Google Calendar, Apple Calendar or Outlook. Each class repeats weekly.

import { DAYS } from './parser.js';

const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;

// The next date (from `from`) that falls on the given weekday name.
function nextDate(dayName, from) {
  const jsDay = (DAYS.indexOf(dayName) + 6) % 7; // Saturday -> 6, Sunday -> 0 ...
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  d.setDate(d.getDate() + ((jsDay - d.getDay() + 7) % 7));
  return d;
}

export function buildIcs(classes, { title = 'Class routine', weeks = 16, from = new Date() } = {}) {
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//RoutineMate//EN', 'CALSCALE:GREGORIAN',
    `X-WR-CALNAME:${title}`,
    // Bangladesh is UTC+6 all year (no daylight saving).
    'BEGIN:VTIMEZONE', 'TZID:Asia/Dhaka', 'BEGIN:STANDARD', 'DTSTART:19700101T000000',
    'TZOFFSETFROM:+0600', 'TZOFFSETTO:+0600', 'TZNAME:BST', 'END:STANDARD', 'END:VTIMEZONE',
  ];
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  classes.forEach((c, i) => {
    const d = ymd(nextDate(c.day, from));
    lines.push(
      'BEGIN:VEVENT',
      `UID:${d}-${c.start.replace(':', '')}-${c.course}-${c.section}-${i}@routinemate`,
      `DTSTAMP:${stamp}`,
      `DTSTART;TZID=Asia/Dhaka:${d}T${c.start.replace(':', '')}00`,
      `DTEND;TZID=Asia/Dhaka:${d}T${c.end.replace(':', '')}00`,
      `RRULE:FREQ=WEEKLY;COUNT=${weeks}`,
      `SUMMARY:${c.course} (${c.section})`,
      `LOCATION:Room ${c.room}`,
      `DESCRIPTION:Teacher: ${c.teacher || '-'}`,
      'END:VEVENT',
    );
  });
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}
