"""Make a SAMPLE exam routine PDF shaped like a DIU final exam routine (made-up data),
used by the tests to check the PDF reader. Needs reportlab."""
import sys
from reportlab.lib.pagesizes import A4, landscape
from reportlab.pdfgen import canvas

ROWS = [
    ("05/01/2027", "Tuesday", [
        ["CSE221: Object Oriented Programming [780] Batch-65", "MAT211: Engineering Mathematics [500] Batch-66"],
        ["CSE321: Computer Networks [800] Batch-64"],
        ["CSE453: Wireless Sensor Network [300] Batch-63"]]),
    ("07/01/2027", "Thursday", [
        ["CSE222: Object Oriented Programming Lab [700] Batch-65_N"],
        [],
        ["CSE331: Compiler Design [650] Batch-64", "STA101: Statistics [420] Batch-66"]]),
]

def build(path):
    c = canvas.Canvas(path, pagesize=landscape(A4))
    w, h = landscape(A4)
    c.setFont("Helvetica-Bold", 14)
    c.drawString(40, h - 40, "CSE Final Examination Routine (sample)")
    c.setFont("Helvetica", 9)
    c.drawString(40, h - 58, "Slot A: 9:00 AM to 11:00 AM, Slot B: 12:00 PM to 2:00 PM, Slot C: 3:00 PM to 5:00 PM")
    xs = [40, 160, 390, 620]
    y = h - 90
    c.setFont("Helvetica-Bold", 10)
    for x, t in zip(xs, ["Date", "Slot A", "Slot B", "Slot C"]):
        c.drawString(x, y, t)
    c.setFont("Helvetica", 8)
    y -= 24
    for date, day, slots in ROWS:
        lines = max(sum(2 for _ in s) for s in slots) or 2
        mid = y - (lines * 10) / 2
        c.drawString(xs[0], mid, date)
        c.drawString(xs[0], mid - 10, day)
        for k, entries in enumerate(slots):
            yy = y
            for e in entries:
                code_title, rest = e.split(" [", 1)
                c.drawString(xs[k + 1], yy, code_title)       # wraps onto two lines,
                c.drawString(xs[k + 1], yy - 10, "[" + rest)  # like the real file
                yy -= 22
        y -= lines * 11 + 16
    c.save()

if __name__ == "__main__":
    build(sys.argv[1] if len(sys.argv) > 1 else "tests/fixtures/sample-exam-routine.pdf")
