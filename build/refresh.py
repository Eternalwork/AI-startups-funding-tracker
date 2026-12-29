"""Copy the dashboard's latest code and data (saved by the claude-artifacts tools) into this folder.
Usage: python3 build/refresh.py --app F --index F --css F --base F --rounds F --log F --verify F
--app/--index/--css: files saved by db_get (as_file) of files/app.js, files/index.html, files/style.css
--base: the base JSON file saved by read_asset; --rounds/--log/--verify: files saved by db_list (as_file)"""
import argparse, json, os, shutil
HERE = os.path.dirname(os.path.abspath(__file__))
a = argparse.ArgumentParser()
for k in ('app', 'index', 'css', 'base', 'rounds', 'log', 'verify'): a.add_argument('--' + k, required=True)
o = a.parse_args()
def text_of(path):
    for l in open(path, encoding='utf-8'):
        l = l.strip()
        if l.startswith('{'):
            d = json.loads(l).get('data')
            if isinstance(d, dict) and isinstance(d.get('text'), str): return d['text']
    raise SystemExit('no text found in ' + path)
for src, name in ((o.app, 'app_v2.js'), (o.index, 'index_v2.html'), (o.css, 'style.css')):
    open(os.path.join(HERE, name), 'w', encoding='utf-8').write(text_of(src))
base = json.load(open(o.base, encoding='utf-8'))
rows = base['rows'] if isinstance(base, dict) else base
assert len(rows) > 500, 'base file looks wrong: %d rows' % len(rows)
json.dump(base, open(os.path.join(HERE, 'rounds_base.json'), 'w', encoding='utf-8'), ensure_ascii=False)
for src, name in ((o.rounds, 'store_rounds.jsonl'), (o.log, 'store_log.jsonl'), (o.verify, 'store_verify.jsonl')):
    shutil.copyfile(src, os.path.join(HERE, name))
print('refreshed: base rows', len(rows))
