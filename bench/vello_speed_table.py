"""Summarize `spike speed` JSON lines: per scene/size/renderer, both ABBA runs and their mean.

    python3 bench/vello_speed_table.py out/speed.jsonl
"""
import json, sys, collections
rows = [json.loads(l) for l in open(sys.argv[1]) if l.startswith('{')]
runs = collections.defaultdict(list)
order = []
for r in rows:
    key = (r['scene'], tuple(r['size']), r['renderer'])
    if key not in runs:
        order.append(key)
    runs[key].append(r)
base_name = 'tiny-skia cached'
print('| scene | size | renderer | mean ms (run A / run B) | p50 | p95 | speed-up vs tiny-skia cached (mean) |')
print('|---|---|---|---|---|---|---|')
for key in order:
    scene, size, renderer = key
    rs = runs[key]
    mean = sum(r['meanMs'] for r in rs) / len(rs)
    p50 = sum(r['p50Ms'] for r in rs) / len(rs)
    p95 = sum(r['p95Ms'] for r in rs) / len(rs)
    base = runs[(scene, size, base_name)]
    bmean = sum(r['meanMs'] for r in base) / len(base)
    ab = ' / '.join(f"{r['meanMs']:.2f}" for r in rs)
    print(f"| {scene} | {size[0]}x{size[1]} | {renderer} | {mean:.2f} ({ab}) | {p50:.2f} | {p95:.2f} | {bmean/mean:.2f}x |")
