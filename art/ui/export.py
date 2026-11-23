"""Exports the extracted UI modules (art/ui/modules/*.js) to assets/ui/ (1x PNGs + elements.json with 9-slice borders).

  python art/ui/export.py

Before exporting, texels in leftover magenta-spill colours from the ChatGPT grid (purple: red and blue far above green)
are repainted with the dark outline colour, except in frames that are purple on purpose (KEEP). Uses ui_export.py from
ClaudeVsDemonKing's backpack-ui (numpy, opencv).
"""
import json, os, re, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
EXPORT = r'C:\Users\Chris\RiderProjects\ClaudeVsDemonKing\share\backpack-ui\source\scripts\ui_export.py'
OUTLINE = '#1d1622'
KEEP = ('pip_reaction', 'icon_magic_missile', 'icon_sleep', 'icon_skill_arcana', 'icon_dmg_thunder', 'icon_dmg_psychic', 'icon_cond_baned', 'icon_cond_charmed', 'icon_cond_outlined', 'icon_dm_spawn', 'icon_dm_hidden', 'icon_dm_restore', 'icon_dm_long_rest', 'icon_eldritch_blast', 'icon_dice_secret')  # purple by design


def spill(hexc):
    r, g, b = (int(hexc[i:i + 2], 16) for i in (1, 3, 5))
    return r > 1.5 * g + 20 and b > 1.5 * g + 20


tmp = tempfile.mkdtemp()
mods = []
for f in sorted(os.listdir(os.path.join(HERE, 'modules'))):
    if not f.endswith('.js'):
        continue
    s = open(os.path.join(HERE, 'modules', f), encoding='utf8').read()
    m = re.search(r'colors: Object\.freeze\((\{.*?\})\)', s)
    cols = json.loads(m.group(1))
    bad = {k for k, v in cols.items() if spill(v)}
    out_key = '@'  # a palette key no module uses
    cols[out_key] = OUTLINE
    s = s.replace(m.group(1), json.dumps(cols))

    def fix(mm):
        name, rows = mm.group(1), json.loads(mm.group(2))
        if not name.startswith(KEEP):
            # spill sits on the outer edge (next to transparent); purple inside an object is real colour
            h, w = len(rows), len(rows[0])
            edge = lambda y, x: any(not (0 <= y + dy < h and 0 <= x + dx < w) or rows[y + dy][x + dx] == '.'
                                    for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)))
            # icons have their own outline, so their edge spill (incl. stray template box lines) just goes away
            to = '.' if name.startswith('icon_') else out_key
            rows = [''.join(to if ch in bad and edge(y, x) else ch for x, ch in enumerate(r)) for y, r in enumerate(rows)]
        return f'    {name}: {json.dumps(rows)},'
    s = re.sub(r'^\s{4}(\w+): (\[.*\])\s*,?$', fix, s, flags=re.M)
    p = os.path.join(tmp, f)
    open(p, 'w', encoding='utf8').write(s)
    mods.append(p)
    print(f, 'spill colours repainted:', sorted(bad))

out = os.path.join(ROOT, 'assets', 'ui')
subprocess.run([sys.executable, EXPORT, out, os.path.join(HERE, 'slices.json'), *mods], check=True)
