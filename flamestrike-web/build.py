#!/usr/bin/env python3
"""Genera worker.js (un solo fichero, listo para pegar o desplegar) incrustando assets/ en src/worker.src.js."""
import base64, json, pathlib
here = pathlib.Path(__file__).parent
TYPES = {'.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png', '.woff2': 'font/woff2'}
assets = {}
for f in sorted((here / 'assets').iterdir()):
    prefix = '/f/' if f.suffix == '.woff2' else '/img/'
    assets[prefix + f.name] = {'type': TYPES[f.suffix], 'data': base64.b64encode(f.read_bytes()).decode()}
src = (here / 'src' / 'worker.src.js').read_text()
out = src.replace('__ASSETS__', json.dumps(assets), 1)
(here / 'worker.js').write_text(out)
print(f'worker.js: {len(out)/1024:.0f} KB, {len(assets)} assets')
