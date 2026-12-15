#!/bin/sh
# Generuje kolory APDesign z tokenów aplikacji webowej (apps/web/app/globals.css).
# Każdy token z :root (jasny) i :root[data-theme="dark"] (ciemny) staje się kolorem w katalogu zasobów
# oraz stałą w Tokens.generated.swift. Uruchom po zmianie palety w webie.
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
CSS=${1:-"$ROOT/../apps/web/app/globals.css"}
OUT="$ROOT/Packages/APKit/Sources/APDesign"
/usr/bin/python3 -I - "$CSS" "$OUT" <<'PY'
import json, os, re, shutil, sys
css, out = sys.argv[1], sys.argv[2]
src = open(css, encoding="utf-8").read()

def block(selector):
    m = re.search(re.escape(selector) + r"\s*\{([^}]*)\}", src)
    if not m:
        sys.exit(f"Brak bloku {selector} w {css}")
    return dict(re.findall(r"--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;", m.group(1)))

light, dark = block(":root"), block(':root[data-theme="dark"]')
missing = sorted(set(light) ^ set(dark))
if missing:
    sys.exit(f"Tokeny bez pary jasny/ciemny: {', '.join(missing)}")

def comps(hexv):
    return {k: f"0x{hexv[i:i+2].upper()}" for k, i in (("red", 1), ("green", 3), ("blue", 5))} | {"alpha": "1.000"}

def ident(name):
    head, *rest = name.split("-")
    return head + "".join(p[:1].upper() + p[1:] for p in rest)

cat = os.path.join(out, "Resources", "Colors.xcassets")
shutil.rmtree(cat, ignore_errors=True)
os.makedirs(cat)
info = {"info": {"author": "xcode", "version": 1}}
json.dump(info, open(os.path.join(cat, "Contents.json"), "w"), indent=2)
for name in sorted(light):
    d = os.path.join(cat, f"{name}.colorset")
    os.makedirs(d)
    json.dump({
        "colors": [
            {"idiom": "universal", "color": {"color-space": "srgb", "components": comps(light[name])}},
            {"idiom": "universal", "appearances": [{"appearance": "luminosity", "value": "dark"}],
             "color": {"color-space": "srgb", "components": comps(dark[name])}},
        ],
        **info,
    }, open(os.path.join(d, "Contents.json"), "w"), indent=2)

lines = [
    "// Wygenerowane przez scripts/tokens.sh z apps/web/app/globals.css. Nie edytuj ręcznie.",
    "import SwiftUI",
    "",
    "extension APColor {",
]
for name in sorted(light):
    lines.append(f"  /// `--{name}`: jasny {light[name]}, ciemny {dark[name]}.")
    lines.append(f'  public static let {ident(name)} = Color("{name}", bundle: .module)')
lines += ["}", ""]
open(os.path.join(out, "Tokens.generated.swift"), "w").write("\n".join(lines))
print(f"Kolory: {len(light)} tokenów → {cat}")
PY
