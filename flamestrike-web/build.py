#!/usr/bin/env python3
"""Genera worker.js (un solo fichero, listo para pegar o desplegar) incrustando assets/ en src/worker.src.js.

Cada recurso se publica con una huella de su contenido en el nombre (hero.webp -> hero.1a2b3c4d.webp),
así una versión nueva nunca choca con una imagen vieja guardada en la caché del navegador o de Cloudflare.
En el código fuente se escriben las rutas sin huella (/img/hero.webp) y el build las sustituye."""
import base64, hashlib, json, pathlib
here = pathlib.Path(__file__).parent
TYPES = {'.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png', '.woff2': 'font/woff2'}
src = (here / 'src' / 'worker.src.js').read_text()
assets = {}
for f in sorted((here / 'assets').iterdir()):
    data = f.read_bytes()
    prefix = '/f/' if f.suffix == '.woff2' else '/img/'
    plain = prefix + f.name
    hashed = f'{prefix}{f.stem}.{hashlib.sha256(data).hexdigest()[:8]}{f.suffix}'
    if plain not in src:
        print(f'aviso: {plain} no se usa en el código')
    src = src.replace(plain, hashed)
    assets[hashed] = {'type': TYPES[f.suffix], 'data': base64.b64encode(data).decode()}
out = src.replace('__ASSETS__', json.dumps(assets), 1)
(here / 'worker.js').write_text(out)
print(f'worker.js: {len(out)/1024:.0f} KB, {len(assets)} assets')
