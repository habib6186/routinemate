"""Make a SAMPLE routine workbook in the same shape as a DIU master routine.

The data is made up (fake teacher initials, random rooms). It only exists so
the app has something to show before you import the real routine file.

Layout written here (one sheet per day):
    row 1: day name
    row 2: Room | 08:30-10:00 (2 cols) | 10:00-11:30 (2 cols) | ...
    row 3: blank | Course | Teacher | Course | Teacher | ...
    row 4+: KT-201 | CSE221(65_N) | ABC | ...
Plus a "Teachers" sheet: Initial | Teacher Name | Designation | Office Room | Email
"""
import random
import sys
from openpyxl import Workbook

DAYS = ["Saturday", "Sunday", "Monday", "Tuesday", "Wednesday", "Thursday"]
SLOTS = ["08:30-10:00", "10:00-11:30", "11:30-01:00",
         "01:00-02:30", "02:30-04:00", "04:00-05:30"]
ROOMS = [f"KT-{f}{n:02d}" for f in (2, 3, 4) for n in (1, 2, 3, 4, 5, 6, 7, 8)] + \
        [f"AB4-{f}{n:02d}" for f in (5, 6) for n in (1, 2, 3, 4)]
COURSES = ["CSE221", "CSE222", "CSE223", "CSE224", "CSE225", "CSE226",
           "CSE311", "CSE312", "CSE313", "CSE314", "CSE321", "CSE322",
           "CSE331", "CSE332", "CSE411", "CSE412", "CSE421", "CSE422",
           "CSE431", "CSE432", "CSE441", "CSE453", "MAT211", "STA101"]
# Made-up teachers: (initial, name, designation, office room)
TEACHER_INFO = [
    ("ARK", "Arif Rahman Khan", "Associate Professor", "KT-1004"),
    ("MSH", "Mahmuda Sultana Haque", "Assistant Professor", "KT-1005"),
    ("TAK", "Tanvir Ahmed Kabir", "Lecturer", "KT-1102"),
    ("NRS", "Nusrat Rahman Shoshi", "Senior Lecturer", "KT-1102"),
    ("FHM", "Fahim Hasan Mridha", "Lecturer", "KT-1103"),
    ("SAJ", "Sadia Afrin Jui", "Lecturer", "KT-1103"),
    ("RBK", "Rakib Bin Kamal", "Assistant Professor", "KT-1006"),
    ("MZI", "Mehedi Zaman Imon", "Senior Lecturer", "KT-1104"),
    ("SSN", "Sharmin Sultana Nipa", "Lecturer", "KT-1104"),
    ("DKR", "Dipankar Kumar Roy", "Associate Professor", "KT-1007"),
    ("JHN", "Jannatul Hasan Nabila", "Lecturer", "KT-1105"),
    ("LMN", "Lamia Mahbub Nishi", "Lecturer", "KT-1105"),
    ("OPR", "Omar Parvez Rana", "Senior Lecturer", "KT-1106"),
    ("QTA", "Quazi Tahmid Ahsan", "Professor", "KT-1001"),
    ("UVW", "Umme Wasima Urmi", "Lecturer", "KT-1106"),
    ("XYZ", "Zahid Yasir Hossain", "Assistant Professor", "KT-1008"),
    ("HMR", "Habiba Mahzabin Rimi", "Lecturer", "KT-1107"),
    ("KRB", "Kamrul Rahman Bappy", "Senior Lecturer", "KT-1107"),
]
TEACHERS = [t[0] for t in TEACHER_INFO]
SECTIONS = [f"{b}_{s}" for b in (63, 64, 65, 66) for s in "ABCDEFGHJKLMN"]


def build(path, seed=7):
    rnd = random.Random(seed)
    # every section takes 4-5 courses, each course meets twice a week
    plan = []  # (section, course, teacher)
    for sec in SECTIONS:
        for c in rnd.sample(COURSES, rnd.randint(4, 5)):
            plan.append((sec, c, rnd.choice(TEACHERS)))
    busy_sec, busy_teacher, busy_room = set(), set(), set()
    table = {}  # (day, slot, room) -> (course, section, teacher)
    for sec, course, teacher in plan:
        placed = 0
        tries = 0
        while placed < 2 and tries < 500:
            tries += 1
            d, s, r = rnd.randrange(6), rnd.randrange(6), rnd.choice(ROOMS)
            if (d, s, sec) in busy_sec or (d, s, teacher) in busy_teacher or (d, s, r) in busy_room:
                continue
            busy_sec.add((d, s, sec)); busy_teacher.add((d, s, teacher)); busy_room.add((d, s, r))
            table[(d, s, r)] = (course, sec, teacher)
            placed += 1

    wb = Workbook()
    wb.remove(wb.active)
    for d, day in enumerate(DAYS):
        ws = wb.create_sheet(day)
        ws.cell(1, 1, day)
        ws.cell(2, 1, "Room")
        for s, slot in enumerate(SLOTS):
            col = 2 + s * 2
            ws.cell(2, col, slot)
            ws.merge_cells(start_row=2, start_column=col, end_row=2, end_column=col + 1)
            ws.cell(3, col, "Course")
            ws.cell(3, col + 1, "Teacher")
        for i, room in enumerate(ROOMS):
            row = 4 + i
            ws.cell(row, 1, room)
            for s in range(6):
                hit = table.get((d, s, room))
                if hit:
                    course, sec, teacher = hit
                    ws.cell(row, 2 + s * 2, f"{course}({sec})")
                    ws.cell(row, 3 + s * 2, teacher)
    # Teachers' initial list, like the one many routine files carry on a last sheet
    ws = wb.create_sheet("Teachers")
    ws.append(["Initial", "Teacher Name", "Designation", "Office Room", "Email"])
    for ini, name, desig, room in TEACHER_INFO:
        ws.append([ini, name, desig, room, f"{ini.lower()}@example.edu"])
    wb.save(path)


if __name__ == "__main__":
    build(sys.argv[1] if len(sys.argv) > 1 else "tests/fixtures/sample-routine.xlsx")
