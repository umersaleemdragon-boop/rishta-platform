"""Build a small icon font with only the Ionicons glyphs the app uses.

The full Ionicons font is ~380 KB (200 KB compressed) for ~1,300 icons; we use a few dozen.
Run after adding a new icon:   python3 apps/app/scripts/make_icons.py   (needs: pip install fonttools)
It scans apps/app/src for every string literal that is an Ionicons name and writes
  apps/app/assets/fonts/zicons.ttf   and   apps/app/src/lib/icon-glyphs.json
TypeScript then rejects any icon name that is not in the subset (IconName = keyof glyphs).
"""
import json, os, re, subprocess, sys
APP = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ROOT = os.path.dirname(os.path.dirname(APP))
VI = os.path.join(ROOT, 'node_modules/@expo/vector-icons/build/vendor/react-native-vector-icons')
full = json.load(open(os.path.join(VI, 'glyphmaps/Ionicons.json')))
used = set()
for d, _, files in os.walk(os.path.join(APP, 'src')):
    for f in files:
        if f.endswith(('.ts', '.tsx')):
            used |= set(re.findall(r"""['"`]([a-z0-9]+(?:-[a-z0-9]+)*)['"`]""", open(os.path.join(d, f), encoding='utf8').read()))
names = sorted(n for n in used if n in full)
glyphs = {n: full[n] for n in names}
out_font = os.path.join(APP, 'assets/fonts/zicons.ttf')
subprocess.run([sys.executable, '-m', 'fontTools.subset', os.path.join(VI, 'Fonts/Ionicons.ttf'),
                '--unicodes=' + ','.join('U+%04X' % c for c in glyphs.values()),
                '--output-file=' + out_font, '--no-hinting', '--desubroutinize', '--layout-features='], check=True)
json.dump(glyphs, open(os.path.join(APP, 'src/lib/icon-glyphs.json'), 'w'), indent=0, sort_keys=True)
print(len(glyphs), 'icons,', os.path.getsize(out_font), 'bytes')
