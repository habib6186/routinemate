# RoutineMate

A class routine finder for DIU students. Open it on your phone, pick your department and section once, and see today's classes, the class going on now, your whole week and your exams with rooms. You can also look up any faculty member by their DIU initial (classes, rooms, free time, office room, photo), any room or course, and find rooms that are free at a given time.

The data updates by itself: every 3 hours a scheduled job checks DIU's public notice board and rebuilds the data when a new class routine, exam routine or seat plan is posted. It ships with the CSE Fall 2026 class routine (V5.1), final exam routine and seat plan.

> RoutineMate is a student project. It is **not** an official app of Daffodil International University. Routines, faculty names, initials and photos belong to DIU and come from its public pages; photos are shown from DIU's own faculty site, not copied into this repository. Always check the notice board for last-minute changes.

## Features

- **Departments**: all 34 DIU departments in the top bar. Each keeps its own routine, faculty, exams and saved section; a department's data appears as soon as it posts a routine on the notice board.
- **My routine**: choose your section (for example `73_A`; the box shows the newest batch of the chosen department) once.
  - "Now" and "Next" class for today, day tabs (Saturday to Thursday), whole-week table
  - **Add to calendar** (`.ics` with weekly repeating classes) and **Print or save PDF**
- **Faculty**: search by name or initial. Everyone in the routine by their DIU initial, plus everyone on DIU's faculty page. Each page shows
  - photo, name, designation, email and phone exactly as published on their DIU profile, with a link to it
  - where they are teaching right now and their next class today
  - classes per day with **room** and section
  - **free time** per day (slots with no class), joined into ranges like "10:00 AM – 1:00 PM"
- **Exams**: enter your section to see each exam's **date, time, course, course teacher and rooms** (with seat counts when a section is split over rooms), with "Today", "Tomorrow", "In 5 days". Electives your section is not seated for are left out.
- **Search** the class routine by section, room or course.
- **Free rooms**: pick a day and time slot to see every room with no class, filtered by building.
- **Settings and data** (gear icon): department, what is loaded, and import by hand if needed (class routine, faculty list, exam routine, seat plan as `.xlsx` or `.csv`). Files are read on the device; nothing is uploaded.
- **Works offline** after the first visit (installable PWA, "Add to Home screen").
- No server, no database, no sign-in, no tracking.

## Run it

You need any static file server (the app uses ES modules, so opening `index.html` from disk will not work).

```bash
git clone https://github.com/habib6186/routinemate.git
cd routinemate
python3 -m http.server 8000      # or: npm start
```

Open http://localhost:8000.

Tests (Node 20 or newer):

```bash
npm install     # only pdfjs-dist, used to read PDF routines
npm test
```

### Put it online for free (GitHub Pages)

Repository **Settings > Pages**: Source "Deploy from a branch", branch `main`, folder `/ (root)`. The site appears at `https://<your-username>.github.io/routinemate/`.

## Automatic updates from the university website

`.github/workflows/update-routine.yml` runs `tools/update-from-website.mjs` every 3 hours (and when you press **Actions > Update routine from website > Run workflow**).

1. Each department has a public notice page on DIU's site (`https://webbackend.daffodilvarsity.edu.bd/department-notice/cse`; the `notice` name in `data/departments.json`). The script finds the newest class routine, final exam routine and seat plan listed there (midterm, retake and improvement notices are skipped).
2. If that notice is new since the last run (`data/update-state.json`), it opens the notice page (`/noticed/4046`) and downloads the attached PDF or Excel file.
3. The file is read with the same code the app uses (`.xlsx` directly, `.pdf` through pdf.js) and that department's `data/<dept>/routine.json` or `exams.json` is rewritten.
4. Faculty (once a week): it reads the department's faculty page on faculty.daffodilvarsity.edu.bd (name, designation, photo, profile link) and each profile (email, phone as DIU publishes them), and writes `data/<dept>/faculty.json`. DIU's pages do not say which initial belongs to whom, so each routine initial is matched by name letters ("Abdul Bari Chowdhury" -> ABC) among faculty who are not on leave: **likely** when exactly one name fits, **possible** when several do (all are shown). The app says so on the page. An official initials list (`facultyInitials` in `tools/sources.json`) or a hand-checked entry in `data/<dept>/faculty-overrides.json` (`{ "ABC": "<profile URL>" }`) marks an initial **confirmed**.
5. The workflow commits the new data. Phones get it the next time the app is opened online.

Settings are in `tools/sources.json` (website, notice pages, faculty pages and initials lists) and `data/departments.json` (departments and their title patterns).

Only public notice pages and their attached files are read; nothing behind a login.

To turn the workflow on after pushing: **Settings > Actions > General > Workflow permissions > Read and write permissions**.

### Limits

- The readers are built and tested on the CSE Fall 2026 PDFs (class routine V5.1, final exam routine, seat plan). Other departments may lay out their files differently and need a small change.
- DIU's faculty pages do not show initials, so names are matched by letters (68 of 198 CSE initials match one person, 25 match several). Add confirmed ones to `faculty-overrides.json`.
- The exam routine has no rooms; they come from the seat plan. When a section is split over several rooms, the app lists them all with seat counts.
- If a notice's title or file format changes, the patterns in `tools/sources.json` and `js/*parser.js` may need a small change. Each has tests in `tests/`.

## Loading data by hand

```bash
# class routine (.pdf or .xlsx) -> data/routine.json (move it to data/<dept>/)
node tools/build-data.mjs "main-class-routine-cse.pdf" "Class Routine CSE Spring 2027"

# exam routine (.pdf or .xlsx) and optional seat plan (.pdf, .xlsx or .csv) -> data/exams.json
node tools/build-exams.mjs "cse-exam-routine.pdf" "seat-plan.pdf" "CSE Final Exam Routine, Spring 2027"
```

Made-up sample files for the tests live in `tests/fixtures/`.

## How it works

Plain HTML, CSS and JavaScript. No framework, no build step.

```
notice board ─► update-from-website.mjs ─► xlsx-reader / pdf.js ─► parser.js / exam-parser.js ─► data/*.json ─► app.js
                (GitHub Actions)              (file -> cells)          (cells -> lists)
```

1. **Reading Excel** (`js/xlsx-reader.js`). An `.xlsx` file is a ZIP of XML files. The reader finds the ZIP's file list, unzips the sheets with the browser's built-in `DecompressionStream`, and pulls each cell's value out of the XML. Merged cells are filled in. No library.
2. **Class routine PDF** (`js/pdf-routine.js`). The DIU routine prints the room name again in every time slot, so each room name marks one cell; the course and teacher text belongs to the nearest room on its left, and wrapped sections like `CSE113(RE_C(3` / `C))` are joined. The seat plan PDF is read as a table with the rooms listed under each section.
   **Class routine Excel** (`js/parser.js`). It finds the day (sheet name, title row or a cell left of the room), the header row with time slots like `08:30-10:00` (times before 8 are afternoon), and room rows with `CSE221(65_A)` and a teacher initial. Each class becomes `{ day, start, end, room, course, section, teacher }`. A sheet with "Initial" and "Name" columns is read as the faculty list (name, designation, office room, email).
3. **Exam routine** (`js/exam-parser.js`). The exam routine is a grid of date blocks and slot columns (Slot A, B, C). Every `Batch-65` is an anchor: the course code, title and `[students]` nearest to it in the same block and slot column belong to it, and electives that share one batch (`CSE437 ... / CSE443 ...`) become one exam each. Slot times come from the header.
4. **Seat plan** (`js/exam-parser.js`). Rows with a room and a batch or section, and optionally a course, date or student ID range. For an exam, the app keeps the rows that match the student's batch, section, course and ID.
5. **Questions** (`js/routine.js`). Small pure functions: classes for a section, teacher, room or course; free rooms (all rooms minus rooms used in that slot); a teacher's free slots per day; now and next class.
6. **Pages** (`js/app.js`). The URL hash picks the page (`#my`, `#faculty`, `#faculty-TAK`, `#exams`, ...). Each page is a function that returns HTML for the current data. Text from files is escaped before it goes into the page.
7. **Offline** (`sw.js`). App files are cached; data files are "network first", so new data shows when online and the saved copy is used offline.

## Project structure

```
index.html, css/style.css           page shell and light theme
js/app.js                           pages and events
js/parser.js                        class routine (.xlsx) + faculty list sheet
js/pdf-routine.js                   class routine and seat plan PDFs
js/exam-parser.js                   exam routine + seat plan
js/faculty.js                       faculty page + profiles + initial matching -> faculty.json
js/routine.js                       search, free rooms, teacher free time, now/next
js/xlsx-reader.js                   tiny .xlsx reader
js/ics.js                           calendar file
data/departments.json               all departments, their data files and notice patterns
data/cse/routine.json, exams.json   CSE Fall 2026 data
data/cse/faculty.json               CSE faculty from DIU's faculty page
data/cse/faculty-overrides.json     hand-checked initial -> profile links
tools/update-from-website.mjs       automatic update (notice board)
tools/sources.json                  updater settings
tools/pdf-lines.mjs, pdf-rows.mjs   PDF text with positions (pdf.js)
tools/build-data.mjs, build-exams.mjs   build data from files by hand
.github/workflows/update-routine.yml    runs the updater every 3 hours
tests/                              node:test unit tests
```

## License

MIT
