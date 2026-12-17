#!/bin/sh
# Generuje ikony APDesign z ikon aplikacji webowej (apps/web/components/icons.tsx).
# Każdy kształt SVG (path, circle, rect) staje się kodem SwiftUI Path na siatce 16×16, łuki zamieniane są
# na krzywe Béziera. Grubość linii (1,5 albo 2) i wypełnienie zostają jak w webie. Uruchom po zmianie ikon.
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
TSX=${1:-"$ROOT/../apps/web/components/icons.tsx"}
OUT="$ROOT/Packages/APKit/Sources/APDesign/Icons.generated.swift"
/usr/bin/python3 -I - "$TSX" "$OUT" <<'PY'
import math, re, sys
src, out = sys.argv[1], sys.argv[2]
text = open(src, encoding="utf-8").read()
body = text[text.index("export const Icons = {"):]
icons = re.findall(r"\n  ([a-zA-Z]\w*): \(\s*<Svg>(.*?)</Svg>", body, re.S)
if len(icons) < 30:
    sys.exit(f"Za mało ikon w {src}: {len(icons)}")

def n(v):
    s = f"{v:.4f}".rstrip("0").rstrip(".")
    return "0" if s in ("-0", "") else s

def pt(x, y):
    return f"CGPoint(x: {n(x)}, y: {n(y)})"

def arc_to_cubics(x1, y1, rx, ry, phi, large, sweep, x2, y2):
    """Łuk SVG (punkty końcowe) → krzywe Béziera, wg SVG 1.1, dodatek F.6."""
    if rx == 0 or ry == 0:
        return [("L", x2, y2)]
    rx, ry = abs(rx), abs(ry)
    c, s = math.cos(math.radians(phi)), math.sin(math.radians(phi))
    dx, dy = (x1 - x2) / 2, (y1 - y2) / 2
    xp, yp = c * dx + s * dy, -s * dx + c * dy
    lam = xp * xp / (rx * rx) + yp * yp / (ry * ry)
    if lam > 1:
        rx, ry = rx * math.sqrt(lam), ry * math.sqrt(lam)
    num = rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp
    den = rx * rx * yp * yp + ry * ry * xp * xp
    k = math.sqrt(max(0, num / den)) * (-1 if large == sweep else 1)
    cxp, cyp = k * rx * yp / ry, -k * ry * xp / rx
    cx, cy = c * cxp - s * cyp + (x1 + x2) / 2, s * cxp + c * cyp + (y1 + y2) / 2
    ang = lambda ux, uy, vx, vy: math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)
    t1 = ang(1, 0, (xp - cxp) / rx, (yp - cyp) / ry)
    dt = ang((xp - cxp) / rx, (yp - cyp) / ry, (-xp - cxp) / rx, (-yp - cyp) / ry)
    if not sweep and dt > 0:
        dt -= 2 * math.pi
    elif sweep and dt < 0:
        dt += 2 * math.pi
    segs = max(1, math.ceil(abs(dt) / (math.pi / 2)))
    d = dt / segs
    a = 4 / 3 * math.tan(d / 4)
    res = []
    for i in range(segs):
        ta, tb = t1 + i * d, t1 + (i + 1) * d
        p = lambda t: (cx + rx * math.cos(t) * c - ry * math.sin(t) * s, cy + rx * math.cos(t) * s + ry * math.sin(t) * c)
        dp = lambda t: (-rx * math.sin(t) * c - ry * math.cos(t) * s, -rx * math.sin(t) * s + ry * math.cos(t) * c)
        (ax, ay), (bx, by) = p(ta), p(tb)
        (dax, day), (dbx, dby) = dp(ta), dp(tb)
        res.append(("C", ax + a * dax, ay + a * day, bx - a * dbx, by - a * dby, bx, by))
    return res

def path_d(d):
    toks = re.findall(r"[MmLlHhVvCcSsQqAaZz]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?", d)
    lines, i, cmd = [], 0, None
    x = y = sx = sy = 0.0
    last_c2 = None
    def num():
        nonlocal i
        v = float(toks[i]); i += 1
        return v
    def flag():
        # Flagi łuku mogą być sklejone („a1 1 0 011 1”): bierzemy jedną cyfrę.
        nonlocal i
        t = toks[i]
        if len(t) > 1 and t[0] in "01" and not t.startswith("0."):
            toks[i] = t[1:]
            return int(t[0])
        i += 1
        return int(float(t))
    while i < len(toks):
        if re.match(r"[A-Za-z]", toks[i]):
            cmd = toks[i]; i += 1
        rel = cmd.islower()
        C = cmd.upper()
        ox, oy = (x, y) if rel else (0.0, 0.0)
        if C == "Z":
            lines.append("p.closeSubpath()")
            x, y = sx, sy
            last_c2 = None
            continue
        if C == "M":
            x, y = ox + num(), oy + num()
            sx, sy = x, y
            lines.append(f"p.move(to: {pt(x, y)})")
            cmd = "l" if rel else "L"
            last_c2 = None
        elif C == "L":
            x, y = ox + num(), oy + num()
            lines.append(f"p.addLine(to: {pt(x, y)})"); last_c2 = None
        elif C == "H":
            x = ox + num(); lines.append(f"p.addLine(to: {pt(x, y)})"); last_c2 = None
        elif C == "V":
            y = oy + num(); lines.append(f"p.addLine(to: {pt(x, y)})"); last_c2 = None
        elif C in "CS":
            if C == "C":
                c1 = (ox + num(), oy + num())
            else:
                c1 = (2 * x - last_c2[0], 2 * y - last_c2[1]) if last_c2 else (x, y)
            c2 = (ox + num(), oy + num())
            x, y = ox + num(), oy + num()
            lines.append(f"p.addCurve(to: {pt(x, y)}, control1: {pt(*c1)}, control2: {pt(*c2)})")
            last_c2 = c2
        elif C == "Q":
            q = (ox + num(), oy + num())
            x, y = ox + num(), oy + num()
            lines.append(f"p.addQuadCurve(to: {pt(x, y)}, control: {pt(*q)})"); last_c2 = None
        elif C == "A":
            rx, ry, phi = num(), num(), num()
            large, sweep = flag(), flag()
            nx, ny = ox + num(), oy + num()
            for seg in arc_to_cubics(x, y, rx, ry, phi, large, sweep, nx, ny):
                if seg[0] == "L":
                    lines.append(f"p.addLine(to: {pt(seg[1], seg[2])})")
                else:
                    lines.append(f"p.addCurve(to: {pt(seg[5], seg[6])}, control1: {pt(seg[1], seg[2])}, control2: {pt(seg[3], seg[4])})")
            x, y = nx, ny; last_c2 = None
        else:
            sys.exit(f"Nieobsługiwane polecenie ścieżki {cmd} w {d}")
    return lines

def attrs(tag):
    return dict(re.findall(r'(\w+)="([^"]*)"', tag))

cases, shapes_out = [], []
for name, inner in icons:
    shapes = []
    for tag in re.findall(r"<(?:path|circle|rect)\b[^>]*/>", inner):
        a = attrs(tag)
        filled = 'fill="currentColor"' in tag and "{...s}" not in tag
        width = 2 if "strokeWidth={2}" in tag else 1.5
        if tag.startswith("<path"):
            body_lines = path_d(a["d"])
        elif tag.startswith("<circle"):
            cx, cy, r = float(a["cx"]), float(a["cy"]), float(a["r"])
            body_lines = [f"p.addEllipse(in: CGRect(x: {n(cx - r)}, y: {n(cy - r)}, width: {n(2 * r)}, height: {n(2 * r)}))"]
        else:
            x, y, w, h = (float(a[k]) for k in ("x", "y", "width", "height"))
            rx = float(a.get("rx", 0))
            body_lines = [f"p.addRoundedRect(in: CGRect(x: {n(x)}, y: {n(y)}, width: {n(w)}, height: {n(h)}), cornerSize: CGSize(width: {n(rx)}, height: {n(rx)}))"]
        style = ".fill" if filled else f".stroke({n(width)})"
        shapes.append((style, body_lines))
    if not shapes:
        sys.exit(f"Ikona {name} bez kształtów")
    cases.append(name)
    items = []
    for style, bl in shapes:
        inner_code = "\n".join(f"          {l}" for l in bl)
        items.append(f"        IconShape({style}) {{ p in\n{inner_code}\n        }},")
    shapes_out.append(f"    case .{name}:\n      [\n" + "\n".join(items) + "\n      ]")

swift = [
    "// Wygenerowane przez scripts/icons.sh z apps/web/components/icons.tsx. Nie edytuj ręcznie.",
    "import SwiftUI",
    "",
    "/// Ikony aplikacji webowej, 1:1 (siatka 16×16, linia 1,5).",
    "public enum APIcon: String, CaseIterable, Sendable {",
    *[f"  case {c}" for c in cases],
    "",
    "  /// Kształty ikony w kolejności rysowania.",
    "  var shapes: [IconShape] {",
    "    switch self {",
    *shapes_out,
    "    }",
    "  }",
    "}",
    "",
]
open(out, "w").write("\n".join(swift))
print(f"Ikony: {len(cases)} → {out}")
PY
