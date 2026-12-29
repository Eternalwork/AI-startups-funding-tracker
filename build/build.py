"""Build the standalone website: one index.html with the page, its styles, fonts, d3 and all data inside.
Usage: python3 build.py <out_dir>   (reads the files next to this script)"""
import base64, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
P = lambda n: os.path.join(HERE, n)
out_dir = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, '..')
os.makedirs(out_dir, exist_ok=True)

def store(name):
    rows = []
    for line in open(P(name), encoding='utf-8'):
        line = line.strip()
        if not line.startswith('{'): continue
        d = json.loads(line)
        if 'data' not in d or not isinstance(d['data'], dict): continue
        r = dict(d['data']); r['id'] = d['id']; rows.append(r)
    return rows

base = json.load(open(P('rounds_base_20261228.json'), encoding='utf-8'))
base_rows = base['rows'] if isinstance(base, dict) else base
for r in base_rows: r.pop('check_note', None)  # research notes the page never shows
data = {'rounds_base': base_rows, 'rounds_new': store('store_rounds.jsonl'),
        'runlog': store('store_log.jsonl'), 'verify': store('store_verify.jsonl')}

css = open(P('style.css'), encoding='utf-8').read()
for blob, f in [('c38f46fcb63f8f502444a93684acf7ff', 'display'), ('2b3d1740795e2771c5636c6372e1e202', 'text'), ('319df0c504f1e893cc0e2b6c61c60bed', 'mono')]:
    b64 = base64.b64encode(open(P('fonts/%s.woff2' % f), 'rb').read()).decode()
    css = css.replace('/_blob/' + blob, 'data:font/woff2;base64,' + b64)

body = open(P('index_v2.html'), encoding='utf-8').read()
body = '\n'.join(l for l in body.split('\n') if not l.startswith(('<meta name="dash', '<link rel="stylesheet"', '<script src="app.js"')))
safe = lambda s: s.replace('</script', '<\\/script').replace('</SCRIPT', '<\\/SCRIPT')
d3 = open(P('d3.min.js'), encoding='utf-8').read()
html = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AI startup funding tracker</title>
<style>html,body{{margin:0;padding:0}} [hidden]{{display:none !important}}
{css}</style>
</head>
<body>
<div id="dash-root">
{body}
</div>
<script type="application/json" id="tracker-data">{safe(json.dumps(data, ensure_ascii=False, separators=(',', ':')))}</script>
<script>{safe(d3)}</script>
<script>{safe(open(P('shim.js'), encoding='utf-8').read())}</script>
<script>{safe(open(P('app_v2.js'), encoding='utf-8').read())}</script>
</body>
</html>
"""
open(os.path.join(out_dir, 'index.html'), 'w', encoding='utf-8').write(html)
print('wrote', os.path.join(out_dir, 'index.html'), len(html) // 1024, 'KB;', {k: len(v) for k, v in data.items()})
