#!/bin/sh
# Generuje kolory APDesign z tokenów aplikacji webowej (apps/web/app/globals.css).
# Każdy token z :root (jasny) i :root[data-theme="dark"] (ciemny) staje się kolorem w katalogu zasobów
# oraz stałą w Tokens.generated.swift. Uruchom po zmianie palety w webie.
# Web nie ma motywu wysokiego kontrastu, więc warianty dla „Zwiększ kontrast” (iOS) są tu, w HIGH_CONTRAST:
# mocniejszy tekst pomocniczy, obramowania i tekst główny w ciemnym motywie.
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

# Token → (jasny, ciemny) przy włączonym „Zwiększ kontrast”.
HIGH_CONTRAST = {
    "sub": ("#3b4659", "#c3ccd6"),
    "line": ("#8590a2", "#6b7785"),
    "ink": ("#091e42", "#e2e8ee"),
}
unknown = sorted(set(HIGH_CONTRAST) - set(light))
if unknown:
    sys.exit(f"Wysoki kontrast dla nieznanych tokenów: {', '.join(unknown)}")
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
    colors = [
        {"idiom": "universal", "color": {"color-space": "srgb", "components": comps(light[name])}},
        {"idiom": "universal", "appearances": [{"appearance": "luminosity", "value": "dark"}],
         "color": {"color-space": "srgb", "components": comps(dark[name])}},
    ]
    if name in HIGH_CONTRAST:
        hc_light, hc_dark = HIGH_CONTRAST[name]
        high = {"appearance": "contrast", "value": "high"}
        colors += [
            {"idiom": "universal", "appearances": [high],
             "color": {"color-space": "srgb", "components": comps(hc_light)}},
            {"idiom": "universal", "appearances": [{"appearance": "luminosity", "value": "dark"}, high],
             "color": {"color-space": "srgb", "components": comps(hc_dark)}},
        ]
    json.dump({
        "colors": colors,
        **info,
    }, open(os.path.join(d, "Contents.json"), "w"), indent=2)

lines = [
    "// Wygenerowane przez scripts/tokens.sh z apps/web/app/globals.css. Nie edytuj ręcznie.",
    "import SwiftUI",
    "",
    "extension APColor {",
]
for name in sorted(light):
    hc = f" Wysoki kontrast: {HIGH_CONTRAST[name][0]}, {HIGH_CONTRAST[name][1]}." if name in HIGH_CONTRAST else ""
    lines.append(f"  /// `--{name}`: jasny {light[name]}, ciemny {dark[name]}.{hc}")
    lines.append(f'  public static let {ident(name)} = Color("{name}", bundle: .module)')
lines += ["}", ""]
open(os.path.join(out, "Tokens.generated.swift"), "w").write("\n".join(lines))
print(f"Kolory: {len(light)} tokenów → {cat}")
PY
