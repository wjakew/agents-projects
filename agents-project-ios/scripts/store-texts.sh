#!/bin/sh
# Sprawdza limity znaków tekstów App Store w docs/app-store/metadata/<język>/ (domyślnie pl).
# Liczy znaki Unicode (tak jak App Store Connect) bez końcowego znaku nowej linii; słowa kluczowe
# także w bajtach UTF-8, bo starsze opisy limitu mówią o 100 bajtach. Kod wyjścia 1 przy przekroczeniu.
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
DIR="$ROOT/docs/app-store/metadata/${1:-pl}"
export LC_ALL=en_US.UTF-8
status=0

count() { # $1: plik → liczba znaków bez końcowej nowej linii
  n=$(wc -m < "$1" | tr -d ' ')
  [ "$(tail -c 1 "$1" | od -An -c | tr -d ' ')" = '\n' ] && n=$((n - 1))
  echo "$n"
}

check() { # $1: plik, $2: limit, $3: opis
  f="$DIR/$1"
  [ -f "$f" ] || { echo "brak    $1"; status=1; return; }
  n=$(count "$f")
  mark="OK"
  [ "$n" -le "$2" ] || { mark="ZA DŁUGI"; status=1; }
  printf '%-9s %-22s %5s / %-5s %s\n' "$mark" "$1" "$n" "$2" "$3"
}

check name.txt 30 "Nazwa"
check subtitle.txt 30 "Podtytuł"
check promotional_text.txt 170 "Tekst promocyjny"
check description.txt 4000 "Opis"
check keywords.txt 100 "Słowa kluczowe (znaki)"
check release_notes.txt 4000 "Co nowego"

kw="$DIR/keywords.txt"
bytes=$(tr -d '\n' < "$kw" | wc -c | tr -d ' ')
mark="OK"; [ "$bytes" -le 100 ] || { mark="ZA DŁUGI"; status=1; }
printf '%-9s %-22s %5s / %-5s %s\n' "$mark" "keywords.txt" "$bytes" 100 "Słowa kluczowe (bajty UTF-8)"
if grep -q ', \| ,' "$kw"; then echo "UWAGA     słowa kluczowe: spacje przy przecinkach marnują limit"; status=1; fi
exit $status
