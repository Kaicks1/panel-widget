# flamestrike-web

Web informativa de FLAMESTRIKE S.L. en https://flamestrike.app/ (Cloudflare Worker `flamestrike-web`).

- `src/worker.src.js` — código y textos. Los datos de la empresa están en `EMPRESA`, al principio.
- `assets/` — imágenes (webp) y fuentes (Archivo Expanded para el nombre, igual que el logotipo; Montserrat para el resto), servidas desde el propio dominio.
- `build.py` — incrusta `assets/` en el código y genera `worker.js` (un solo fichero).
- `worker.js` — el fichero generado: es el que se despliega o se pega en el editor de Cloudflare.

Rutas: `/`, `/aviso-legal`, `/privacidad`, `/cookies`, `/robots.txt`, `/sitemap.xml`. `www.` redirige a la raíz.
Sin cookies, sin analítica y sin peticiones a terceros.

## Cambiar algo y desplegar

```bash
python3 build.py
npx wrangler deploy
```
