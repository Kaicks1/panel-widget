// FLAMESTRIKE S.L. · web informativa (https://flamestrike.app/)
// Fichero fuente: el build (build.py) incrusta las imágenes y fuentes y genera ../worker.js.
// No edites ../worker.js a mano: cambia este fichero y vuelve a ejecutar el build.

// ── Datos de la empresa (lo único que hay que tocar) ──────────────────────────
const EMPRESA = {
  nombre: 'FLAMESTRIKE S.L.',
  cif: 'B71569966',
  calle: 'Av. Carlos III el Noble, 9',
  cp: '31002',
  ciudad: 'Pamplona/Iruña',
  provincia: 'Navarra',
  email: 'contacto@flamestrike.app',
  // Datos registrales para el aviso legal (p. ej. "Registro Mercantil de Navarra, Tomo X, Folio Y, Hoja NA-Z").
  // Si se deja vacío, la línea no aparece.
  registro: '',
  dominio: 'flamestrike.app',
};
const ACTUALIZADO = 'diciembre de 2026';
// ──────────────────────────────────────────────────────────────────────────────

const ASSETS = __ASSETS__;

const LOGO = (id) => `<svg class="mark" viewBox="0 0 64 64" aria-hidden="true">
  <defs><linearGradient id="${id}" x1="0" y1="1" x2="1" y2="0">
    <stop offset="0" stop-color="#22d3ee"/><stop offset=".55" stop-color="#8b5cf6"/><stop offset="1" stop-color="#e879f9"/>
  </linearGradient></defs>
  <path fill="url(#${id})" d="M34 2c2 9-2 15-7 20-6 6-12 12-12 22 0 11 8 18 17 18-4-3-6-7-6-12 0-6 4-10 8-14-1 4 0 8 3 10l-6 14 16-20h-9l6-12c4 5 6 10 6 15 0 9-6 16-15 19 12-1 21-10 21-22 0-17-12-26-22-38z"/>
</svg>`;

const CSS = `
@font-face{font-family:'Unbounded';font-style:normal;font-weight:400 800;font-display:swap;src:url(/f/unbounded.woff2) format('woff2')}
@font-face{font-family:'Space Grotesk';font-style:normal;font-weight:400 600;font-display:swap;src:url(/f/grotesk.woff2) format('woff2')}
:root{--bg:#04040c;--ink:#eef0ff;--mute:#9aa0c3;--cy:#22d3ee;--vi:#8b5cf6;--ma:#e879f9;--line:rgba(160,170,255,.14);
--grad:linear-gradient(100deg,var(--cy),var(--vi) 50%,var(--ma));--disp:'Unbounded',system-ui,sans-serif;--body:'Space Grotesk',system-ui,sans-serif}
*{box-sizing:border-box;margin:0;padding:0}
html{overflow-x:clip;scroll-behavior:smooth;-webkit-text-size-adjust:100%}
body{background:var(--bg);color:var(--ink);font-family:var(--body);font-size:17px;line-height:1.6;overflow-x:clip;-webkit-font-smoothing:antialiased}
a{color:inherit}
img{display:block;max-width:100%}
::selection{background:var(--vi);color:#fff}
.wrap{width:min(1180px,100% - 40px);margin-inline:auto}

/* fondo vivo */
.bgfx{position:fixed;inset:0;z-index:-1;pointer-events:none;overflow:hidden}
.bgfx i{position:absolute;width:60vmax;height:60vmax;border-radius:50%;filter:blur(90px);opacity:.28;animation:drift 22s ease-in-out infinite alternate}
.bgfx i:nth-child(1){background:var(--vi);top:-20vmax;left:-15vmax}
.bgfx i:nth-child(2){background:var(--cy);bottom:-25vmax;right:-20vmax;animation-delay:-8s;opacity:.18}
.bgfx i:nth-child(3){background:var(--ma);top:40%;left:45%;width:35vmax;height:35vmax;animation-delay:-14s;opacity:.12}
.bgfx:after{content:"";position:absolute;inset:0;background-image:linear-gradient(var(--line) 1px,transparent 1px),linear-gradient(90deg,var(--line) 1px,transparent 1px);background-size:64px 64px;mask-image:radial-gradient(ellipse at 50% 0%,#000 10%,transparent 70%);opacity:.5}
@keyframes drift{to{transform:translate(12vmax,8vmax) scale(1.15)}}
.spot{position:fixed;inset:0;z-index:-1;pointer-events:none;background:radial-gradient(600px circle at var(--mx,50%) var(--my,30%),rgba(139,92,246,.13),transparent 60%)}

/* nav */
header.nav{position:fixed;top:0;left:0;right:0;z-index:50;transition:background .3s,border-color .3s;border-bottom:1px solid transparent}
header.nav.solid{background:rgba(4,4,12,.72);backdrop-filter:blur(14px) saturate(1.4);-webkit-backdrop-filter:blur(14px) saturate(1.4);border-color:var(--line)}
.nav .wrap{display:flex;align-items:center;justify-content:space-between;height:72px}
.brand{display:flex;align-items:center;gap:10px;text-decoration:none;font-family:var(--disp);font-weight:700;letter-spacing:.06em;font-size:15px}
.mark{width:30px;height:30px;filter:drop-shadow(0 0 10px rgba(139,92,246,.7))}
.nav ul{display:flex;gap:30px;list-style:none}
.nav ul a{text-decoration:none;font-size:14px;letter-spacing:.08em;text-transform:uppercase;color:var(--mute);transition:color .2s;position:relative}
.nav ul a:hover{color:var(--ink)}
.nav ul a:after{content:"";position:absolute;left:0;right:0;bottom:-6px;height:2px;background:var(--grad);transform:scaleX(0);transition:transform .3s;transform-origin:left}
.nav ul a:hover:after{transform:scaleX(1)}
.burger{display:none;background:none;border:0;width:40px;height:40px;cursor:pointer;position:relative}
.burger span,.burger span:before,.burger span:after{position:absolute;left:9px;width:22px;height:2px;background:var(--ink);transition:.3s;content:""}
.burger span{top:19px}.burger span:before{top:-7px;left:0}.burger span:after{top:7px;left:0}
.open .burger span{background:transparent}.open .burger span:before{top:0;transform:rotate(45deg)}.open .burger span:after{top:0;transform:rotate(-45deg)}

/* hero */
.hero{position:relative;min-height:100svh;display:grid;place-items:center;text-align:center;overflow:hidden;isolation:isolate}
.hero .bg{position:absolute;inset:-4%;z-index:-2;background:url(/img/hero.webp) center/cover;transform:scale(1.08);animation:zoom 30s ease-in-out infinite alternate;will-change:transform}
@keyframes zoom{to{transform:scale(1.18) translateY(-2%)}}
.hero:before{content:"";position:absolute;inset:0;z-index:-1;background:radial-gradient(ellipse at center,rgba(4,4,12,.25),rgba(4,4,12,.85) 75%),linear-gradient(180deg,rgba(4,4,12,.5),transparent 30%,transparent 60%,var(--bg))}
.kicker{display:inline-flex;align-items:center;gap:10px;padding:8px 18px;border:1px solid var(--line);border-radius:99px;background:rgba(10,10,30,.5);backdrop-filter:blur(8px);font-size:13px;letter-spacing:.2em;text-transform:uppercase;color:#cfd3ff}
.kicker b{width:8px;height:8px;border-radius:50%;background:var(--cy);box-shadow:0 0 12px var(--cy);animation:pulse 2s infinite}
@keyframes pulse{50%{opacity:.3}}
h1.title{font-family:var(--disp);font-weight:800;font-size:clamp(46px,14.5vw,168px);line-height:.92;letter-spacing:-.02em;margin:28px 0 22px;
background:linear-gradient(100deg,#fff 0%,#c7f9ff 20%,var(--cy) 35%,var(--vi) 55%,var(--ma) 70%,#fff 85%);background-size:250% 100%;-webkit-background-clip:text;background-clip:text;color:transparent;animation:shine 9s linear infinite;filter:drop-shadow(0 0 40px rgba(139,92,246,.45))}
@keyframes shine{to{background-position:-250% 0}}
.sub{font-size:clamp(17px,2.2vw,22px);color:#d7dafb;max-width:640px;margin-inline:auto}
.cta{display:flex;gap:14px;justify-content:center;flex-wrap:wrap;margin-top:40px}
.btn{position:relative;display:inline-flex;align-items:center;gap:10px;padding:15px 30px;border-radius:99px;text-decoration:none;font-weight:600;letter-spacing:.04em;transition:transform .25s,box-shadow .25s}
.btn.pri{background:var(--grad);color:#05051a;box-shadow:0 0 0 0 rgba(139,92,246,.6),0 10px 40px -10px rgba(139,92,246,.9)}
.btn.pri:hover{transform:translateY(-2px);box-shadow:0 0 0 6px rgba(139,92,246,.18),0 14px 50px -8px rgba(34,211,238,.8)}
.btn.sec{border:1px solid var(--line);background:rgba(10,10,30,.5);backdrop-filter:blur(8px)}
.btn.sec:hover{border-color:rgba(160,170,255,.45);transform:translateY(-2px)}
.scroll{position:absolute;bottom:28px;left:50%;translate:-50% 0;width:26px;height:42px;border:2px solid rgba(255,255,255,.35);border-radius:14px}
.scroll:after{content:"";position:absolute;left:50%;top:8px;width:4px;height:8px;margin-left:-2px;border-radius:2px;background:var(--cy);animation:sc 1.8s infinite}
@keyframes sc{to{transform:translateY(14px);opacity:0}}

/* cinta */
.band{border-block:1px solid var(--line);background:rgba(10,10,30,.55);overflow:hidden;padding:20px 0;transform:rotate(-1.5deg) scale(1.03);margin:-10px 0 40px}
.band div{display:flex;gap:48px;width:max-content;animation:mq 32s linear infinite;font-family:var(--disp);font-weight:700;font-size:clamp(18px,2.6vw,30px);text-transform:uppercase;white-space:nowrap}
.band span{background:var(--grad);-webkit-background-clip:text;background-clip:text;color:transparent}
.band em{font-style:normal;color:transparent;-webkit-text-stroke:1px rgba(200,205,255,.5)}
@keyframes mq{to{transform:translateX(-50%)}}

/* secciones */
section{padding:110px 0}
.eyebrow{font-size:13px;letter-spacing:.28em;text-transform:uppercase;color:var(--cy);display:flex;align-items:center;gap:12px}
.eyebrow:before{content:"";width:34px;height:1px;background:var(--grad)}
h2{font-family:var(--disp);font-weight:700;font-size:clamp(30px,5vw,58px);line-height:1.05;letter-spacing:-.01em;margin:18px 0 48px}
h2 .g{background:var(--grad);-webkit-background-clip:text;background-clip:text;color:transparent}

.cards{display:grid;grid-template-columns:repeat(2,1fr);gap:26px}
.card{position:relative;border-radius:26px;overflow:hidden;border:1px solid var(--line);background:#0a0a1c;min-height:460px;display:flex;align-items:flex-end;isolation:isolate;transform-style:preserve-3d;transition:transform .2s ease-out,border-color .3s}
.card img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;z-index:-2;transition:transform 1.2s cubic-bezier(.2,.7,.2,1),filter .6s;filter:saturate(1.1)}
.card:after{content:"";position:absolute;inset:0;z-index:-1;background:linear-gradient(180deg,transparent 30%,rgba(4,4,12,.92))}
.card:before{content:"";position:absolute;inset:0;border-radius:inherit;padding:1px;background:conic-gradient(from var(--a,0deg),transparent 0 70%,var(--cy),var(--vi),var(--ma),transparent);-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask-composite:exclude;opacity:0;transition:opacity .4s;animation:spin 4s linear infinite;z-index:2;pointer-events:none}
@property --a{syntax:'<angle>';initial-value:0deg;inherits:false}
@keyframes spin{to{--a:360deg}}
.card:hover:before{opacity:1}
.card:hover img{transform:scale(1.07)}
.card .in{padding:34px}
.num{font-family:var(--disp);font-size:13px;color:var(--cy);letter-spacing:.2em}
.card h3{font-family:var(--disp);font-size:clamp(22px,2.6vw,32px);font-weight:700;margin:10px 0 8px;line-height:1.1}
.card p{color:#c4c8ea}

.banner{position:relative;border-radius:30px;overflow:hidden;border:1px solid var(--line);isolation:isolate;padding:clamp(34px,6vw,72px)}
.banner>img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:right center;z-index:-2}
.banner:before{content:"";position:absolute;inset:0;z-index:-1;background:linear-gradient(90deg,rgba(4,4,12,.96) 0%,rgba(4,4,12,.85) 45%,rgba(4,4,12,.15) 100%)}
.data{display:grid;gap:4px;max-width:560px}
.row{display:grid;grid-template-columns:150px 1fr;gap:20px;padding:18px 0;border-bottom:1px solid var(--line)}
.row:last-child{border:0}
.row dt{font-size:12px;letter-spacing:.2em;text-transform:uppercase;color:var(--mute);padding-top:4px}
.row dd{font-size:18px;font-weight:500}

.contact{display:grid;grid-template-columns:1.2fr 1fr;gap:26px}
.box{border:1px solid var(--line);border-radius:26px;padding:40px;background:linear-gradient(160deg,rgba(139,92,246,.12),rgba(34,211,238,.05) 60%,transparent);backdrop-filter:blur(6px)}
.box .lbl{font-size:12px;letter-spacing:.2em;text-transform:uppercase;color:var(--mute);margin-bottom:12px}
.mail{font-family:var(--disp);font-weight:600;font-size:clamp(15px,2.3vw,28px);text-decoration:none;overflow-wrap:anywhere;background:var(--grad);-webkit-background-clip:text;background-clip:text;color:transparent;background-size:200% 100%;transition:background-position .5s}
.mail:hover{background-position:100% 0}
.box address{font-style:normal;font-size:18px;line-height:1.7}

footer{border-top:1px solid var(--line);padding:44px 0 50px;margin-top:40px;color:var(--mute);font-size:14px}
footer .wrap{display:flex;justify-content:space-between;align-items:center;gap:20px;flex-wrap:wrap}
footer nav{display:flex;gap:24px;flex-wrap:wrap}
footer a{text-decoration:none;transition:color .2s}
footer a:hover{color:var(--ink)}

/* legal */
.legal{padding:150px 0 60px}
.legal .wrap{max-width:820px}
.legal h1{font-family:var(--disp);font-size:clamp(30px,5vw,52px);font-weight:700;line-height:1.1;margin:16px 0 10px}
.legal .upd{color:var(--mute);font-size:14px;margin-bottom:40px}
.legal h2{font-size:clamp(18px,2.2vw,22px);margin:40px 0 12px}
.legal p,.legal li{color:#cdd0ee;margin-bottom:12px}
.legal ul{padding-left:22px}
.legal a{color:var(--cy)}
.legal dl{border:1px solid var(--line);border-radius:20px;padding:10px 28px;background:rgba(10,10,30,.5)}
.back{display:inline-flex;gap:8px;color:var(--mute);text-decoration:none;font-size:14px}
.back:hover{color:var(--ink)}

/* reveal */
.rv{opacity:0;transform:translateY(40px);transition:opacity 1s cubic-bezier(.2,.7,.2,1),transform 1s cubic-bezier(.2,.7,.2,1)}
.rv.on{opacity:1;transform:none}
.rv.d1{transition-delay:.12s}.rv.d2{transition-delay:.24s}

@media (max-width:860px){
  .nav ul{position:fixed;inset:72px 0 auto;flex-direction:column;gap:0;background:rgba(4,4,12,.97);border-bottom:1px solid var(--line);padding:10px 20px 20px;transform:translateY(-130%);transition:transform .4s;z-index:-1}
  .nav ul a{display:block;padding:16px 0;font-size:16px;border-bottom:1px solid var(--line)}
  .open ul{transform:none}
  .burger{display:block}
  .cards,.contact{grid-template-columns:1fr}
  .card{min-height:380px}
  section{padding:80px 0}
  .row{grid-template-columns:1fr;gap:4px}
  .banner:before{background:linear-gradient(180deg,rgba(4,4,12,.85),rgba(4,4,12,.95))}
  .box{padding:30px}
}
@media (prefers-reduced-motion:reduce){*,*:before,*:after{animation:none!important;transition:none!important}.rv{opacity:1;transform:none}}
`;

const JS = `
const h=document.querySelector('header.nav'),b=document.querySelector('.burger');
const onS=()=>h.classList.toggle('solid',scrollY>30||!document.querySelector('.hero'));onS();addEventListener('scroll',onS,{passive:true});
b&&b.addEventListener('click',()=>{const o=h.classList.toggle('open');b.setAttribute('aria-expanded',o)});
document.querySelectorAll('.nav ul a').forEach(a=>a.addEventListener('click',()=>h.classList.remove('open')));
const io=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){e.target.classList.add('on');io.unobserve(e.target)}}),{threshold:.12});
document.querySelectorAll('.rv').forEach(el=>io.observe(el));
if(matchMedia('(hover:hover) and (prefers-reduced-motion:no-preference)').matches){
  addEventListener('pointermove',e=>{document.body.style.setProperty('--mx',e.clientX+'px');document.body.style.setProperty('--my',e.clientY+'px')},{passive:true});
  document.querySelectorAll('.card').forEach(c=>{
    c.addEventListener('pointermove',e=>{const r=c.getBoundingClientRect(),x=(e.clientX-r.left)/r.width-.5,y=(e.clientY-r.top)/r.height-.5;c.style.transform='perspective(900px) rotateY('+x*7+'deg) rotateX('+(-y*7)+'deg)'});
    c.addEventListener('pointerleave',()=>c.style.transform='')});
  const bg=document.querySelector('.hero .bg');
  bg&&addEventListener('scroll',()=>{if(scrollY<innerHeight)bg.style.translate='0 '+scrollY*.3+'px'},{passive:true});
}
`;

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const E = Object.fromEntries(Object.entries(EMPRESA).map(([k, v]) => [k, esc(v)]));
const DIRECCION = `${E.calle}, ${E.cp} ${E.ciudad} (${E.provincia})`;

function page({ title, desc, path, body, home = false }) {
  const url = `https://${E.dominio}${path}`;
  const link = (hash, txt) => `<li><a href="${home ? '' : '/'}${hash}">${txt}</a></li>`;
  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${title}</title>
<meta name="description" content="${desc}">
<link rel="canonical" href="${url}">
<meta name="theme-color" content="#04040c">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${E.nombre}">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${desc}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="https://${E.dominio}/img/og.jpg">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preload" href="/f/unbounded.woff2" as="font" type="font/woff2" crossorigin>
${home ? '<link rel="preload" href="/img/hero.webp" as="image">' : ''}
<script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org', '@type': 'Organization', name: EMPRESA.nombre, legalName: EMPRESA.nombre,
    taxID: EMPRESA.cif, url: `https://${EMPRESA.dominio}/`, email: EMPRESA.email, logo: `https://${EMPRESA.dominio}/favicon.svg`,
    address: { '@type': 'PostalAddress', streetAddress: EMPRESA.calle, postalCode: EMPRESA.cp, addressLocality: EMPRESA.ciudad, addressRegion: EMPRESA.provincia, addressCountry: 'ES' },
  })}</script>
<style>${CSS}</style>
</head>
<body>
<div class="bgfx" aria-hidden="true"><i></i><i></i><i></i></div><div class="spot" aria-hidden="true"></div>
<header class="nav"><div class="wrap">
  <a class="brand" href="/" aria-label="${E.nombre}, inicio">${LOGO('lg1')}FLAMESTRIKE</a>
  <button class="burger" aria-label="Menú" aria-expanded="false"><span></span></button>
  <ul>${link('#actividad', 'Actividad')}${link('#empresa', 'Empresa')}${link('#contacto', 'Contacto')}</ul>
</div></header>
<main>${body}</main>
<footer><div class="wrap">
  <div>© ${new Date().getFullYear()} ${E.nombre} · CIF ${E.cif}</div>
  <nav aria-label="Legal"><a href="/aviso-legal">Aviso legal</a><a href="/privacidad">Privacidad</a><a href="/cookies">Cookies</a></nav>
</div></footer>
<script>${JS}</script>
</body>
</html>`;
}

const HOME = page({
  home: true,
  path: '/',
  title: `${E.nombre} · Inteligencia artificial y desarrollos con IA`,
  desc: `${E.nombre}: empresa dedicada a la inteligencia artificial y a los desarrollos con IA. ${E.ciudad}, ${E.provincia}.`,
  body: `
<section class="hero" id="inicio">
  <div class="bg" aria-hidden="true"></div>
  <div class="wrap">
    <div class="kicker rv"><b></b>Inteligencia artificial</div>
    <h1 class="title rv d1">FLAME<br>STRIKE</h1>
    <p class="sub rv d2">Inteligencia artificial y desarrollos con IA.</p>
    <div class="cta rv d2">
      <a class="btn pri" href="#contacto">Contactar →</a>
      <a class="btn sec" href="#empresa">La empresa</a>
    </div>
  </div>
  <a class="scroll" href="#actividad" aria-label="Bajar"></a>
</section>

<div class="band" aria-hidden="true"><div>${'<span>Inteligencia artificial</span><em>✦</em><span>Desarrollos con IA</span><em>✦</em><span>Flamestrike</span><em>✦</em>'.repeat(4)}</div></div>

<section id="actividad"><div class="wrap">
  <div class="eyebrow rv">Actividad</div>
  <h2 class="rv d1">Lo que <span class="g">hacemos</span></h2>
  <div class="cards">
    <article class="card rv"><img src="/img/ia.webp" alt="" loading="lazy" width="1100" height="619">
      <div class="in"><div class="num">01</div><h3>Inteligencia artificial</h3><p>Soluciones basadas en inteligencia artificial.</p></div></article>
    <article class="card rv d1"><img src="/img/dev.webp" alt="" loading="lazy" width="1100" height="619">
      <div class="in"><div class="num">02</div><h3>Desarrollos con IA</h3><p>Desarrollo de software y aplicaciones con IA.</p></div></article>
  </div>
</div></section>

<section id="empresa"><div class="wrap">
  <div class="banner rv"><img src="/img/banner.webp" alt="" loading="lazy" width="1600" height="800">
    <div class="eyebrow">Empresa</div>
    <h2>Datos de la <span class="g">sociedad</span></h2>
    <dl class="data">
      <div class="row"><dt>Razón social</dt><dd>${E.nombre}</dd></div>
      <div class="row"><dt>CIF</dt><dd>${E.cif}</dd></div>
      <div class="row"><dt>Domicilio</dt><dd>${DIRECCION}</dd></div>
      <div class="row"><dt>Actividad</dt><dd>Inteligencia artificial y desarrollos con IA</dd></div>
    </dl>
  </div>
</div></section>

<section id="contacto"><div class="wrap">
  <div class="eyebrow rv">Contacto</div>
  <h2 class="rv d1">Hablemos</h2>
  <div class="contact">
    <div class="box rv"><div class="lbl">Correo electrónico</div><a class="mail" href="mailto:${E.email}">${E.email}</a></div>
    <div class="box rv d1"><div class="lbl">Domicilio social</div><address>${E.nombre}<br>${E.calle}<br>${E.cp} ${E.ciudad}<br>${E.provincia}, España</address></div>
  </div>
</div></section>`,
});

const legal = (path, title, inner) => page({
  path,
  title: `${title} · ${E.nombre}`,
  desc: `${title} de ${E.nombre}.`,
  body: `<section class="legal"><div class="wrap">
  <a class="back" href="/">← Volver al inicio</a>
  <h1>${title}</h1><p class="upd">Última actualización: ${ACTUALIZADO}</p>
  ${inner}
</div></section>`,
});

const TITULAR = `<dl>
  <div class="row"><dt>Titular</dt><dd>${E.nombre}</dd></div>
  <div class="row"><dt>CIF</dt><dd>${E.cif}</dd></div>
  <div class="row"><dt>Domicilio</dt><dd>${DIRECCION}</dd></div>
  <div class="row"><dt>Correo</dt><dd><a href="mailto:${E.email}">${E.email}</a></dd></div>
  ${E.registro ? `<div class="row"><dt>Registro</dt><dd>${E.registro}</dd></div>` : ''}
</dl>`;

const AVISO = legal('/aviso-legal', 'Aviso legal', `
<h2>1. Datos identificativos</h2>
<p>En cumplimiento del artículo 10 de la Ley 34/2002, de Servicios de la Sociedad de la Información y de Comercio Electrónico (LSSI-CE), se informa de los datos del titular del sitio web <strong>${E.dominio}</strong>:</p>
${TITULAR}
<h2>2. Objeto</h2>
<p>Este sitio web tiene carácter exclusivamente informativo sobre la empresa y su actividad. El acceso y uso del sitio atribuye la condición de usuario e implica la aceptación de este aviso legal.</p>
<h2>3. Propiedad intelectual e industrial</h2>
<p>Los contenidos del sitio (textos, imágenes, diseño, logotipos y código) son titularidad de ${E.nombre} o se utilizan con autorización. Queda prohibida su reproducción, distribución o transformación sin autorización expresa.</p>
<h2>4. Responsabilidad</h2>
<p>${E.nombre} no se hace responsable de los daños derivados de un uso indebido del sitio ni de interrupciones del servicio o errores técnicos ajenos a su control.</p>
<h2>5. Legislación aplicable</h2>
<p>Este aviso legal se rige por la legislación española. Para cualquier controversia, las partes se someten a los juzgados y tribunales que correspondan conforme a la normativa vigente.</p>`);

const PRIVACIDAD = legal('/privacidad', 'Política de privacidad', `
<h2>1. Responsable del tratamiento</h2>
${TITULAR}
<h2>2. Datos que tratamos</h2>
<p>Este sitio web no dispone de formularios ni de registro de usuarios. Solo tratamos los datos que nos facilites voluntariamente al escribirnos por correo electrónico (nombre, dirección de correo y el contenido del mensaje).</p>
<h2>3. Finalidad y base jurídica</h2>
<p>Atender y responder a tu consulta. La base jurídica es tu consentimiento al contactar con nosotros (art. 6.1.a RGPD) y, en su caso, la aplicación de medidas precontractuales (art. 6.1.b RGPD).</p>
<h2>4. Conservación</h2>
<p>Los datos se conservarán el tiempo necesario para atender la consulta y, después, durante los plazos legalmente exigibles.</p>
<h2>5. Destinatarios</h2>
<p>No se cederán datos a terceros salvo obligación legal. El sitio se aloja en la infraestructura de Cloudflare, que puede tratar datos técnicos de conexión (como la dirección IP) con fines de seguridad y entrega del servicio.</p>
<h2>6. Tus derechos</h2>
<p>Puedes ejercer los derechos de acceso, rectificación, supresión, oposición, limitación del tratamiento y portabilidad escribiendo a <a href="mailto:${E.email}">${E.email}</a>. Si consideras que el tratamiento no es adecuado, puedes presentar una reclamación ante la Agencia Española de Protección de Datos (<a href="https://www.aepd.es" rel="noopener">www.aepd.es</a>).</p>`);

const COOKIES = legal('/cookies', 'Política de cookies', `
<h2>¿Usa cookies este sitio?</h2>
<p>No. ${E.dominio} no instala cookies propias ni de terceros, ni utiliza herramientas de analítica, publicidad o seguimiento. Las fuentes tipográficas y las imágenes se sirven desde el propio dominio.</p>
<p>Por este motivo no se muestra ningún aviso de consentimiento de cookies.</p>
<h2>Cambios</h2>
<p>Si en el futuro se incorporasen cookies, esta política se actualizará y se solicitará el consentimiento cuando sea necesario.</p>
<h2>Contacto</h2>
<p>Para cualquier duda puedes escribir a <a href="mailto:${E.email}">${E.email}</a>.</p>`);

const NOT_FOUND = legal('/404', 'Página no encontrada', `<p>La página que buscas no existe.</p><p><a href="/">Ir al inicio</a></p>`);

const FAVICON = LOGO('fv').replace('class="mark" ', 'xmlns="http://www.w3.org/2000/svg" ').replace(' aria-hidden="true"', '');

const PAGES = { '/': HOME, '/aviso-legal': AVISO, '/privacidad': PRIVACIDAD, '/cookies': COOKIES };

const SEC = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), interest-cohort=()',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; font-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
};

const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const BIN = {};

export default {
  async fetch(req) {
    const url = new URL(req.url);
    if (url.hostname === `www.${EMPRESA.dominio}`) return Response.redirect(`https://${EMPRESA.dominio}${url.pathname}${url.search}`, 301);
    if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });

    let path = url.pathname;
    if (path.length > 1 && path.endsWith('/')) return Response.redirect(url.origin + path.slice(0, -1), 301);

    const a = ASSETS[path];
    if (a) {
      BIN[path] ||= b64(a.data);
      return new Response(BIN[path], { headers: { ...SEC, 'Content-Type': a.type, 'Cache-Control': 'public, max-age=31536000, immutable' } });
    }
    if (path === '/favicon.svg' || path === '/favicon.ico') return new Response(FAVICON, { headers: { ...SEC, 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=86400' } });
    if (path === '/robots.txt') return new Response(`User-agent: *\nAllow: /\nSitemap: https://${EMPRESA.dominio}/sitemap.xml\n`, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    if (path === '/sitemap.xml') {
      const locs = Object.keys(PAGES).map((p) => `<url><loc>https://${EMPRESA.dominio}${p}</loc></url>`).join('');
      return new Response(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${locs}</urlset>`, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
    }

    const html = PAGES[path];
    return new Response(html || NOT_FOUND, {
      status: html ? 200 : 404,
      headers: { ...SEC, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=300' },
    });
  },
};
