// ===== Panel diario · Cloudflare Worker =====
// build: 2026-12-21 09:37 UTC
// Sirve la página y obtiene todos los datos desde el servidor (sin CORS, sin proxys de terceros),
// con caché en memoria para que la página llegue ya rellena.

const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";
const TTL = { pais:300, mundo:300, marca:300, navarra:300, plan:1800, tenis:300, tiempo:600, btc:60, indexa:1800, futbol:300, f1:3600, motogp:3600, oleaje:3600 }; // segundos
const MEM = new Map();
const DAY = 864e5;

function decodeBytes(buf, header){
  const bytes = new Uint8Array(buf);
  let cs = (header||"").match(/charset=["']?([\w-]+)/i);
  cs = cs ? cs[1].toLowerCase() : "";
  if(!cs){ // buscar <meta charset> o <?xml encoding> en los primeros 2 kB
    const head = new TextDecoder("utf-8",{fatal:false}).decode(bytes.slice(0,2048));
    const m = head.match(/charset=["']?([\w-]+)/i) || head.match(/encoding=["']([\w-]+)["']/i);
    cs = m ? m[1].toLowerCase() : "utf-8";
  }
  if(/^(iso-8859-1|latin1|windows-1252|iso8859-1)$/.test(cs)) cs = "windows-1252";
  try{ return new TextDecoder(cs, {fatal:false}).decode(bytes); }
  catch(e){ return new TextDecoder("utf-8",{fatal:false}).decode(bytes); }
}
const COOLDOWN = new Map();   // host -> timestamp hasta el que no se vuelve a pedir
function hostOf(u){ try{ return new URL(u).hostname; }catch(e){ return u; } }
async function get(url, type="json"){
  const host = hostOf(url);
  const until = COOLDOWN.get(host) || 0;
  if(Date.now() < until) throw new Error(host + " en pausa tras un 429");
  const r = await fetch(url, { headers: { "User-Agent": UA, "Accept": type==="json" ? "application/json,*/*" : "text/html,application/rss+xml,application/xml,*/*;q=0.8", "Accept-Language": "es-ES,es;q=0.9" }, cf: { cacheTtl: 60 } });
  if(!r.ok){
    if(r.status===429 || r.status===503) COOLDOWN.set(host, Date.now() + 20*60000);
    throw new Error(host + " respondió " + r.status);
  }
  COOLDOWN.delete(host);
  if(type==="json") return r.json();
  return decodeBytes(await r.arrayBuffer(), r.headers.get("content-type"));
}
const timeout = (p, ms) => Promise.race([p, new Promise((_,rej)=>setTimeout(()=>rej(new Error("timeout")), ms))]);

/* ---------- RSS ---------- */
const decode = s => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,"$1")
  .replace(/&#(\d+);/g,(_,n)=>String.fromCharCode(+n)).replace(/&#x([0-9a-f]+);/gi,(_,n)=>String.fromCharCode(parseInt(n,16)))
  .replace(/&quot;/g,'"').replace(/&apos;|&#39;/g,"'").replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&amp;/g,"&").trim();
function tag(block, name){
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`));
  return m ? decode(m[1]) : "";
}
const MALAS_IMG = /(logo|icono|icon|sprite|avatar|blank|placeholder|pixel|1x1|spacer|default|patrocin|publi)/i;
// Devuelve la mejor imagen de un bloque HTML: mira srcset (y <source>), los
// atributos de carga diferida y, por último, src. Se queda con la candidata
// de mayor ancho y descarta logos, iconos y pixeles de relleno.
function mejorImagen(bloque){
  const cands = [];
  const add = (u, w) => {
    if(!u) return;
    u = decode(u.trim());
    if(!/^https?:|^\/\//.test(u) && !u.startsWith("/")) return;
    if(/^data:/i.test(u) || /\.svg(\?|$)/i.test(u) || MALAS_IMG.test(u)) return;
    cands.push({u, w: w || 0});
  };
  for(const m of bloque.matchAll(/srcset="([^"]+)"/gi)){
    for(const parte of m[1].split(",")){
      const t = parte.trim().split(/\s+/);
      add(t[0], t[1] ? parseInt(t[1]) || 0 : 0);
    }
  }
  for(const m of bloque.matchAll(/<img[^>]+(?:data-src|data-lazy-src|data-original|data-srcset)="([^" ]+)"/gi)) add(m[1], 800);
  for(const m of bloque.matchAll(/<img[^>]+src="([^" ]+)"/gi)){
    const anchoAttr = /width="(\d{2,4})"/i.exec(m[0]);
    add(m[1], anchoAttr ? +anchoAttr[1] : 1);
  }
  for(const m of bloque.matchAll(/<(?:meta|link)[^>]+(?:content|href)="([^" ]+\.(?:jpe?g|png|webp)[^" ]*)"/gi)) add(m[1], 1);
  if(!cands.length) return "";
  cands.sort((a,b)=>b.w-a.w);
  return cands[0].u;
}
function imgOf(b){
  const m = b.match(/<media:content[^>]*url="([^"]+)"[^>]*>/i) || b.match(/<media:thumbnail[^>]*url="([^"]+)"/i) || b.match(/<enclosure[^>]*url="([^"]+)"[^>]*type="image/i) || b.match(/<enclosure[^>]*url="([^"]+\.(?:jpe?g|png|webp)[^"]*)"/i);
  if(m) return decode(m[1]);
  return mejorImagen(decode(b));
}
function feedFresh(xml, maxHours){
  if(!maxHours) return true;
  const dates=[...xml.matchAll(/<pubDate>([\s\S]*?)<\/pubDate>/g)].map(m=>new Date(m[1].trim())).filter(d=>!isNaN(d));
  if(!dates.length) return true;
  return (Date.now()-Math.max(...dates.map(d=>d.getTime()))) < maxHours*36e5;
}
async function rss(urls, maxHours, filtro){
  urls=[].concat(urls); let xml, err, stale;
  for(const u of urls){
    try{
      const x = await get(u, "text");
      if(!/<item[\s>]/.test(x)) continue;
      if(!feedFresh(x, maxHours)){ stale = stale || x; continue; }
      xml = x; break;
    }catch(e){ err=e; }
  }
  if(!xml) xml = stale;
  if(!xml) throw err || new Error("Feed no disponible");
  const items = (xml.match(/<item[\s>][\s\S]*?<\/item>/g) || []).map(b => ({
    titulo: tag(b,"title"), url: tag(b,"link"), seccion: (tag(b,"category").split(/[\/,]/).pop() || "").trim(),
    img: imgOf(b), ts: Date.parse(tag(b,"pubDate")) || 0
  })).filter(x => x.titulo && (!filtro || filtro.test(x.url)));
  if(!items.length) throw new Error("Feed sin noticias");
  return { apertura: items[0], titulares: items.slice(1,7), fuente: "RSS portada" };
}

/* ---------- Portadas leídas del HTML ---------- */
const abs = (u, base="https://soymotor.com") => !u ? "" : u.startsWith("http") ? u : base + (u.startsWith("/")?u:"/"+u);
function stripTags(h){ return decode(h.replace(/<[^>]+>/g," ").replace(/\s+/g," ")); }
const MESES={ene:0,feb:1,mar:2,abr:3,may:4,jun:5,jul:6,ago:7,sep:8,oct:9,nov:10,dic:11};
function blockTime(b){
  const t = b.match(/<time[^>]+datetime="([^"]+)"/i);
  if(t){ const d=Date.parse(t[1]); if(d) return d; }
  const m = b.match(/(\d{1,2})\s+(ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic)[a-z.]*\s+(\d{4})(?:[^<\d]{0,6}(\d{1,2}):(\d{2}))?/i);
  if(m) return Date.UTC(+m[3], MESES[m[2].toLowerCase().slice(0,3)], +m[1], m[4]?+m[4]-2:12, m[5]?+m[5]:0);
  return 0;
}
function urlDate(u){
  let m = u.match(/\/(20\d\d)[\/-](\d{2})[\/-](\d{2})[\/-]?/);
  if(m) return Date.UTC(+m[1], +m[2]-1, +m[3]);
  m = u.match(/\/(20\d\d)\/(\d{2})\//);
  if(m) return Date.UTC(+m[1], +m[2]-1, 1);
  return 0;
}
function imgWidth(block, src){
  let w = 0;
  const at = block.match(/<img[^>]+width="(\d{2,4})"/i);
  if(at) w = Math.max(w, +at[1]);
  const ss = block.match(/srcset="([^"]+)"/i);
  if(ss) for(const m of ss[1].matchAll(/(\d{3,4})w/g)) w = Math.max(w, +m[1]);
  for(const m of (src||"").matchAll(/(?:^|[^\d])(\d{3,4})(?:x\d{3,4}|w\b|px)/g)) w = Math.max(w, +m[1]);
  const q = (src||"").match(/[?&](?:w|width)=(\d{3,4})/i);
  if(q) w = Math.max(w, +q[1]);
  return w > 3000 ? 0 : w;
}
async function scrapePortada(url, base, opts){
  opts = opts || {};
  const html = await get(url, "text");
  const blocks = html.match(/<article\b[\s\S]{0,8000}?<\/article>/g) || [];
  const seen = new Set(), items = [];
  for(const b of blocks){
    if(/APOSTAR|apuesta|cuota\b|publicidad|patrocinad/i.test(b)) continue;
    const hm = b.match(/<h([1-4])[^>]*>([\s\S]*?)<\/h\1>/);
    const am = b.match(/<a[^>]+href="([^"#]+)"/);
    if(!hm || !am) continue;
    const href = abs(am[1], base);
    if(opts.skip && opts.skip.test(href)) continue;
    if(opts.require && !opts.require.test(href)) continue;
    const ud = urlDate(href);
    if(ud && Date.now()-ud > (opts.maxDays||4)*DAY) continue;      // fuera noticias viejas
    if(/\/(20[0-2]\d)[\/-]/.test(href) && !ud) continue;
    const titulo = stripTags(hm[2]).trim();
    if(titulo.length < (opts.minTitulo||18) || seen.has(titulo)) continue;
    if(/^(fotos|foto |v[ií]deo|en im[áa]genes|galer[ií]a|directo\b)/i.test(titulo)) continue;
    const imgUrl = mejorImagen(b);
    const im = imgUrl ? [null, imgUrl] : null;
    const km = b.match(/class="[^"]*(?:kicker|category|tag|seccion|section|antetitulo)[^"]*"[^>]*>([\s\S]*?)</i);
    const bt = blockTime(b);
    if(bt && Date.now()-bt > (opts.maxDays||4)*DAY) continue;      // bloque con fecha antigua
    seen.add(titulo);
    items.push({ titulo, url: href, img: im ? abs(im[1], base) : "",
      seccion: km ? stripTags(km[1]).trim().slice(0,22) : "",
      nivel: Number(hm[1]) <= 2 ? 1 : 0,
      // la apertura suele ser la única con entradilla larga y foto grande
      destacada: (/<p[^>]*>[^<]{80,}/.test(b) ? 1 : 0) + (im ? 1 : 0),
      imgW: im ? imgWidth(b, im[1]) : 0,
      ts: bt || ud, pos: items.length });
  }
  if(items.length < 4) throw new Error("Portada no legible");
  // orden de la portada, respetando el orden de la página
  const bucket = x => Math.round((x.imgW||0)/200);
  items.sort((a,b)=>
    opts.porImagen   ? (bucket(b)-bucket(a)) || (b.destacada-a.destacada) || (b.nivel-a.nivel) || (a.pos-b.pos) :
    opts.porDestacada? (b.destacada-a.destacada) || (b.nivel-a.nivel) || (a.pos-b.pos)
                     : (b.nivel-a.nivel) || (a.pos-b.pos));
  return { apertura: items[0], titulares: items.slice(1,7), fuente:"Portada " + base.replace(/^https?:\/\//,"") };
}
async function scrapeLinks(url, base, re){
  const html = await get(url, "text");
  const body = html.split(/<footer\b/i)[0];
  const seen=new Set(), items=[];
  const rx = /<a[^>]+href="([^"#]+)"[^>]*>([\s\S]{0,400}?)<\/a>/gi;
  let m;
  while((m = rx.exec(body))){
    const href = abs(m[1], base);
    if(!re.test(href) || DN_SKIP.test(href)) continue;
    const titulo = stripTags(m[2]).trim();
    if(titulo.length < 25 || /^(leer|ver|más|comentar)/i.test(titulo) || seen.has(titulo)) continue;
    // imagen: la última que aparezca justo antes del enlace
    const before = body.slice(Math.max(0, m.index-1500), m.index);
    const imgPrev = mejorImagen(before);
    const ims = imgPrev ? [[null, imgPrev]] : [];
    seen.add(titulo);
    items.push({ titulo, url: href, img: ims.length ? abs(ims[ims.length-1][1], base) : "", seccion:"" });
    if(items.length >= 12) break;
  }
  if(items.length < 4) throw new Error("Sin titulares en " + url);
  return { apertura: items[0], titulares: items.slice(1,7), fuente:"Portada " + base.replace(/^https?:\/\//,"") };
}
const DN_NEWS = /diariodenavarra\.es\/.+\.html/;
const DN_SKIP = /\/(suscri|promocion|esquelas|tienda|fotos|galeria|multimedia|video)/i;
async function googleNews(site, maxHours){
  const url = `https://news.google.com/rss/search?q=site:${site}+when:2d&hl=es&gl=ES&ceid=ES:es`;
  const xml = await get(url, "text");
  const items = (xml.match(/<item[\s>][\s\S]*?<\/item>/g) || []).map(b=>{
    const t = tag(b,"title").replace(/\s+-\s+[^-]+$/,"").trim();
    return { titulo:t, url:tag(b,"link"), seccion:"", img:"", ts:Date.parse(tag(b,"pubDate"))||0 };
  }).filter(x=>x.titulo.length>15 && (!maxHours || !x.ts || Date.now()-x.ts < maxHours*36e5));
  if(items.length < 4) throw new Error("Google News sin resultados");
  items.sort((a,b)=>b.ts-a.ts);
  return { apertura: items[0], titulares: items.slice(1,7), fuente:"Google News" };
}
async function scrapeNavarra(){
  const base = "https://www.diariodenavarra.es";
  const intentos = [
    () => scrapePortada(base + "/", base, {require:DN_NEWS, skip:DN_SKIP, maxDays:5, porImagen:true, minTitulo:25}),
    () => scrapePortada(base + "/", base, {require:DN_NEWS, skip:DN_SKIP, maxDays:5, porDestacada:true, minTitulo:25}),
    () => scrapeLinks(base + "/", base, DN_NEWS),
    () => googleNews("diariodenavarra.es", 60)
  ];
  let err;
  for(const f of intentos){
    try{ return await f(); }
    catch(e){ err=e; }
  }
  throw err || new Error("Diario de Navarra no disponible");
}

/* ---------- Tiempo ---------- */
const WMO = c => c<=1?["sol","Despejado"]:c===2?["parcial","Parcialmente nublado"]:c===3?["nubes","Nublado"]:(c===45||c===48)?["niebla","Niebla"]
  :(c>=80&&c<=82)?["chubascos","Chubascos"]:(c>=51&&c<=67)?["lluvia","Lluvia"]:((c>=71&&c<=77)||c===85||c===86)?["nieve","Nieve"]:c>=95?["tormenta","Tormenta"]:["nubes","Nublado"];
// Oleaje de San Sebastián (La Concha): altura de ola diaria y una hora de
// pleamar aproximada por día (el instante de mayor nivel del mar en las horas
// de ese día). La API marina de Open-Meteo no da los picos de marea directos,
// así que se calculan a partir del nivel del mar hora a hora.
async function oleajeSanSebastian(){
  try{
    const j = await get("https://marine-api.open-meteo.com/v1/marine?latitude=43.3183&longitude=-1.9812&daily=wave_height_max&hourly=sea_level_height_msl&timezone=Europe%2FMadrid&forecast_days=7");
    const dias = (j.daily && j.daily.time) || [];
    const alturas = (j.daily && j.daily.wave_height_max) || [];
    const horasISO = (j.hourly && j.hourly.time) || [];
    const nivel = (j.hourly && j.hourly.sea_level_height_msl) || [];
    return dias.map((fecha,i)=>{
      let mejorIdx=-1, mejorVal=-Infinity;
      for(let k=0;k<horasISO.length;k++){
        if(horasISO[k].startsWith(fecha) && nivel[k]!=null && nivel[k]>mejorVal){ mejorVal=nivel[k]; mejorIdx=k; }
      }
      return { fecha, altura: alturas[i]!=null ? Math.round(alturas[i]*10)/10 : null, pleamar: mejorIdx>=0 ? horasISO[mejorIdx].slice(11,16) : null };
    });
  }catch(e){ return []; }
}
// Misma playa, pero a 15 días para la pastilla de barras del widget (no hace
// falta la pleamar aquí, solo la altura por día). El modelo por defecto de
// Open-Meteo ("best_match") solo predice oleaje fiable unos 9 días; para
// llegar a los 15 que pide el widget hace falta pedir explícitamente el
// modelo de oleaje de ECMWF (ecmwf_wam025), que sí cubre ese rango.
async function oleajeQuincena(){
  const j = await get("https://marine-api.open-meteo.com/v1/marine?latitude=43.3183&longitude=-1.9812&daily=wave_height_max&timezone=Europe%2FMadrid&forecast_days=16&models=ecmwf_wam025");
  const dias = (j.daily && j.daily.time) || [];
  const alturas = (j.daily && j.daily.wave_height_max) || [];
  const quincena = dias
    .map((fecha,i)=>({ fecha, altura: alturas[i]!=null ? Math.round(alturas[i]*10)/10 : null }))
    .filter(d=>d.altura!=null)
    .slice(0,15);
  return { dias: quincena, fuente: "Open-Meteo (ECMWF WAM)" };
}
async function tiempo(){
  const j = await get("https://api.open-meteo.com/v1/forecast?latitude=42.8125&longitude=-1.6458&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day&hourly=temperature_2m,weather_code,is_day&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=Europe%2FMadrid&forecast_days=9");
  const cur=j.current, [codigo,estado]=WMO(cur.weather_code);
  let start=j.hourly.time.findIndex(t=>t>=cur.time.slice(0,13)+":00"); if(start<0) start=0;
  const horas=j.hourly.time.slice(start,start+7).map((t,i)=>({h:t.slice(11,13),t:j.hourly.temperature_2m[start+i],c:WMO(j.hourly.weather_code[start+i])[0],d:!!j.hourly.is_day[start+i]}));
  const dias=j.daily.time.map((f,i)=>({fecha:f,max:j.daily.temperature_2m_max[i],min:j.daily.temperature_2m_min[i],c:WMO(j.daily.weather_code[i])[0],lluvia:j.daily.precipitation_probability_max[i]||0}));
  const [radar, oleaje] = await Promise.all([
    (async()=>{
      try{
        const rv = await get("https://api.rainviewer.com/public/weather-maps.json");
        const past = ((rv.radar && rv.radar.past) || []).map(f=>({path:f.path, hora:f.time*1000}));
        const nowcast = ((rv.radar && rv.radar.nowcast) || []).map(f=>({path:f.path, hora:f.time*1000}));
        const ultimo = past[past.length-1];
        return ultimo ? { path: ultimo.path, hora: ultimo.hora, past, nowcast } : null;
      }catch(e){ return null; }
    })(),
    oleajeSanSebastian()
  ]);
  return {radar, actual:{temp:cur.temperature_2m,sensacion:cur.apparent_temperature,estado,codigo,max:dias[0].max,min:dias[0].min,humedad:cur.relative_humidity_2m,viento:cur.wind_speed_10m,esDeDia:!!cur.is_day},horas,dias,oleaje,fuente:"Open-Meteo"};
}
/* Tiempo y lluvia acumulada en un punto cualquiera (chincheta del radar ampliado). */
async function puntoClima(lat, lon){
  const j = await get(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m,precipitation,is_day&hourly=precipitation&past_days=2&forecast_days=1&timezone=Europe%2FMadrid`);
  const cur = j.current;
  const [codigo, estado] = WMO(cur.weather_code);
  const horas = j.hourly.time || [], lluviaH = j.hourly.precipitation || [];
  let hasta = horas.findIndex(t=>t>=cur.time.slice(0,13)+":00");
  if(hasta < 0) hasta = horas.length;
  const sum = n => lluviaH.slice(Math.max(0,hasta-n), hasta).reduce((a,b)=>a+(b||0),0);
  return {
    temp: cur.temperature_2m, sensacion: cur.apparent_temperature, humedad: cur.relative_humidity_2m,
    viento: cur.wind_speed_10m, direccionViento: cur.wind_direction_10m,
    lluvia: cur.precipitation||0, estado, codigo, esDeDia: !!cur.is_day,
    acumulado24h: Math.round(sum(24)*10)/10, acumulado48h: Math.round(sum(48)*10)/10,
    lat: Number(lat), lon: Number(lon), fuente:"Open-Meteo"
  };
}

/* ---------- Bitcoin ---------- */
async function btcKraken(){
  const j = await get("https://api.kraken.com/0/public/OHLC?pair=XBTEUR&interval=60");
  if(j.error && j.error.length) throw new Error(j.error.join(","));
  const key = Object.keys(j.result).find(k=>k!=="last");
  const rows = j.result[key].slice(-169); // 7 días de velas horarias
  const closes = rows.map(r=>({d:r[0]*1000,p:+r[4]}));
  const precio = closes.at(-1).p, h24 = rows.slice(-25);
  const open24 = +h24[0][4];
  const sem = closes.filter((_,i)=>i%2===0||i===closes.length-1);
  return { precio, cambio24h:(precio-open24)/open24*100, cambio7d:(precio-closes[0].p)/closes[0].p*100,
    alto24h:Math.max(...h24.map(r=>+r[2])), bajo24h:Math.min(...h24.map(r=>+r[3])),
    semana: sem, fuente:"Kraken" };
}
async function btcGecko(){
  const [p,ch]=await Promise.all([
    get("https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=eur&include_24hr_change=true"),
    get("https://api.coingecko.com/api/v3/coins/bitcoin/market_chart?vs_currency=eur&days=7")]);
  const precio=p.bitcoin.eur, pts=ch.prices, cut=Date.now()-DAY, l24=pts.filter(x=>x[0]>=cut).map(x=>x[1]);
  const step=Math.max(1,Math.floor(pts.length/84));
  const semana=pts.filter((_,i)=>i%step===0).map(x=>({d:x[0],p:x[1]})); semana.push({d:Date.now(),p:precio});
  return {precio,cambio24h:p.bitcoin.eur_24h_change,cambio7d:(precio-semana[0].p)/semana[0].p*100,alto24h:Math.max(...l24,precio),bajo24h:Math.min(...l24,precio),semana,fuente:"CoinGecko"};
}
const btc = () => btcKraken().catch(()=>btcGecko());

/* ---------- Indexa · Vanguard US 500 EUR ---------- */
async function indexa(){
  const path = "/v8/finance/chart/IE0032126645.IR?range=1mo&interval=1d";
  const j = await get("https://query1.finance.yahoo.com"+path).catch(()=>get("https://query2.finance.yahoo.com"+path));
  const r=j.chart.result[0], cl=r.indicators.quote[0].close;
  const valores=r.timestamp.map((t,i)=>({d:t*1000,v:cl[i]})).filter(x=>x.v!=null).slice(-7);
  if(valores.length<2) throw new Error("Sin valores del fondo");
  return {fondo:"Vanguard U.S. 500 Stock Index Fund EUR Acc",isin:"IE0032126645",valores,cambioSemana:(valores.at(-1).v-valores[0].v)/valores[0].v*100,fuente:"Yahoo Finance"};
}


/* ---------- Plan de pensiones (70,9% acciones + 29,1% bonos) ---------- */
const SLEEVES = [
  // Indexa Más Rentabilidad Acciones · 70,9% del plan
  {n:"EE. UU. total",        g:"acciones", w:0.709*0.50, sym:["SPY","IVV","VOO","VTI"]},
  {n:"Global desarrollado",  g:"acciones", w:0.709*0.05, sym:["VEA","IWDA.AS","EUNL.DE"]},
  {n:"Europa",               g:"acciones", w:0.709*0.25, sym:["MEUD.PA","EXSA.DE","IMEU.AS","SX5S.DE"]},
  {n:"Japón",                g:"acciones", w:0.709*0.07, sym:["1306.T","EWJ","SJPA.AS"]},
  {n:"Emergentes",           g:"acciones", w:0.709*0.10, sym:["VWO","EEM","EIMI.AS"]},
  {n:"Small cap ex-EE. UU.", g:"acciones", w:0.709*0.03, sym:["VSS","SCZ","IUSN.DE"]},
  // Indexa Más Rentabilidad Bonos · 29,1% del plan
  {n:"Global IG cub. EUR",   g:"bonos", w:0.291*0.35, sym:["AGGH.MI","EUNA.DE","AGGH.L"]},
  {n:"Gobiernos global cub.",g:"bonos", w:0.291*0.05, sym:["XGSH.DE","IGLA.AS","IGLA.L"]},
  {n:"Gobiernos EUR",        g:"bonos", w:0.291*0.20, sym:["IEGA.AS","SEGA.MI","XGLE.DE"]},
  {n:"Corporativos EUR",     g:"bonos", w:0.291*0.10, sym:["IEAC.AS","IEAC.L","EUN5.DE"]},
  {n:"Agregado EE. UU.",     g:"bonos", w:0.291*0.20, sym:["BND","AGG"]},
  {n:"High yield EE. UU.",   g:"bonos", w:0.291*0.05, sym:["JNK","HYG"]},
  {n:"Emergentes moneda loc",g:"bonos", w:0.291*0.05, sym:["EMLC","EMLC.AS","JPEA.L"]}
];
async function yahooChart(symbol, range="1y"){
  const path = `/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=1d`;
  const j = await get("https://query1.finance.yahoo.com"+path).catch(()=>get("https://query2.finance.yahoo.com"+path));
  const r = j && j.chart && j.chart.result && j.chart.result[0];
  if(!r || !r.timestamp) throw new Error("sin datos "+symbol);
  const cl = r.indicators.quote[0].close, map = new Map();
  r.timestamp.forEach((t,i)=>{ if(cl[i]!=null) map.set(new Date(t*1000).toISOString().slice(0,10), cl[i]); });
  if(map.size < 8) throw new Error("serie corta "+symbol);
  return { map, currency:(r.meta && r.meta.currency) || "EUR", symbol };
}
async function firstOf(symbols){
  let last;
  for(const s of symbols){ try{ return await yahooChart(s); }catch(e){ last=e; } }
  throw last || new Error("sin fuente");
}
const at = (map, dates, date) => { // último valor conocido en o antes de "date"
  for(let i=dates.length-1;i>=0;i--) if(dates[i]<=date) return map.get(dates[i]);
  return null;
};
async function plan(){
  const series = await Promise.all(SLEEVES.map(s=>firstOf(s.sym).then(r=>({...s,...r})).catch(()=>null)));
  const ok = series.filter(Boolean);
  if(ok.length < 5) throw new Error("No se pudieron leer los fondos");
  const cur = [...new Set(ok.map(s=>s.currency).filter(c=>c && c!=="EUR"))];
  const fx = {};
  await Promise.all(cur.map(c=>yahooChart(`EUR${c==="GBp"?"GBP":c}=X`).then(r=>{fx[c]={...r, scale:c==="GBp"?100:1};}).catch(()=>{})));
  const usable = ok.filter(s=>s.currency==="EUR" || fx[s.currency]);
  const totalW = usable.reduce((a,s)=>a+s.w,0);
  // serie en EUR de cada bloque
  for(const s of usable){
    s.dates=[...s.map.keys()].sort();
    if(s.currency!=="EUR"){ const f=fx[s.currency]; f.dates=f.dates||[...f.map.keys()].sort();
      const conv=new Map();
      for(const d of s.dates){ const rate=at(f.map,f.dates,d); if(rate) conv.set(d, s.map.get(d)/rate*(f.scale||1)); }
      s.map=conv; s.dates=[...conv.keys()].sort();
    }
  }
  const ref = usable.slice().sort((a,b)=>b.dates.length-a.dates.length)[0];
  const todas = ref.dates.filter(d => usable.every(s=>at(s.map,s.dates,d)!=null));
  if(todas.length<3) throw new Error("Series incompletas");
  const valid = todas.slice(-16);
  const base = {}; usable.forEach(s=>{ base[s.n]=at(s.map,s.dates,valid[0]); });
  // índice completo (base 100 el primer día disponible) para valorar las aportaciones
  const base0 = {}; usable.forEach(s=>{ base0[s.n]=at(s.map,s.dates,todas[0]); });
  const idx = new Map(todas.map(d => [d, usable.reduce((a,s)=>a+(s.w/totalW)*(at(s.map,s.dates,d)/base0[s.n]),0)*100]));
  const idxAt = d => { for(let i=todas.length-1;i>=0;i--) if(todas[i]<=d) return idx.get(todas[i]); return null; };
  const grp = g => {
    const gs=usable.filter(s=>s.g===g), gw=gs.reduce((a,s)=>a+s.w,0);
    return valid.map(d=>({d, v: gw? gs.reduce((a,s)=>a+(s.w/gw)*(at(s.map,s.dates,d)/base[s.n]),0)*100 : 100}));
  };
  const serie = valid.map(d=>({ d, v: usable.reduce((a,s)=>a+(s.w/totalW)*(at(s.map,s.dates,d)/base[s.n]),0)*100 }));
  const acc = grp("acciones"), bon = grp("bonos");
  const chg = a => a.length>1 ? a.at(-1).v - a.at(-2).v : 0;
  const semanaIdx = valid.length>=6 ? (serie.at(-1).v - serie.at(-6).v) : null;

  // aportaciones: 500 € el 16/05/2026 y 125 € cada día 1 desde mayo de 2026
  const aportaciones=[{d:"2026-05-16", importe:500}];
  let mes=new Date(Date.UTC(2026,4,1));
  while(mes.getTime() <= Date.now()){ aportaciones.push({d:mes.toISOString().slice(0,10), importe:125}); mes=new Date(Date.UTC(mes.getUTCFullYear(), mes.getUTCMonth()+1, 1)); }
  const ultimo = idxAt(todas.at(-1));
  const hoyIdx = new Date(todas.at(-1)+"T00:00:00Z").getTime();
  // coste anual aproximado del plan real (ETFs + gestión + depositaría de Indexa, ~0,65%):
  // los ETF proxy de arriba dan rentabilidad bruta, así que restamos esto para acercarnos al neto real.
  const COMISION_ANUAL = 0.0065;
  let aportado=0, valor=0, faltan=0;
  for(const a of aportaciones){
    const i0 = idxAt(a.d);
    aportado += a.importe;
    if(i0){
      const dias = Math.max(0, (hoyIdx - new Date(a.d+"T00:00:00Z").getTime())/86400000);
      const factorComision = Math.pow(1-COMISION_ANUAL, dias/365);
      valor += a.importe * (ultimo/i0) * factorComision;
    } else { faltan++; valor += a.importe; }
  }
  return {
    cartera: { aportado, valor, ganancia: valor-aportado, pct: aportado? (valor-aportado)/aportado*100 : 0,
               desde:"16 may 2026", aportaciones: aportaciones.length, estimado: faltan>0 },
    plan:"Indexa · plan de pensiones", mezcla:"70,9 % acciones · 29,1 % bonos",
    serie, cambio: serie.at(-1).v-100, cambio1d: chg(serie), cambioSemana: semanaIdx,
    acciones: acc.at(-1).v-100, bonos: bon.at(-1).v-100,
    bloques: usable.length, totales: SLEEVES.length, dias: valid.length,
    fuente:"Yahoo Finance"
  };
}

/* ---------- Fútbol: TheSportsDB (segunda fuente) ---------- */
const TSDB_KEYS = ["123","3","1"];
async function tsdb(path){
  let err;
  for(const k of TSDB_KEYS){
    try{ const j = await get(`https://www.thesportsdb.com/api/v1/json/${k}/${path}`); if(j) return j; }
    catch(e){ err=e; }
  }
  throw err || new Error("TheSportsDB no disponible");
}
const TSDB_IDS = new Map();
async function tsdbId(nombre){
  if(TSDB_IDS.has(nombre)) return TSDB_IDS.get(nombre);
  const j = await tsdb(`searchteams.php?t=${encodeURIComponent(nombre)}`);
  const t = (j.teams||[])[0];
  const id = t ? t.idTeam : null;
  TSDB_IDS.set(nombre, id);
  return id;
}
function tsdbMatch(ev, label, estado){
  const iso = ev.strTimestamp ? (ev.strTimestamp.endsWith("Z") ? ev.strTimestamp : ev.strTimestamp + "Z")
            : (ev.dateEvent + "T" + (ev.strTime || "12:00:00") + (/\+|Z/.test(ev.strTime||"") ? "" : "Z"));
  const n = Number.isFinite;
  return { equipo: label, estado,
    local: ev.strHomeTeam, visitante: ev.strAwayTeam,
    escudoL: ev.strHomeTeamBadge || "", escudoV: ev.strAwayTeamBadge || "",
    gl: estado==="proximo" ? null : (ev.intHomeScore!=null ? Number(ev.intHomeScore) : null),
    gv: estado==="proximo" ? null : (ev.intAwayScore!=null ? Number(ev.intAwayScore) : null),
    competicion: traducirComp(ev.strLeague || ""), fecha: iso,
    url: buscar(`${ev.strHomeTeam} ${ev.strAwayTeam} ${ev.strLeague || ""}`) };
}
async function tsdbPartidos(nombre, label, filtroLiga, cuantos, clave){
  const id = await tsdbId(nombre);
  if(!id) return [];
  const [next, last] = await Promise.all([
    tsdb(`eventsnext.php?id=${id}`).then(j=>j.events||[]).catch(()=>[]),
    tsdb(`eventslast.php?id=${id}`).then(j=>j.results||[]).catch(()=>[])
  ]);
  const ok = e => (!filtroLiga || filtroLiga.test(e.strLeague||"")) && (!clave || clave.test(norm((e.strHomeTeam||"")+" "+(e.strAwayTeam||""))));
  const out=[], now=Date.now();
  // Pasadas 24h de un partido, se prefiere ya enseñar el siguiente antes que
  // seguir mostrando ese resultado (antes eran 48h, demasiado tiempo viendo
  // "hace 2 días" cuando ya había un partido nuevo más relevante que enseñar).
  const reciente = last.filter(ok).map(e=>tsdbMatch(e,label,"final"))
    .filter(p=>now-new Date(p.fecha) < DAY).at(-1);
  if(reciente) out.push(reciente);
  for(const e of next.filter(ok)){
    if(out.length >= (cuantos||1)) break;
    out.push(tsdbMatch(e,label,"proximo"));
  }
  return out;
}

/* ---------- Fútbol (ESPN) ---------- */
const ymd = d => d.toISOString().slice(0,10).replace(/-/g,"");
const norm = s => (s||"").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");
const ESPN = "https://site.api.espn.com/apis/site/v2/sports/soccer/";
const TEAM_IDS = { "esp.1":[83,86,97], "uefa.champions":[83,86] }; // Barcelona, Real Madrid, Osasuna
async function espnEvents(league){
  const errors=[];
  const range=(a,b)=>`${ymd(new Date(Date.now()-a*DAY))}-${ymd(new Date(Date.now()+b*DAY))}`;
  // Siempre con "limit" alto: sin él, ESPN pagina el scoreboard por defecto
  // (unas pocas decenas) y, en rangos con muchos partidos (p.ej. toda la fase
  // de liga de la Champions), puede cortar el partido de hoy de un equipo y
  // dejar en su lugar solo resultados antiguos que sí entraron en esa página.
  for(const q of [`dates=${range(6,60)}&limit=300`, `dates=${range(4,120)}&limit=300`, `dates=${range(3,21)}&limit=200`]){
    try{ const j=await get(`${ESPN}${league}/scoreboard?${q}`); if(j.events&&j.events.length) return j.events; }
    catch(e){ errors.push(e.message); }
  }
  // Plan B: calendario de cada equipo (resultados + próximos)
  const lists = await Promise.all(TEAM_IDS[league].flatMap(id=>[
    get(`${ESPN}${league}/teams/${id}/schedule`).then(j=>j.events||[]).catch(e=>{errors.push(e.message);return [];}),
    get(`${ESPN}${league}/teams/${id}/schedule?fixture=true`).then(j=>j.events||[]).catch(e=>{errors.push(e.message);return [];})
  ]));
  const seen=new Map(); lists.flat().forEach(e=>seen.set(e.id||(e.date+(e.name||e.shortName||"")+JSON.stringify(e.competitions&&e.competitions[0].competitors.map(c=>c.team.displayName))),e));
  if(!seen.size && errors.length) throw new Error("ESPN: "+errors[0]);
  return [...seen.values()];
}
// Otras competiciones de los 3 equipos de LaLiga que seguimos (Copa del Rey,
// Supercopa de España), con el mismo código de liga que usa ESPN para esp.1.
// Si alguno de estos códigos no existiera o ESPN no tuviera datos, el intento
// simplemente no añade nada (catch a []), sin romper el resto.
const CLUB_COMPS_EXTRA = ["esp.copa_del_rey", "esp.super_cup"];
async function eventosCompeticion(liga){
  const r = (a,b) => `${ymd(new Date(Date.now()-a*DAY))}-${ymd(new Date(Date.now()+b*DAY))}`;
  for(const q of [`dates=${r(10,150)}&limit=300`, `dates=${r(5,250)}&limit=300`]){
    try{ const j = await get(`${ESPN}${liga}/scoreboard?${q}`); if(j.events && j.events.length) return j.events; }catch(e){}
  }
  return [];
}
// Partidos de Barcelona, Real Madrid y Osasuna en CUALQUIER competición, no
// solo LaLiga: Copa del Rey, Supercopa y amistosos (vía el calendario propio
// de cada equipo, que ESPN no limita a una sola competición) también cuentan
// para decidir cuál es su próximo o último partido.
async function eventosClub(){
  const [liga, ...extra] = await Promise.all([
    espnEvents("esp.1").catch(()=>[]),
    ...CLUB_COMPS_EXTRA.map(eventosCompeticion),
  ]);
  const calendarios = await Promise.all(TEAM_IDS["esp.1"].flatMap(id => [
    get(`${ESPN}esp.1/teams/${id}/schedule`).then(j=>j.events||[]).catch(()=>[]),
    get(`${ESPN}esp.1/teams/${id}/schedule?fixture=true`).then(j=>j.events||[]).catch(()=>[]),
  ]));
  const seen = new Map();
  [liga, ...extra, ...calendarios].flat().forEach(e => {
    const clave = e.id || (e.date+(e.name||e.shortName||""));
    seen.set(clave, e);
  });
  return [...seen.values()];
}
const enlaceEvento = (e) => {
  const l = (e.links || []).find(x => x && typeof x.href === "string" && /^https?:/.test(x.href));
  return l ? l.href : "";
};
const buscar = (txt) => "https://www.google.com/search?q=" + encodeURIComponent(txt);
const stateOf = e => (e.status&&e.status.type&&e.status.type.state) || (e.competitions[0].status&&e.competitions[0].status.type&&e.competitions[0].status.type.state) || "pre";
const scoreOf = s => s==null ? null : typeof s==="object" ? (s.value!=null ? Number(s.value) : parseFloat(s.displayValue)) : Number(s);
function pickMatch(events,label,key){
  const evs=events.filter(e=>e.competitions&&e.competitions[0].competitors.some(c=>norm(c.team.displayName).includes(key))).sort((a,b)=>new Date(a.date)-new Date(b.date));
  const toP=(e,estado)=>{const cs=e.competitions[0].competitors,h=cs.find(c=>c.homeAway==="home")||cs[0],a=cs.find(c=>c.homeAway==="away")||cs[1];
    const logo = t => t.logo || (t.logos && t.logos[0] && t.logos[0].href) || "";
    const nl = h.team.shortDisplayName||h.team.displayName, nv = a.team.shortDisplayName||a.team.displayName;
    return {equipo:label,estado,local:nl,visitante:nv,
      url: enlaceEvento(e) || buscar(`${nl} ${nv} partido`),
      escudoL:logo(h.team),escudoV:logo(a.team),
      gl:estado==="proximo"?null:scoreOf(h.score),gv:estado==="proximo"?null:scoreOf(a.score),fecha:e.date};};
  const now=Date.now();
  const live=evs.find(e=>stateOf(e)==="in"); if(live) return toP(live,"en_juego");
  // Pasadas 24h de un partido, se prefiere ya enseñar el siguiente antes que
  // seguir mostrando ese resultado.
  const recent=evs.filter(e=>stateOf(e)==="post"&&now-new Date(e.date)<DAY).at(-1); if(recent) return toP(recent,"final");
  const next=evs.find(e=>stateOf(e)==="pre"&&new Date(e.date)>now-3*36e5); if(next) return toP(next,"proximo");
  const past=evs.filter(e=>stateOf(e)==="post").at(-1); if(past) return toP(past,"final");
  return {equipo:label,estado:"sin_partido"};
}
// Todas las competiciones de selecciones que nos interesan de España: no solo
// clasificatorios, también los torneos finales (Mundial, Eurocopa) y amistosos.
const NAT_LEAGUES = ["fifa.worldq.uefa","uefa.nations","fifa.friendly","fifa.world","uefa.euroq","uefa.euro"];
const COMPETICIONES = {
  "fifa.worldq.uefa":"Clasificación Mundial", "uefa.nations":"Liga de Naciones", "fifa.friendly":"Amistoso",
  "fifa.world":"Mundial", "uefa.euroq":"Clasificación Eurocopa", "uefa.euro":"Eurocopa"
};
const COMP_ES = [
  [/nations/i,"Liga de Naciones"], [/world cup qualif|worldq/i,"Clasificación Mundial"], [/friendl|amistos/i,"Amistoso"],
  [/world cup/i,"Mundial"], [/euro.*qualif/i,"Clasificación Eurocopa"], [/europ.*championship|euro\b/i,"Eurocopa"],
  [/champions/i,"Champions League"], [/laliga|la liga/i,"LaLiga"]
];
const traducirComp = (t) => { for(const [re,es] of COMP_ES) if(re.test(t||"")) return es; return t || ""; };
async function eventosLiga(l){
  const r = (a,b) => `${ymd(new Date(Date.now()-a*DAY))}-${ymd(new Date(Date.now()+b*DAY))}`;
  for(const q of [`dates=${r(3,60)}&limit=300`, `dates=${r(3,150)}&limit=300`, `dates=${r(2,14)}&limit=100`]){
    try{ const j = await get(`${ESPN}${l}/scoreboard?${q}`); if(j.events && j.events.length) return j.events.map(e=>({...e, _liga:l})); }catch(e){}
  }
  // plan B: calendario de la selección (id 164 en ESPN)
  const out=[];
  for(const u of [`${ESPN}${l}/teams/164/schedule`, `${ESPN}${l}/teams/164/schedule?fixture=true`]){
    try{ const j = await get(u); if(j.events) out.push(...j.events.map(e=>({...e, _liga:l}))); }catch(e){}
  }
  return out;
}
async function selEspana(){
  const lists = await Promise.all(NAT_LEAGUES.map(l => eventosLiga(l).catch(()=>[])));
  const seen=new Map(); lists.flat().forEach(e=>seen.set(e.id||e.date, e));
  const evs = [...seen.values()].filter(e => e.competitions && e.competitions[0].competitors
      .some(c => /\b(spain|espana)\b/i.test(norm((c.team&&(c.team.displayName||c.team.shortDisplayName))||""))))
    .sort((a,b)=>new Date(a.date)-new Date(b.date));
  const out=[], now=Date.now();
  const logo = t => t.logo || (t.logos && t.logos[0] && t.logos[0].href) || "";
  const toP = (e,estado) => { const cs=e.competitions[0].competitors, h=cs.find(c=>c.homeAway==="home")||cs[0], a=cs.find(c=>c.homeAway==="away")||cs[1];
    const nl2 = h.team.shortDisplayName||h.team.displayName, nv2 = a.team.shortDisplayName||a.team.displayName;
    return { equipo:"España", estado, competicion: COMPETICIONES[e._liga] || traducirComp((e.league&&e.league.name)||""),
      local:nl2, visitante:nv2, url: enlaceEvento(e) || buscar(`${nl2} ${nv2} partido`),
      escudoL:logo(h.team), escudoV:logo(a.team),
      gl:estado==="proximo"?null:scoreOf(h.score), gv:estado==="proximo"?null:scoreOf(a.score), fecha:e.date }; };
  const live = evs.find(e=>stateOf(e)==="in"); if(live) out.push(toP(live,"en_juego"));
  // Pasadas 24h de un partido, se prefiere ya enseñar el siguiente antes que
  // seguir mostrando ese resultado.
  const recent = evs.filter(e=>stateOf(e)==="post" && now-new Date(e.date)<DAY).at(-1);
  if(recent && !out.length) out.push(toP(recent,"final"));
  for(const e of evs){ if(out.length>=5) break; if(stateOf(e)==="pre" && new Date(e.date)>now-3*36e5) out.push(toP(e,"proximo")); }
  return out;
}
// Si dos equipos seguidos (p.ej. Barcelona y Real Madrid) se enfrentan entre
// sí, pickMatch() los devuelve dos veces por separado aunque sea el mismo
// partido: aquí se deja solo una fila por partido real.
function dedupPartidos(arr){
  const vistos = new Set();
  const out = [];
  for(const p of arr){
    if(!p) continue;
    if(p.estado==="sin_partido" || !p.fecha){ out.push(p); continue; }
    const clave = `${p.fecha}|${p.local}|${p.visitante}`;
    if(vistos.has(clave)) continue;
    vistos.add(clave);
    out.push(p);
  }
  return out;
}
async function futbol(){
  const [liga,ucl,esp]=await Promise.all([eventosClub().catch(()=>[]), espnEvents("uefa.champions").catch(()=>[]), selEspana().catch(()=>[])]);
  const uclPart = [pickMatch(ucl,"Real Madrid","real madrid"), pickMatch(ucl,"Barcelona","barcel")];
  const faltan = uclPart.filter(p=>p.estado==="sin_partido").length;
  if(faltan){
    const [rma, fcb] = await Promise.all([
      tsdbPartidos("Real Madrid","Real Madrid",/champions/i,1,/real madrid/).catch(()=>[]),
      tsdbPartidos("Barcelona","Barcelona",/champions/i,1,/barcelona/).catch(()=>[])
    ]);
    if(uclPart[0].estado==="sin_partido" && rma[0]) uclPart[0]=rma[0];
    if(uclPart[1].estado==="sin_partido" && fcb[0]) uclPart[1]=fcb[0];
  }
  let seleccion = esp;
  if(!seleccion.length) seleccion = await tsdbPartidos("Spain","España",null,5,/\b(spain|espana)\b/).catch(()=>[]);
  return { liga:{jornada:"",partidos:dedupPartidos([pickMatch(liga,"Barcelona","barcel"),pickMatch(liga,"Real Madrid","real madrid"),pickMatch(liga,"Osasuna","osasuna")])},
           champions:{fase:"",partidos:dedupPartidos(uclPart)},
           espana: seleccion, fuente:"ESPN" };
}


/* ---------- Tenis · Alcaraz (ESPN) ---------- */
function parseTennis(json, key){
  const out=[];
  for(const ev of (json.events||[])){
    const torneo = ev.name || (ev.league && ev.league.name) || "";
    // El marcador de ESPN anida los partidos reales dentro de ev.groupings[].competitions
    // (uno por cuadro: individual masculino, dobles...); ev.competitions casi siempre
    // viene vacío o no existe, así que hay que recorrer ambas formas por si acaso.
    const comps = (ev.groupings||[]).flatMap(g=>g.competitions||[]).concat(ev.competitions||[]);
    for(const comp of comps){
      const cs = comp.competitors||[];
      const me = cs.find(c=>norm((c.athlete&&c.athlete.displayName)||(c.roster&&c.roster.athletes&&c.roster.athletes.map(r=>r.displayName).join(" "))||"").includes(key));
      if(!me) continue;
      const rival = cs.find(c=>c!==me);
      const nm = c => c ? ((c.athlete&&c.athlete.displayName) || (c.roster&&c.roster.athletes&&c.roster.athletes.map(r=>r.displayName).join("/")) || "Rival") : "Rival";
      const sets = (me.linescores||[]).map((ls,i)=>{
        const a = ls && ls.value!=null ? ls.value : (ls&&ls.displayValue) ;
        const rl = rival && rival.linescores && rival.linescores[i];
        const b = rl && rl.value!=null ? rl.value : (rl&&rl.displayValue);
        return (a==null||b==null) ? null : `${a}-${b}`;
      }).filter(Boolean).join(" ");
      const st = (comp.status&&comp.status.type) || (ev.status&&ev.status.type) || {};
      // Varios indicios de "partido terminado": el state explícito o el booleano completed.
      const estado = (st.completed===true || st.state==="post") ? "post" : st.state==="in" ? "in" : "pre";
      out.push({ torneo, ronda:(comp.round&&(comp.round.displayName||comp.round.text))||(comp.type&&comp.type.text)||"",
        fecha: comp.date||ev.date||null, horaValida: comp.timeValid!==false, estado,
        jugador:"Carlos Alcaraz", rival:nm(rival), sets, gano: me.winner===true });
    }
  }
  return out;
}
async function tenis(){
  const key="alcaraz";
  const day = n => ymd(new Date(Date.now()+n*DAY));
  // El marcador de ESPN devuelve el torneo activo completo (partidos pasados y
  // futuros) aunque se pida un único día, así que con un par de días de margen
  // por huso horario basta; no hace falta recorrer semanas enteras día a día.
  const dias = [-1,0,1];
  const jsons = await Promise.all(dias.map(n =>
    get(`https://site.api.espn.com/apis/site/v2/sports/tennis/atp/scoreboard?dates=${day(n)}`).catch(()=>null)));
  const matches=[];
  jsons.filter(Boolean).forEach(j=>matches.push(...parseTennis(j,key)));
  const uniq=new Map(); matches.forEach(m=>uniq.set((m.fecha||"")+"|"+m.ronda+"|"+m.rival, m));
  const all=[...uniq.values()].sort((a,b)=>{
    const ta = a.fecha ? new Date(a.fecha).getTime() : Infinity;
    const tb = b.fecha ? new Date(b.fecha).getTime() : Infinity;
    return ta-tb;
  });
  const now = Date.now();
  const finales = all.filter(m=>{
    if(m.estado!=="post" || !m.fecha) return false;
    const dt = now-new Date(m.fecha).getTime();
    return dt>=0 && dt<2*DAY;
  });
  const reciente = finales.length ? {...finales.at(-1), estado:"final"} : null;
  const live = all.find(m=>m.estado==="in");
  // Un partido sin hora aún confirmada ("por definir") llega con una fecha de
  // relleno (medianoche) y horaValida:false; se cuenta igualmente como próximo
  // en vez de descartarlo por no poder comparar fechas reales.
  const futuros = all.filter(m=>m.estado==="pre" && (!m.fecha || new Date(m.fecha).getTime()>now-6*36e5));
  const siguiente = futuros[0] || null;
  const proximo = live ? {...live, estado:"en_juego"} : siguiente ? {...siguiente, estado:"proximo"} : null;
  let torneo = null;
  if(!reciente && !proximo){
    // Ningún partido encontrado en absoluto: se busca el próximo torneo anunciado.
    const sondeos = await Promise.all([10,14,18,25,35,45].map(n =>
      get(`https://site.api.espn.com/apis/site/v2/sports/tennis/atp/scoreboard?dates=${day(n)}`).catch(()=>null)));
    const torneos = [];
    sondeos.filter(Boolean).forEach(j=>(j.events||[]).forEach(ev=>{
      const v = ev.venue || {}, dir = v.address || {};
      const f = ev.date || ((ev.groupings||[])[0]&&(ev.groupings[0].competitions||[])[0]||{}).date || "";
      if(f) torneos.push({ nombre: ev.name||ev.shortName||"Torneo ATP", fecha:f, lugar:[dir.city,dir.country].filter(Boolean).join(", ")||v.fullName||"" });
    }));
    const vistos = new Map();
    torneos.forEach(t=>{ if(t.nombre && !vistos.has(t.nombre)) vistos.set(t.nombre, t); });
    torneo = [...vistos.values()].sort((a,b)=>new Date(a.fecha)-new Date(b.fecha))[0] || null;
    if(torneo) torneo.url = buscar(`${torneo.nombre} ATP cuadro`);
  }
  if(reciente) reciente.url = buscar(`Carlos Alcaraz ${reciente.rival||""} ${reciente.torneo||""}`);
  if(proximo) proximo.url = buscar(`Carlos Alcaraz ${proximo.rival||""} ${proximo.torneo||""}`);
  return { reciente, proximo, torneo, fuente:"ESPN" };
}

/* ---------- Fórmula 1 (Jolpica) ---------- */
const F1ES={"Australian":"Australia","Chinese":"China","Japanese":"Japón","Bahrain":"Baréin","Saudi Arabian":"Arabia Saudí","Canadian":"Canadá","Monaco":"Mónaco","Spanish":"España","Barcelona-Catalunya":"Barcelona","Austrian":"Austria","British":"Gran Bretaña","Belgian":"Bélgica","Hungarian":"Hungría","Dutch":"Países Bajos","Italian":"Italia","Azerbaijan":"Azerbaiyán","Singapore":"Singapur","United States":"Estados Unidos","Mexico City":"México","São Paulo":"Brasil","Qatar":"Catar","Abu Dhabi":"Abu Dabi","Emilia Romagna":"Emilia-Romaña"};
const PAISES={"Australia":["au","Australia"],"China":["cn","China"],"Japan":["jp","Japón"],"Bahrain":["bh","Baréin"],"Saudi Arabia":["sa","Arabia Saudí"],"USA":["us","EE. UU."],"United States":["us","EE. UU."],"Canada":["ca","Canadá"],"Monaco":["mc","Mónaco"],"Spain":["es","España"],"Austria":["at","Austria"],"UK":["gb","Reino Unido"],"United Kingdom":["gb","Reino Unido"],"Belgium":["be","Bélgica"],"Hungary":["hu","Hungría"],"Netherlands":["nl","Países Bajos"],"Italy":["it","Italia"],"Azerbaijan":["az","Azerbaiyán"],"Singapore":["sg","Singapur"],"Mexico":["mx","México"],"Brazil":["br","Brasil"],"Qatar":["qa","Catar"],"UAE":["ae","Emiratos Árabes"],"United Arab Emirates":["ae","Emiratos Árabes"]};
const FLAGS={"Australia":"🇦🇺","China":"🇨🇳","Japan":"🇯🇵","Bahrain":"🇧🇭","Saudi Arabia":"🇸🇦","USA":"🇺🇸","United States":"🇺🇸","Canada":"🇨🇦","Monaco":"🇲🇨","Spain":"🇪🇸","Austria":"🇦🇹","UK":"🇬🇧","United Kingdom":"🇬🇧","Belgium":"🇧🇪","Hungary":"🇭🇺","Netherlands":"🇳🇱","Italy":"🇮🇹","Azerbaijan":"🇦🇿","Singapore":"🇸🇬","Mexico":"🇲🇽","Brazil":"🇧🇷","Qatar":"🇶🇦","UAE":"🇦🇪","United Arab Emirates":"🇦🇪"};
async function f1Results(season, round){
  try{
    const j = await get(`https://api.jolpi.ca/ergast/f1/${season}/${round}/results.json`);
    const r = j.MRData.RaceTable.Races[0];
    if(!r || !r.Results || !r.Results.length) return null;
    const row = x => ({pos:Number(x.position), cod:x.Driver.code || x.Driver.familyName.slice(0,3).toUpperCase(),
      nombre:`${x.Driver.givenName} ${x.Driver.familyName}`, equipo:x.Constructor.name, tiempo:(x.Time&&x.Time.time)||x.status});
    const podio = r.Results.slice(0,3).map(row);
    const alo = r.Results.find(x=>x.Driver.driverId==="alonso");
    return { podio, alonso: alo?row(alo):null };
  }catch(e){ return null; }
}
async function f1(){
  const j = await get("https://api.jolpi.ca/ergast/f1/current.json");
  const races=j.MRData.RaceTable.Races, iso=(d,t)=>d+"T"+(t||"12:00:00Z");
  const toG=(r,disputada)=>{ if(!r) return null;
    const base=r.raceName.replace(/\s*Grand\s*Prix.*$/i,"").replace(/\s+in\s+.+$/i,"").trim() || r.raceName;
    return {gp:"GP de "+(F1ES[base]||base),circuito:r.Circuit.circuitName,ciudad:r.Circuit.Location.locality,pais:(PAISES[r.Circuit.Location.country]||[])[1]||r.Circuit.Location.country,iso:(PAISES[r.Circuit.Location.country]||[])[0]||"",bandera:FLAGS[r.Circuit.Location.country]||"🏁",
      clasificacion:r.Qualifying?iso(r.Qualifying.date,r.Qualifying.time):"",carrera:iso(r.date,r.time),disputada}; };
  const season=j.MRData.RaceTable.season;
  const i=races.findIndex(r=>new Date(iso(r.date,r.time)).getTime()+3*36e5>Date.now());
  const pack = async (cercanaRace, cercanaDisputada, proximaRace) => {
    const out={cercana:toG(cercanaRace,cercanaDisputada),proxima:toG(proximaRace,false),fuente:"Jolpica F1"};
    if(cercanaDisputada && cercanaRace) out.resultados = await f1Results(season, cercanaRace.round);
    return out;
  };
  if(i<0) return pack(races.at(-1), true, null);
  const soon=new Date(iso(races[i].date,races[i].time))-Date.now()<4*DAY;
  return soon ? pack(races[i], false, races[i+1]) : pack(races[i-1], true, races[i]);
}

/* ---------- MotoGP (API "results" oculta de motogp.com, la misma que usa su web) ----------
   El calendario (/results/events) solo da el día del GP, no la hora de la
   carrera; para eso hace falta encadenar temporada -> categoría MotoGP ->
   sesiones del evento y quedarse con la de tipo "RAC". */
const MGP_BASE = "https://api.motogp.pulselive.com/motogp/v1";
async function motogpTemporadas(){
  try{
    const j = await get(`${MGP_BASE}/results/seasons`);
    return Array.isArray(j) ? j : [];
  }catch(e){ return []; }
}
async function motogpCategoriaId(seasonId){
  try{
    const j = await get(`${MGP_BASE}/results/categories?seasonUuid=${seasonId}`);
    const cat = (Array.isArray(j) ? j : []).find(c => c.name && c.name.toUpperCase().startsWith("MOTOGP"));
    return cat ? cat.id : null;
  }catch(e){ return null; }
}
async function motogpEventos(seasonId){
  try{
    const j = await get(`${MGP_BASE}/results/events?seasonUuid=${seasonId}`);
    return Array.isArray(j) ? j : [];
  }catch(e){ return []; }
}
async function motogpHoraCarrera(eventId, categoriaId){
  if(!categoriaId) return null;
  try{
    const j = await get(`${MGP_BASE}/results/sessions?eventUuid=${eventId}&categoryUuid=${categoriaId}`);
    const rac = (Array.isArray(j) ? j : []).find(s => s.type === "RAC");
    return (rac && rac.date) || null;
  }catch(e){ return null; }
}
async function motogp(){
  const temporadas = await motogpTemporadas();
  if(!temporadas.length) return { proxima: null, fuente: "MotoGP" };
  let temporada = temporadas.find(s => s.current) || temporadas.slice().sort((a,b) => b.year-a.year)[0];

  const [categoriaId, eventosIniciales] = await Promise.all([
    motogpCategoriaId(temporada.id),
    motogpEventos(temporada.id)
  ]);
  let eventos = eventosIniciales;
  let candidatas = eventos.filter(e => e && !e.test && e.status === "NOT-STARTED");
  if(!candidatas.length){
    // Temporada actual agotada: se mira la del año siguiente, si ya está publicada.
    const siguiente = temporadas.find(s => s.year === temporada.year + 1);
    if(siguiente){
      temporada = siguiente;
      eventos = await motogpEventos(temporada.id);
      candidatas = eventos.filter(e => e && !e.test && e.status === "NOT-STARTED");
    }
  }
  candidatas.sort((a,b) => new Date(a.date_start) - new Date(b.date_start));
  const r = candidatas[0];
  if(!r) return { proxima: null, fuente: "MotoGP" };

  let fecha = r.date_end || r.date_start; // respaldo: solo el día, sin hora de la sesión
  let conHora = false;
  const horaCarrera = await motogpHoraCarrera(r.id, categoriaId);
  if(horaCarrera){ fecha = horaCarrera; conHora = true; }

  return {
    proxima: {
      gp: r.name || r.sponsored_name || "Gran Premio",
      circuito: (r.circuit && r.circuit.name) || "",
      ciudad: (r.circuit && r.circuit.place) || "",
      pais: (r.country && r.country.name) || "",
      fecha, conHora
    },
    fuente: "MotoGP"
  };
}

const SOURCES = {
  pais: () => scrapePortada("https://elpais.com/", "https://elpais.com", {require:/\/20\d\d-\d\d-\d\d\//, skip:/(suscri|newsletter|cabecera)/})
            .catch(()=>rss("https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/portada")),
  mundo: () => scrapePortada("https://www.elmundo.es/", "https://www.elmundo.es", {require:/\/20\d\d\/\d\d\/\d\d\//, skip:/(suscri|newsletter|promocion)/})
            .catch(()=>rss("https://e00-elmundo.uecdn.es/elmundo/rss/portada.xml")),
  marca: () => scrapePortada("https://www.marca.com/", "https://www.marca.com", {require:/\/20\d\d\/\d\d\/\d\d\//, skip:/\/(apuestas|tienda|promociones)\//})
            .catch(()=>rss(["https://e00-marca.uecdn.es/rss/portada.xml","https://e00-marca.uecdn.es/marca/rss/portada.xml"], 24)),
  navarra: () => scrapeNavarra()
            .catch(()=>rss(["https://www.diariodenavarra.es/rss/","https://www.diariodenavarra.es/rss/portada.xml","https://www.diariodenavarra.es/feed/"], 36))
            .catch(()=>googleNews("diariodenavarra.es", 72)),
  tiempo, btc, plan, futbol, tenis, f1, motogp, oleaje: oleajeQuincena
};

/* ---------- Caché: sirve al instante y refresca en segundo plano ---------- */
function refresh(key){
  const e = MEM.get(key) || {};
  if(e.inflight) return e.inflight;
  const p = timeout(SOURCES[key](), 9000)
    .then(data => { data._ts = Date.now(); MEM.set(key,{...(MEM.get(key)||{}),data,at:Date.now()}); return data; })
    .finally(() => { const x = MEM.get(key); if(x) delete x.inflight; });
  MEM.set(key, {...e, inflight:p});
  return p;
}
const TTL_FUTBOL_EN_VIVO = 45; // segundos: si hay un partido en juego, la caché normal (300s) deja resultados muy atrasados
function futbolEnJuego(data){
  if(!data) return false;
  const todos = [
    ...((data.liga && data.liga.partidos) || []),
    ...((data.champions && data.champions.partidos) || []),
    ...(data.espana || [])
  ];
  return todos.some(p => p && p.estado === "en_juego");
}
async function getData(key, ctx, fresh){
  const e = MEM.get(key);
  if(e && e.data && !fresh){
    const haySubidoEnJuego = key==="futbol" && futbolEnJuego(e.data);
    const ttl = haySubidoEnJuego ? TTL_FUTBOL_EN_VIVO : TTL[key];
    if(Date.now()-e.at > ttl*1000){
      if(haySubidoEnJuego){
        // Un partido en juego puede haber acabado: esperamos el dato fresco en vez de servir el viejo "en_juego".
        try{ return await refresh(key); }catch(_){ return e.data; }
      }
      ctx.waitUntil(refresh(key).catch(()=>{}));
    }
    return e.data;
  }
  try{
    return await refresh(key);
  }catch(err){
    const cached = MEM.get(key);
    if(cached && cached.data) return { ...cached.data, _viejo:true };   // último dato bueno
    throw err;
  }
}

export default {
  async fetch(request, env, ctx){
    const url = new URL(request.url);
    if(url.pathname === "/api/punto"){
      const lat = parseFloat(url.searchParams.get("lat"));
      const lon = parseFloat(url.searchParams.get("lon"));
      if(!Number.isFinite(lat) || !Number.isFinite(lon) || lat<-90 || lat>90 || lon<-180 || lon>180) return new Response("Parámetros inválidos", {status:400});
      try{
        const data = await puntoClima(lat.toFixed(4), lon.toFixed(4));
        return new Response(JSON.stringify(data), {headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store","access-control-allow-origin":"*"}});
      }catch(err){
        return new Response(JSON.stringify({error:String(err.message||err)}), {status:502, headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store"}});
      }
    }
    const m = url.pathname.match(/^\/api\/(\w+)$/);
    if(m){
      const key = m[1];
      if(!SOURCES[key]) return new Response("No encontrado", {status:404});
      try{
        const data = await getData(key, ctx, url.searchParams.has("fresh"));
        return new Response(JSON.stringify(data), {headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store","access-control-allow-origin":"*"}});
      }catch(err){
        return new Response(JSON.stringify({error:String(err.message||err)}), {status:502, headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store"}});
      }
    }
    if(url.pathname === "/tile"){
      const z = url.searchParams.get("z"), x = url.searchParams.get("x"), y = url.searchParams.get("y");
      const tipo = url.searchParams.get("t") || "base", p = url.searchParams.get("p") || "";
      if(!/^\d+$/.test(z||"") || !/^-?\d+$/.test(x||"") || !/^-?\d+$/.test(y||"")) return new Response("Parámetros", {status:400});
      let destino;
      if(tipo === "radar"){
        if(!/^\/v2\/radar\/[\w.-]+$/.test(p)) return new Response("Ruta no válida", {status:400});
        destino = `https://tilecache.rainviewer.com${p}/256/${z}/${x}/${y}/6/1_1.png`;   // escala NEXRAD: verde→amarillo→rojo
      } else {
        // OpenStreetMap: dibuja los límites de comunidades y provincias.
        destino = `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
      }
      try{
        const r = await fetch(destino, {headers:{"User-Agent":UA,"Accept":"image/png,image/*"}, cf:{cacheTtl: tipo==="radar"?180:21600, cacheEverything:true}});
        if(!r.ok) return new Response("", {status:r.status});
        return new Response(r.body, {headers:{"content-type":"image/png","cache-control": tipo==="radar" ? "public, max-age=180" : "public, max-age=21600"}});
      }catch(e){ return new Response("", {status:502}); }
    }
    if(url.pathname === "/img"){
      const u = url.searchParams.get("u") || "";
      let host=""; try{ host=new URL(u).hostname; }catch(e){}
      if(!/(^|\.)(elpais\.com|uecdn\.es|elmundo\.es|marca\.com|soymotor\.com|diariodenavarra\.es|epimg\.net|ppllstatics\.com|prisa\.com|prisacom\.com|unidadeditorial\.es|cdnnews\.es)$/.test(host)) return new Response("Dominio no permitido",{status:403});
      // Algunas webs solo sirven sus fotos si la petición parece venir de su propia página.
      const refs = [ "https://" + host.replace(/^(e\d+|imagenes|phantom|static|estaticos|cdn)[.-]/,"www.") + "/", "https://" + host + "/", null ];
      let r = null;
      for(const ref of refs){
        const cab = {"User-Agent":UA,"Accept":"image/avif,image/webp,image/*,*/*","Accept-Language":"es-ES,es;q=0.9"};
        if(ref) cab["Referer"] = ref;
        try{ r = await fetch(u,{headers:cab, cf:{cacheTtl:3600, cacheEverything:true}}); }catch(e){ r = null; }
        if(r && r.ok) break;
      }
      if(!r || !r.ok) return new Response("", {status: r ? r.status : 502});
      return new Response(r.body,{headers:{"content-type":r.headers.get("content-type")||"image/jpeg","cache-control":"public, max-age=3600"}});
    }
    if(url.pathname !== "/") return new Response("No encontrado", {status:404});

    // La página sale ya con todo lo que esté disponible en 1,2 s; lo que tarde más lo pide el navegador.
    const keys = Object.keys(SOURCES), initial = {};
    await Promise.all(keys.map(k => timeout(getData(k, ctx, false), 1200).then(d => { initial[k]=d; }).catch(err => {
      ctx.waitUntil(refresh(k).catch(()=>{}));
    })));
    const html = PAGE.replace("/*__DATA__*/", "window.__DATA=" + JSON.stringify(initial).replace(/</g,"\\u003c") + ";");
    return new Response(html, {headers:{"content-type":"text/html; charset=utf-8","cache-control":"no-store"}});
  }
};


const PAGE = "<!DOCTYPE html>\n<html lang=\"es\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"apple-mobile-web-app-capable\" content=\"yes\">\n<meta name=\"mobile-web-app-capable\" content=\"yes\">\n<meta name=\"apple-mobile-web-app-title\" content=\"Mi panel\">\n<meta name=\"theme-color\" content=\"#E7ECF2\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1, viewport-fit=cover\">\n<title>Mi panel diario</title>\n<link rel=\"preconnect\" href=\"https://fonts.googleapis.com\">\n<link href=\"https://fonts.googleapis.com/css2?family=Onest:wght@300;400;500;600;700&family=Newsreader:opsz,wght@6..72,400;6..72,600;6..72,700&display=swap\" rel=\"stylesheet\">\n<style>\n:root{\n  --bg:#E7ECF2; --surface:#FFFFFF; --surface-2:#F3F6F9; --ink:#17212E; --muted:#617084; --line:#D6DDE6;\n  --up:#12A150; --down:#E0443A; --btc:#F7931A; --indexa:#0B8F86;\n  --liga:#FF4B44; --ucl:#0B1F5C; --f1:#E10600;\n  --ui:\"Onest\", system-ui, -apple-system, \"Segoe UI\", Roboto, sans-serif;\n  --serif:\"Newsreader\", Georgia, \"Times New Roman\", serif;\n}\n@media (prefers-color-scheme: dark){\n  :root:not([data-theme=\"light\"]){\n    --bg:#0E131A; --surface:#18202B; --surface-2:#1F2935; --ink:#E8EDF3; --muted:#93A1B2; --line:#2A3542; --ucl:#8FA8FF;\n  }\n}\n:root[data-theme=\"dark\"]{\n  --bg:#0E131A; --surface:#18202B; --surface-2:#1F2935; --ink:#E8EDF3; --muted:#93A1B2; --line:#2A3542; --ucl:#8FA8FF;\n}\n*{box-sizing:border-box}\nhtml,body{margin:0}\nbody{background:var(--bg);color:var(--ink);font-family:var(--ui);font-size:15px;line-height:1.45;-webkit-font-smoothing:antialiased}\na{color:inherit;text-decoration:none}\nbutton{font:inherit;color:inherit}\nimg,svg{max-width:100%}\n\n.top{max-width:1480px;margin:0 auto;padding:22px 18px 8px;display:flex;align-items:flex-end;justify-content:space-between;gap:12px;flex-wrap:wrap}\n.top h1{margin:0;font-size:clamp(24px,4vw,34px);font-weight:600;letter-spacing:-.02em}\n.top p{margin:2px 0 0;color:var(--muted)}\n.btn{display:inline-flex;align-items:center;gap:8px;border:1px solid var(--line);background:var(--surface);padding:9px 14px;border-radius:999px;cursor:pointer;font-weight:500}\n.btn:hover{border-color:var(--muted)}\n.btn:focus-visible,.icon-btn:focus-visible,a:focus-visible{outline:2px solid #3B82F6;outline-offset:2px}\n.icon-btn{border:0;background:transparent;cursor:pointer;padding:6px;border-radius:8px;color:var(--muted);display:inline-flex}\n.icon-btn:hover{background:var(--surface-2)}\n\n.grid{max-width:1480px;margin:0 auto;padding:calc(env(safe-area-inset-top) + 58px) 18px 40px;display:grid;gap:16px;grid-template-columns:1fr}\n@media (min-width:760px){\n  .grid{grid-template-columns:repeat(2,minmax(0,1fr));\n    grid-template-areas:\"mundo pais\" \"marca navarra\" \"tiempo deportes\" \"btc plan\"}\n}\n@media (min-width:1240px){\n  .grid{grid-template-columns:repeat(5,minmax(0,1fr));\n    grid-template-areas:\"mundo pais marca tiempo deportes\" \"navarra btc plan tiempo deportes\";align-items:stretch}\n}\n#c-pais{grid-area:pais}#c-mundo{grid-area:mundo}#c-marca{grid-area:marca}#c-navarra{grid-area:navarra}#c-tiempo{grid-area:tiempo}#c-deportes{grid-area:deportes}#c-btc{grid-area:btc}#c-plan{grid-area:plan}\n@media (max-width:759px){body:not(.mini) .grid>*{grid-area:auto!important}}\n\n.lnk,.lnk:hover{color:inherit;text-decoration:none}\n.lnk{cursor:pointer;display:block}\n.match.lnk:hover,.day.lnk:hover,.tenis-row.lnk:hover{background:color-mix(in srgb,var(--ink) 4%,transparent)}\n.chart.lnk:hover,.radar.lnk:hover{filter:brightness(1.03)}\n.card{background:var(--surface);border:1px solid var(--line);border-radius:22px;padding:16px;display:flex;flex-direction:column;min-width:0}\n.card-head{display:flex;align-items:center;gap:10px;margin-bottom:12px}\n.card-head .ico{width:34px;height:34px;border-radius:10px;display:grid;place-items:center;flex:none;color:#fff}\n.card-head h2{margin:0;font-size:16px;font-weight:600;letter-spacing:-.01em}\n.card-head small{display:block;color:var(--muted);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}\n.card-head .grow{flex:1;min-width:0}\n.err{padding:14px;border-radius:14px;background:var(--surface-2);color:var(--muted);font-size:14px}\n.err b{color:var(--ink);display:block;margin-bottom:2px}\n.weather .err{background:rgba(255,255,255,.16);color:rgba(255,255,255,.9)}.weather .err b{color:#fff}\n\n.sk{background:linear-gradient(90deg,var(--surface-2) 25%,var(--line) 50%,var(--surface-2) 75%);background-size:200% 100%;animation:sh 1.3s infinite linear;border-radius:8px}\n@keyframes sh{to{background-position:-200% 0}}\n@media (prefers-reduced-motion:reduce){.sk{animation:none}.live-dot{animation:none!important}}\n\n/* ---------- Newspapers ---------- */\n.phone{border-radius:26px;overflow:hidden;background:#fff;color:#121212;border:6px solid #1c1f24;box-shadow:0 1px 0 var(--line);flex:1;display:flex;flex-direction:column;max-height:720px}\n.phone .status{display:flex;justify-content:space-between;align-items:center;padding:6px 16px 4px;font-size:12px;font-weight:600}\n.phone .status span:last-child{display:flex;gap:5px;align-items:center}\n.site-head{display:grid;grid-template-columns:32px 1fr 32px;align-items:center;padding:6px 10px 8px}\n.site-head .mast{display:block;color:inherit;text-align:center;font-family:var(--serif);font-weight:700;font-size:26px;letter-spacing:-.01em;line-height:1}\n.site-nav{display:flex;gap:16px;overflow-x:auto;padding:8px 14px;font-size:13px;font-weight:600;white-space:nowrap;scrollbar-width:none}\n.site-nav::-webkit-scrollbar{display:none}\n.site-body{overflow-y:auto;padding:4px 14px 14px;flex:1}\n.dateline{font-size:11px;color:#6b6b6b;padding:8px 0;border-bottom:1px solid #e6e6e6;margin-bottom:10px}\n.kicker{font-size:11px;font-weight:700;margin-bottom:3px}\n.lead h3{font-family:var(--serif);font-size:24px;line-height:1.12;margin:0 0 6px;font-weight:700;letter-spacing:-.01em}\n.lead p{margin:0 0 12px;font-family:var(--serif);font-size:15px;color:#3d3d3d;line-height:1.35}\n.lead-visual{height:120px;border-radius:4px;margin-bottom:10px;position:relative;overflow:hidden}\n.story{padding:11px 0;border-top:1px solid #e9e9e9}\n.story h4{margin:0;font-family:var(--serif);font-size:17px;line-height:1.2;font-weight:600}\n\n.pais .site-head{border-bottom:1px solid #e3e3e3}\n.pais .site-nav{border-bottom:1px solid #e3e3e3;color:#222}\n.pais .kicker{color:#0068b5}\n.pais .lead-visual{background:linear-gradient(135deg,#dfe6ea,#b9c6ce)}\n.mundo .site-head{background:#fff;color:#111;border-bottom:1px solid #e3e3e3}\n.mundo .site-head .mast{font-family:var(--serif);font-weight:700;font-size:24px;letter-spacing:-.01em;color:#111;display:flex;align-items:center;justify-content:center;gap:1px;line-height:1}\n.mundo .site-head .mast i{width:19px;height:19px;border-radius:50%;background:#1B4FA0;position:relative;display:inline-block;margin:0 1px;overflow:hidden;flex:none}\n.mundo .site-head .mast i::before{content:\"\";position:absolute;inset:0;background:\n  repeating-linear-gradient(to bottom, transparent 0 3px, rgba(255,255,255,.85) 3px 3.8px);}\n.mundo .site-head .mast i::after{content:\"\";position:absolute;top:0;bottom:0;left:50%;width:1px;margin-left:-.5px;background:rgba(255,255,255,.85);\n  box-shadow:-5px 0 0 rgba(255,255,255,.55), 5px 0 0 rgba(255,255,255,.55)}\n.mundo .site-nav{background:#fff;color:#111;font-weight:700;border-bottom:1px solid #e3e3e3}\n.mundo .kicker{color:#1F6FC5}\n.mundo .lead-visual{background:linear-gradient(135deg,#dbe6f3,#a9c1de)}\n.lead-visual svg{position:absolute;inset:0;margin:auto;opacity:.5}\n.lead-visual img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block}\n.story.has-img{display:grid;grid-template-columns:1fr 84px;gap:10px;align-items:start}\n.story .thumb{width:84px;height:60px;border-radius:3px;object-fit:cover;background:#e8ecef;display:block}\n.gp-flag img{width:24px;height:16px;border-radius:3px;object-fit:cover;display:block;box-shadow:0 0 0 1px rgba(0,0,0,.12)}\n@media (min-width:1240px){\n  body:not(.mini){overflow:hidden}\n  body:not(.mini) .grid{height:100vh;grid-template-rows:minmax(0,1.15fr) minmax(0,1fr);padding:10px 14px}\n  body:not(.mini) .card{overflow:hidden}\n  body:not(.mini) .v-full.fx{overflow:hidden}\n  body:not(.mini) #c-tiempo .v-full.fx,body:not(.mini) #c-deportes .v-full,body:not(.mini) #c-deportes,body:not(.mini) #c-btc .v-full.fx,body:not(.mini) #c-plan .v-full.fx{overflow:auto;scrollbar-width:thin}\n  body:not(.mini) #c-mundo .phone,body:not(.mini) #c-pais .phone,body:not(.mini) #c-navarra .phone{min-height:0}\n  body:not(.mini) .foot{display:none}\n  .grid{gap:12px;padding-top:10px}\n  .card{padding:12px;border-radius:18px}\n  .card-head{margin-bottom:8px;gap:8px}.card-head .ico{width:28px;height:28px;border-radius:8px}.card-head h2{font-size:14px}.card-head small{font-size:11px}\n  .phone{max-height:430px;border-width:5px;border-radius:22px}\n  .phone .status{padding:4px 14px 2px;font-size:11px}\n  .site-head{padding:2px 10px 5px}.site-head .mast{font-size:21px}.mundo .site-head .mast{font-size:20px}\n  .site-nav{padding:6px 12px;font-size:12px;gap:12px}\n  .site-body{padding:2px 12px 10px}.dateline{padding:5px 0;margin-bottom:8px;font-size:10px}\n  .lead-visual{height:120px;margin-bottom:7px}\n  .lead h3{font-size:18px;margin-bottom:4px}.lead p{font-size:13px;margin-bottom:8px}\n  .story{padding:7px 0}.story h4{font-size:14px}.story.has-img{grid-template-columns:1fr 64px}.story .thumb{width:64px;height:46px}\n  .w-now{padding:0}.w-city{font-size:13px}.w-temp{font-size:42px;line-height:1.05}.w-cond{font-size:12px}.w-range{font-size:12px}\n  .glass{padding:5px 8px;margin-top:6px;border-radius:12px}.glass-title{padding-bottom:3px;margin-bottom:2px;font-size:11px}\n  .hour{font-size:13px;gap:2px}.hour svg{width:22px;height:22px}\n  .day{grid-template-columns:40px 34px 28px 1fr 28px;padding:2px 0;font-size:12px;gap:6px}.day svg{width:20px;height:20px}\n  .swell{display:grid;grid-template-columns:34px 1fr 42px 50px;padding:2px 0;font-size:12px;gap:6px;align-items:center}.swell .bar{position:relative;height:8px;border-radius:5px;background:rgba(0,0,0,.08);overflow:hidden}.swell .bar i{position:absolute;inset:0 auto 0 0;border-radius:5px;display:block}.swell .alt{font-weight:700;text-align:right}.swell .pm{text-align:right;font-weight:600}\n  .w-stats{margin-top:6px;gap:6px}.w-stats div{padding:4px 7px;font-size:10px;border-radius:11px}.w-stats b{font-size:13px}\n.trend{display:none}\n  .big-num{font-size:23px}.chips{margin-top:4px;gap:5px}.chips .chip{font-size:10.5px;padding:2px 7px;gap:2px}.chart{margin:6px 0 2px}.chart svg{height:66px}\n  .holding{margin-top:6px;padding:6px 9px}.holding b{font-size:14px}\n  .cartera{margin-top:7px;padding:7px 9px}.cartera-top b{font-size:16px}\n  .kv{margin-top:8px;gap:6px}.kv div{padding:5px 8px}.kv b{font-size:13px}.fund-name{font-size:12px;margin:-2px 0 4px}\n  .sport{margin-bottom:8px;border-radius:14px}.sport-head{padding:6px 10px;font-size:13px}\n  .match{padding:6px 10px;gap:6px}.team{font-size:12.5px}.team svg{width:20px;height:24px}.team .crest{width:20px!important;height:20px!important}.score{min-width:76px}.score b{font-size:16px}.score .when{font-size:11.5px}.score small{font-size:10px;line-height:1.2;white-space:normal}\n  .nomatch{padding:7px 10px;font-size:12px}\n  .gp{padding:8px 10px}.gp-top{margin-bottom:5px}.gp-name{font-size:14px}.gp-times{gap:6px}.gp-times div{padding:4px 8px}.gp-times b{font-size:12px}\n  #sp-futbol{margin-bottom:8px!important}\n  .foot{padding-bottom:14px}\n}\n\n/* ---------- Weather ---------- */\n.weather{border:0;color:#fff;background:linear-gradient(170deg,#2F7ED8,#76B7EE);position:relative;overflow:hidden}\n.weather .card-head small{color:rgba(255,255,255,.8)}\n.weather .icon-btn{color:#fff}\n.weather .icon-btn:hover{background:rgba(255,255,255,.15)}\n.w-now{text-align:center;padding:0 0 4px}\n.w-city{font-size:13px;font-weight:500}\n.w-temp{font-size:46px;font-weight:200;line-height:1;margin:0;letter-spacing:-.03em}\n.w-cond{font-size:13px;font-weight:500}\n.w-range{font-size:12px;opacity:.95}\n.w-range b{font-weight:700}\n.t-max{color:#FFC4B0}\n.t-min{color:#BDE6FF}\n.glass{background:rgba(255,255,255,.14);border:1px solid rgba(255,255,255,.18);border-radius:14px;padding:7px 10px;margin-top:7px;backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px)}\n.glass-title{font-size:11px;opacity:.8;display:flex;gap:6px;align-items:center;padding-bottom:4px;border-bottom:1px solid rgba(255,255,255,.18);margin-bottom:4px}\n.hours{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none}\n.hours::-webkit-scrollbar{display:none}\n.hour{flex:1 0 46px;text-align:center;font-size:12px;font-weight:500;display:flex;flex-direction:column;align-items:center;gap:2px;padding:1px 0}\n.hour small{font-size:11px;opacity:.85;font-weight:500}\n.day{display:grid;grid-template-columns:40px 36px 30px 1fr 30px;align-items:center;gap:6px;padding:4px 0;border-top:1px solid rgba(255,255,255,.14);font-size:13px;font-weight:500}\n.day:first-of-type{border-top:0}\n.day .pop{font-size:11px;color:#BDE6FF;text-align:center;line-height:1;display:flex;flex-direction:column;align-items:center}\n.day .lo{opacity:.7;text-align:right}\n.bar{height:5px;border-radius:5px;background:rgba(0,0,0,.18);position:relative}\n.bar i{position:absolute;top:0;bottom:0;border-radius:5px;background:linear-gradient(90deg,#7FD3FF,#9BE08A,#FFC95A,#FF9046)}\n.radar{position:relative;height:150px;border-radius:12px;overflow:hidden;background:#20303f;margin-top:2px}\n.radar img{position:absolute;width:256px;height:256px;max-width:none}   /* la posición ya apunta a la esquina superior izquierda de cada tesela */\n.radar .rad{opacity:.85}\n.radar .map{filter:saturate(.75) contrast(1.05)}\n.radar .pin{position:absolute;left:50%;top:50%;width:9px;height:9px;margin:-4.5px 0 0 -4.5px;border-radius:50%;background:#fff;border:2px solid #E0443A;box-shadow:0 0 0 2px rgba(0,0,0,.25)}\n.radar .lbl{position:absolute;left:50%;top:50%;transform:translate(9px,-20px);font-size:11px;font-weight:700;color:#fff;text-shadow:0 1px 3px rgba(0,0,0,.7)}\n.radar-leyenda{display:flex;align-items:center;gap:5px;font-size:9.5px;margin-top:5px;opacity:.95}\n.radar-leyenda i{flex:1;height:6px;border-radius:3px;background:linear-gradient(90deg,#1fa11f,#8fd400,#ffd200,#ff8c00,#e8232a,#b31ab3)}\n.radar-leyenda em{display:none}\n.radar-pie{font-size:9.5px;opacity:.7;margin-top:3px}\n@media (min-width:1240px){ .radar{height:120px} }\n.w-stats{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-top:7px}\n.w-stats div{background:rgba(255,255,255,.14);border-radius:12px;padding:6px 8px;font-size:11px;opacity:.95}\n.w-stats b{display:block;font-size:14px;font-weight:500}\n.swell{display:grid;grid-template-columns:34px 1fr 46px 50px;align-items:center;gap:6px;padding:3px 0;border-top:1px solid rgba(255,255,255,.14);font-size:12px;font-weight:500}\n.swell:first-of-type{border-top:0}\n.swell .bar{position:relative;height:9px;border-radius:5px;background:rgba(255,255,255,.2);overflow:hidden}\n.swell .bar i{position:absolute;inset:0 auto 0 0;border-radius:5px;display:block;transition:width .3s}\n.swell .alt{font-weight:700;text-align:right;text-shadow:0 1px 2px rgba(0,0,0,.25)}\n.swell .pm{text-align:right;opacity:.85}\n.rmodal{position:fixed;inset:0;z-index:60;display:flex;align-items:center;justify-content:center;background:rgba(10,14,20,.68);backdrop-filter:blur(2px)}\n.rmodal[hidden]{display:none}\n.rmodal-panel{width:90vw;height:90vh;max-width:1400px;background:var(--surface);border-radius:20px;overflow:hidden;display:flex;flex-direction:column;box-shadow:0 20px 60px rgba(0,0,0,.45)}\n.rmodal-head{display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:1px solid var(--line);flex:none}\n.rmodal-head h2{margin:0;font-size:16px;font-weight:600}\n.rmodal-close{appearance:none;border:0;background:var(--surface-2);color:var(--ink);width:32px;height:32px;border-radius:50%;cursor:pointer;font-size:16px;line-height:1;display:flex;align-items:center;justify-content:center}\n.rmodal-body{flex:1;min-height:0;display:flex}\n.rmap-wrap{flex:1 1 60%;min-width:0;display:flex;position:relative;background:#20303f}\n.rmap{flex:1;min-height:0;position:relative;overflow:hidden;cursor:grab;touch-action:none}\n.rlayer{position:absolute;inset:0;transform-origin:50% 50%}\n.rlayer img{position:absolute;width:256px;height:256px;max-width:none}\n#rLayerRadar img{opacity:.85}\n#rLayerBase img{filter:saturate(.75) contrast(1.05)}\n.rpin{position:absolute;width:16px;height:16px;margin:-14px 0 0 -8px;border-radius:50% 50% 50% 0;background:#E0443A;border:2px solid #fff;transform:rotate(-45deg);box-shadow:0 2px 6px rgba(0,0,0,.4);z-index:1;pointer-events:none}\n.rmap-hint{position:absolute;left:10px;top:10px;background:rgba(0,0,0,.55);color:#fff;font-size:11px;padding:5px 9px;border-radius:8px;pointer-events:none}\n.rmap-zoom{position:absolute;right:10px;top:10px;z-index:2;display:flex;flex-direction:column;border-radius:10px;overflow:hidden;box-shadow:0 4px 14px rgba(0,0,0,.35)}\n.rmap-zbtn{appearance:none;border:0;width:32px;height:32px;background:rgba(16,20,28,.8);color:#fff;font-size:18px;line-height:1;cursor:pointer;display:flex;align-items:center;justify-content:center}\n.rmap-zbtn+.rmap-zbtn{border-top:1px solid rgba(255,255,255,.15)}\n.rmap-zbtn:active{background:rgba(16,20,28,.95)}\n.rmap.dragging{cursor:grabbing}\n.rbar{position:absolute;left:50%;bottom:16px;transform:translateX(-50%);z-index:2;display:flex;align-items:center;gap:12px;max-width:calc(100% - 24px);background:rgba(16,20,28,.84);backdrop-filter:blur(8px);border-radius:999px;padding:10px 20px 10px 10px;box-shadow:0 10px 30px rgba(0,0,0,.4)}\n.rbar-play{appearance:none;border:0;background:#fff;color:#141c26;width:38px;height:38px;border-radius:50%;flex:none;cursor:pointer;display:flex;align-items:center;justify-content:center;font-size:13px}\n.rbar-lbl{flex:none;font-size:13px;color:#fff;white-space:nowrap;min-width:96px}\n.rbar-slider{-webkit-appearance:none;appearance:none;width:250px;max-width:40vw;height:7px;border-radius:4px;outline:0;cursor:pointer;background:rgba(255,255,255,.28);touch-action:pan-x}\n.rbar-slider::-webkit-slider-runnable-track{height:4px;border-radius:3px;background:transparent}\n.rbar-slider::-webkit-slider-thumb{-webkit-appearance:none;width:20px;height:20px;margin-top:-6.5px;border-radius:50%;background:#fff;box-shadow:0 0 0 3px rgba(47,126,216,.6);cursor:pointer}\n.rbar-slider::-moz-range-track{height:4px;border-radius:3px;background:transparent}\n.rbar-slider::-moz-range-thumb{width:20px;height:20px;border:0;border-radius:50%;background:#fff;box-shadow:0 0 0 3px rgba(47,126,216,.6);cursor:pointer}\n.rside{flex:0 0 280px;max-width:320px;padding:16px;overflow-y:auto;border-left:1px solid var(--line)}\n.rside h3{margin:0 0 10px;font-size:15px}\n.rside .ricon{display:flex;align-items:center;gap:8px;margin-bottom:14px}\n.rside .ricon b{font-size:24px;font-weight:600}\n.rside .ricon small{display:block;color:var(--muted);font-size:11px;margin-top:2px}\n.rloading{color:var(--muted);font-size:12px}\n.rstats{display:grid;grid-template-columns:1fr 1fr;gap:8px}\n.rstats div{background:var(--surface-2);border-radius:12px;padding:9px 10px}\n.rstats b{display:block;font-size:17px;font-weight:600}\n.rstats small{font-size:11px;color:var(--muted)}\n@media (max-width:760px){\n  .rmodal-panel{width:96vw;height:94vh;border-radius:14px}\n  .rmodal-body{flex-direction:column}\n  .rmap-wrap{flex:1 1 52%}\n  .rside{flex:1 1 auto;max-width:none;border-left:0;border-top:1px solid var(--line)}\n}\n\n\n/* ---------- Charts / finance ---------- */\n.big-num{font-size:34px;font-weight:600;letter-spacing:-.02em;line-height:1.1}\n.trend{font-size:12.5px;color:var(--muted);margin-top:4px}\n.chips{display:flex;gap:6px;flex-wrap:wrap;margin-top:5px}\n.chip{display:inline-flex;align-items:center;gap:4px;font-size:13px;font-weight:600;padding:3px 9px;border-radius:999px}\n.chip.up{color:var(--up);background:color-mix(in srgb,var(--up) 14%,transparent)}\n.chip.down{color:var(--down);background:color-mix(in srgb,var(--down) 14%,transparent)}\n.chart{margin:12px 0 4px;position:relative}\n.chart svg{display:block;width:100%;height:130px}\n.xlabels{display:flex;justify-content:space-between;font-size:11px;color:var(--muted)}\n.kv{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:12px}\n.kv div{background:var(--surface-2);border-radius:12px;padding:8px 10px;font-size:12px;color:var(--muted)}\n.kv b{display:block;color:var(--ink);font-size:15px;font-weight:600}\n.fund-name{font-size:13px;color:var(--muted);margin:-4px 0 8px}\n\n/* ---------- Sports ---------- */\n.sport{border-radius:16px;overflow:hidden;border:1px solid var(--line);margin-bottom:12px}\n.sport:last-child{margin-bottom:0}\n.sport-head{display:flex;align-items:center;gap:8px;padding:9px 12px;color:#fff;font-weight:600;font-size:14px}\n.sport-head small{margin-left:auto;font-weight:500;opacity:.85;font-size:12px}\n.liga .sport-head{background:linear-gradient(90deg,#FF4B44,#FF7A45)}\n.esp .sport-head{background:linear-gradient(90deg,#AA151B,#C8102E 55%,#C79200)}\n.ucl .sport-head{background:linear-gradient(90deg,#0B1F5C,#1D3E9E)}\n.f1 .sport-head{background:#15151E;border-bottom:3px solid var(--f1)}\n.match{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:8px;padding:10px 12px;border-top:1px solid var(--line)}\n.match:first-of-type{border-top:0}\n.team{display:flex;align-items:center;gap:8px;min-width:0;font-size:14px;font-weight:500}\n.team span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\n.team.away{flex-direction:row-reverse;text-align:right}\n.team.fav span{font-weight:700}\n.score{text-align:center;min-width:74px}\n.score b{font-size:20px;font-weight:700;letter-spacing:.02em;display:block;line-height:1.1}\n.score small{font-size:11px;color:var(--muted);display:block}\n.score .when{font-size:13px;font-weight:600;line-height:1.2}\n.live-dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--down);margin-right:4px;animation:pulse 1.2s infinite}\n@keyframes pulse{50%{opacity:.3}}\n.nomatch{padding:10px 12px;font-size:13px;color:var(--muted);border-top:1px solid var(--line)}\n.tenis .sport-head{background:linear-gradient(90deg,#C8A200,#96B93B)}\n.tenis-row{display:flex;align-items:center;gap:10px;padding:10px 12px}\n.tenis-av{width:28px;height:28px;border-radius:50%;background:linear-gradient(135deg,#C8A200,#96B93B);color:#fff;font-size:11px;font-weight:800;display:grid;place-items:center;flex:none}\n.tenis-main{font-size:14px;font-weight:600;line-height:1.2}\n.tenis-sub{font-size:12px;color:var(--muted)}\n.holding{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:8px;margin-bottom:2px;padding:8px 10px;border-radius:12px;background:color-mix(in srgb,var(--btc) 12%,transparent);font-size:12px;color:var(--muted)}\n.holding b{font-size:16px;color:var(--ink)}\n.m-fin .m-hold{font-size:11px;color:var(--muted);margin-top:1px}\n.m-fin .m-hold b{font-size:12px;color:var(--ink);font-weight:700}\n.m-fin .m-hold b.up-t{color:var(--up)}.m-fin .m-hold b.down-t{color:var(--down)}\n.cartera{margin-top:8px;margin-bottom:2px;border-radius:12px;padding:9px 11px;background:color-mix(in srgb,var(--indexa) 10%,transparent)}\n.cartera-top{display:flex;justify-content:space-between;align-items:baseline;gap:10px;font-size:11.5px;color:var(--muted)}\n.cartera-top b{font-size:18px;color:var(--ink)}\n.cartera-row{display:flex;justify-content:space-between;align-items:baseline;gap:10px;font-size:11.5px;color:var(--muted);margin-top:3px}\n.cartera-row b{font-size:13px}\n.gp{padding:12px;border-top:1px solid var(--line)}\n.gp:first-of-type{border-top:0}\n.gp-top{display:flex;align-items:flex-start;gap:8px;margin-bottom:8px}\n.gp-info{flex:1;min-width:0}\n.gp-flag{font-size:17px;line-height:1.2;flex:none}\n.gp-name{font-weight:700;font-size:15px;line-height:1.25}\n.gp-place{font-size:11.5px;color:var(--muted);line-height:1.25;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}\n.gp-tag{display:inline-block;font-size:10.5px;font-weight:700;padding:1px 7px;border-radius:999px;background:color-mix(in srgb,var(--f1) 14%,transparent);color:var(--f1);white-space:nowrap;vertical-align:middle}\n.gp-times{display:grid;grid-template-columns:1fr 1fr;gap:8px}\n.gp-times div{background:var(--surface-2);border-radius:10px;padding:7px 10px;font-size:11px;color:var(--muted)}\n.gp-times b{display:block;color:var(--ink);font-size:13px;font-weight:600;text-transform:capitalize}\n.gp-times i{display:block;font-style:normal;font-size:11px;color:var(--muted);margin-top:1px}\n.podio{padding:0 12px 10px}\n.podio-row{display:grid;grid-template-columns:20px 1fr auto;gap:8px;align-items:center;font-size:12.5px;padding:3px 0;border-top:1px solid var(--line)}\n.podio-row:first-child{border-top:0}\n.podio-pos{font-weight:800;text-align:center;border-radius:5px;font-size:11px;padding:1px 0}\n.podio-row small{color:var(--muted);font-size:11px}\n.podio-row.alo .podio-pos{background:color-mix(in srgb,#0B3D91 18%,transparent);color:#0B3D91}\n.p1{background:#FFD23F;color:#5a4500}.p2{background:#D8DEE6;color:#3a4350}.p3{background:#E3A86B;color:#4a2f13}\n\n/* ---------- Floating controls ---------- */\n.fab-bar{position:fixed;top:calc(env(safe-area-inset-top) + 8px);right:10px;z-index:50;display:flex;gap:8px}\n.fab{width:40px;height:40px;z-index:60;box-shadow:0 6px 18px rgba(10,18,30,.22);border-radius:50%;border:1px solid var(--line);background:color-mix(in srgb,var(--surface) 82%,transparent);\n  -webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);display:grid;place-items:center;cursor:pointer;color:var(--ink);box-shadow:0 4px 14px rgba(15,25,40,.14)}\n.fab:hover{border-color:var(--muted)}\n.fab:focus-visible{outline:2px solid #3B82F6;outline-offset:2px}\n.fab{position:relative}\n.fab .ring{position:absolute;inset:-1px;width:calc(100% + 2px);height:calc(100% + 2px);transform:rotate(-90deg);pointer-events:none}\n.fab .ring circle{fill:none;stroke-width:2.5;stroke:#12A150;stroke-linecap:round;stroke-dasharray:113.1;stroke-dashoffset:113.1;transition:stroke-dashoffset .25s linear}\n.fab.spin .ring{display:none}\n@media (min-width:760px){#modeBtn{display:none}}\n.fab.spin>svg:not(.ring){animation:spin .9s linear infinite}\n@keyframes spin{to{transform:rotate(360deg)}}\n@media (prefers-reduced-motion:reduce){.fab.spin svg{animation:none}}\n@media (max-width:759px){ .foot{display:none} }\n.paper-card{padding:10px}\n.marca .status{background:#fff;color:#111}\n.mundo .status{background:#fff;color:#111}\n.marca .site-head{background:#fff;color:#111}\n.marca .site-head .mast{font-family:Impact,\"Haettenschweiler\",\"Arial Narrow\",var(--ui);font-style:italic;font-weight:900;letter-spacing:.01em;font-size:23px;color:#E4002B;-webkit-text-stroke:.4px #E4002B;white-space:nowrap;text-transform:uppercase;line-height:1}\n.marca .site-nav{background:#E4002B;color:#fff;font-weight:700}\n.marca .kicker{color:#D9001B}\n.navarra .status{background:#fff;color:#111}\n.navarra .site-head{background:#fff;color:#111;border-bottom:5px solid #1F6FB2}\n.navarra .site-head .mast{font-family:var(--serif);font-weight:700;font-size:17px;white-space:nowrap;letter-spacing:.01em;color:#111;text-transform:uppercase}\n.navarra .site-nav{background:#fff;color:#111;font-weight:700;text-transform:uppercase;font-size:11px;letter-spacing:.02em;border-bottom:1px solid #e3e3e3}\n.navarra .kicker{color:#8A6A3B}\n.navarra .lead-visual{background:linear-gradient(135deg,#e7dcdc,#c5aeb0)}\n.m-paper.navarra .m-mast{background:#1F6FB2;color:#fff;font-family:var(--serif);font-weight:700}\n.marca .lead-visual{background:linear-gradient(135deg,#f3dede,#e2b4b8)}\n@media (min-width:1240px){\n  #c-mundo .phone,#c-pais .phone{max-height:none;height:0;flex:1 1 auto;min-height:380px}\n  #c-navarra .phone{max-height:none;height:0;flex:1 1 auto;min-height:220px}\n  .match{grid-template-columns:1fr auto;grid-template-areas:\"home score\" \"away score\";row-gap:3px}\n  .match>.team:first-child{grid-area:home}.match>.score{grid-area:score}\n  .match>.team.away{grid-area:away;flex-direction:row;text-align:left}\n  .f1 .sport-head small{display:none}\n  #c-marca .phone{max-height:none}\n  .paper-card{padding:8px}\n}\n\n/* ---------- Mini view ---------- */\n.v-mini{display:none}\n.fx{display:flex;flex-direction:column;flex:1;min-height:0}\nbody.mini .v-full,body.mini .card-head,body.mini .foot{display:none!important}\nbody.mini .v-mini{display:flex;flex-direction:column;min-height:0;flex:1}\n\nbody.mini .grid{--top:calc(env(safe-area-inset-top) + 54px);max-width:none;padding:var(--top) 8px calc(env(safe-area-inset-bottom) + 10px);gap:6px;\n  grid-template-columns:1fr 1fr;\n  grid-template-areas:\"mundo pais\" \"marca navarra\" \"tiempo tiempo\" \"btc plan\" \"deportes deportes\";\n  grid-template-rows:repeat(2, calc((100dvh - var(--top) - 26px)/2)) auto auto auto}\nbody.mini .card{padding:7px 9px;border-radius:12px;overflow:hidden;min-height:0}\n@media (min-width:760px){\n  body.mini{overflow:auto}\n  body.mini .grid{height:auto;max-width:1480px;grid-template-columns:repeat(4,minmax(0,1fr));grid-template-areas:\"mundo pais marca navarra\" \"tiempo btc plan deportes\";\n    grid-template-rows:auto auto;gap:10px;padding:10px 14px 18px;overflow:visible;align-items:stretch}\n  body.mini #c-navarra{padding-right:6px}\n  body.mini #c-navarra .m-shot{margin-top:0}\n  body.mini .card{padding:10px 12px;border-radius:14px}\n}\n.m-shot{display:none}\nbody.mini .m-shot{display:block;overflow:hidden;flex:1 1 auto;min-height:0;border-radius:10px}\nbody.mini .m-list{display:none}\nbody.mini .paper-card{padding:4px}\n.shot-in{width:390px;transform-origin:top left;transform:scale(var(--s,0.45))}\n@supports (zoom:0.5){ .shot-in{transform:none;zoom:var(--s,0.45)} }\n.m-shot{contain:paint}\n.m-shot .phone{max-height:none;border-width:4px;border-radius:18px}\n.m-shot .site-body{overflow:hidden}\n@media (min-width:760px){\n  body.mini .m-shot{height:clamp(320px,50vh,600px);flex:none}\n  body.mini .paper-card{padding:6px}\n}\n.m-mast u{text-decoration:none}\n.m-mast i{display:none}\n.m-paper .m-mast{display:inline-block;font-size:11px;font-weight:800;padding:1px 7px;border-radius:5px;margin-bottom:3px;letter-spacing:.01em}\n.m-paper.mundo .m-mast{background:#0E3A6E;color:#fff}\n.m-paper.pais .m-mast{background:#111;color:#fff;font-family:var(--serif);font-weight:700}\n.m-paper.marca .m-mast{background:#D9001B;color:#fff;font-style:italic}\n.m-paper ul{list-style:none;margin:0;padding:0}\n.m-paper li{font-size:12.5px;line-height:1.3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:1px 0}\n.m-paper li:first-child{font-weight:600}\n.m-paper li:nth-child(n+4){display:none}\n@media (min-width:760px){\n  .m-paper li{white-space:normal;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;padding:4px 0;border-top:1px solid var(--line);font-size:13px}\n  .m-paper li:first-child{border-top:0}\n  .m-paper li:nth-child(n+4){display:-webkit-box}\n  .m-paper li:nth-child(n+6){display:none}\n}\n.m-w-now{display:flex;align-items:center;gap:8px}\n.m-w-now b{font-size:30px;font-weight:300;line-height:1;letter-spacing:-.03em}\n.m-w-now span{display:block;font-size:13px;font-weight:600;line-height:1.2}\n.m-w-now small{display:block;font-size:11px;opacity:.85}\n.m-days{display:grid;grid-template-columns:repeat(8,1fr);gap:2px;margin-top:5px;text-align:center}\n.m-days div{display:flex;flex-direction:column;align-items:center;font-size:11px;line-height:1.15}\n.m-days small{font-size:10px;opacity:.85;text-transform:capitalize}\n.m-days em{font-style:normal;opacity:.7;font-size:10px}\n.m-fin .m-lbl{font-size:11px;color:var(--muted);font-weight:600;display:flex;align-items:center;gap:5px}\n.m-fin .m-lbl i{width:14px;height:14px;border-radius:4px;display:inline-block}\n.m-fin b{display:block;font-size:17px;font-weight:700;letter-spacing:-.01em;line-height:1.2}\n.m-fin .chips{margin-top:3px;gap:4px}\n.m-fin .chip{font-size:10.5px;padding:1px 6px}\n.m-fin .spark svg{display:block;width:100%;height:26px;margin-top:3px}\nbody.mini #c-deportes{background:transparent;border:0;padding:0;overflow:visible}\nbody.mini #c-deportes .m-group{margin-bottom:8px;border-radius:14px;box-shadow:0 1px 3px rgba(15,25,40,.07)}\nbody.mini #c-deportes .m-ghead{padding:6px 10px;font-size:11.5px}\nbody.mini #c-deportes .m-gbody{padding:4px 10px 7px}\nbody.mini #sp-futbol,body.mini #sp-tenis{margin-bottom:8px!important}\n.m-group{border:1px solid var(--line);border-radius:12px;overflow:hidden;margin-bottom:7px;background:var(--surface)}\n.m-group:last-child{margin-bottom:0}\n.m-ghead{display:flex;align-items:center;gap:6px;padding:4px 9px;color:#fff;font-size:11px;font-weight:700;letter-spacing:.02em}\n.m-ghead small{margin-left:auto;font-weight:500;opacity:.85;font-size:10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:45%}\n.m-ghead svg{width:12px;height:12px;flex:none}\n.m-gbody{padding:3px 9px 5px}\n.m-group.liga .m-ghead{background:linear-gradient(90deg,#FF4B44,#FF7A45)}\n.m-group.ucl .m-ghead{background:linear-gradient(90deg,#0B1F5C,#1D3E9E)}\n.m-group.esp .m-ghead{background:linear-gradient(90deg,#AA151B,#C8102E 55%,#C79200)}\n.m-group.tenis .m-ghead{background:linear-gradient(90deg,#C8A200,#96B93B)}\n.m-group.f1 .m-ghead{background:#15151E;border-bottom:2px solid var(--f1)}\n.m-group .m-match:first-of-type{border-top:0}\n.m-sec{font-size:10.5px;font-weight:800;letter-spacing:.04em;text-transform:uppercase;margin:3px 0 1px;display:flex;align-items:center;gap:5px}\n.m-sec:first-child{margin-top:0}\n.m-sec svg{width:12px;height:12px}\n.m-sec.liga{color:#FF4B44}.m-sec.ucl{color:var(--ucl)}.m-sec.f1{color:var(--f1)}\n.m-sec.tenis{color:#C8A200}\n.m-sec.esp{color:#C8102E}\n.m-match{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);grid-template-areas:\"home info\" \"away info\";align-items:center;column-gap:8px;row-gap:1px;font-size:12px;padding:3px 0;border-top:1px solid var(--line)}\n.m-match:first-of-type{border-top:0}\n.m-match>.t:first-child{grid-area:home}\n.m-match>.t.away{grid-area:away}\n.m-match>b{grid-area:info;align-self:center;justify-self:start}\n.m-match .t{display:flex;align-items:center;gap:4px;min-width:0}\n.m-match .t span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}\n.m-match .t.away{flex-direction:row;text-align:left}\n.m-match svg,.m-match .crest{width:15px;height:15px;flex:none}\n.crest{object-fit:contain;flex:none}\n.m-match b{font-size:12.5px;text-align:left;min-width:0;white-space:nowrap;line-height:1.15}\n.m-match b.pre{font-weight:600;color:var(--muted)}\n.m-match b i{display:block;font-style:normal;font-size:10px;opacity:.8;font-weight:500;text-align:left}\n.m-gp{display:flex;align-items:center;gap:6px;font-size:12px;padding:1px 0;min-width:0}\n.m-gp img{width:18px;height:12px;border-radius:2px;object-fit:cover;flex:none}\n.m-gp span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}\n.m-gp span b{font-weight:600}\n.m-gp small{display:block;font-size:11px;color:var(--muted);overflow:hidden;text-overflow:ellipsis}\n.m-none{font-size:11.5px;color:var(--muted);padding:1px 0}\n@media (max-width:759px){\n  .m-paper .m-mast{float:left;margin:1px 6px 0 0;font-size:10px;padding:0 5px}\n  .m-paper li:nth-child(2){clear:left}\n  body.mini .m-paper li:nth-child(n+4){display:list-item}\n  body.mini .m-paper li:nth-child(n+8){display:none}\n  body.mini .paper-card{overflow:hidden}\n}\n@media (max-width:759px) and (max-height:760px){\n  body.mini .m-paper li:nth-child(n+6){display:none}\n  body.mini .grid{gap:5px}\n  body.mini .card{padding:5px 8px}\n  .m-days em{display:none}\n  .m-w-now b{font-size:24px}.m-w-now svg{width:26px;height:26px}\n  .m-fin b{font-size:15px}.m-fin .spark svg{height:16px}\n  .m-days{margin-top:2px}\n}\n.m-err{font-size:12px;color:var(--muted)}\n.foot{max-width:1480px;margin:0 auto;padding:0 18px 30px;color:var(--muted);font-size:12px}\n</style>\n</head>\n<body><div class=\"rmodal\" id=\"radarModal\" hidden>\n  <div class=\"rmodal-panel\">\n    <div class=\"rmodal-head\">\n      <h2>Radar de lluvia · Navarra</h2>\n      <button class=\"rmodal-close\" id=\"radarClose\" type=\"button\" aria-label=\"Cerrar\">&#10005;</button>\n    </div>\n    <div class=\"rmodal-body\">\n      <div class=\"rmap-wrap\">\n        <div class=\"rmap\" id=\"rmap\">\n          <div class=\"rlayer\" id=\"rLayerBase\"></div>\n          <div class=\"rlayer\" id=\"rLayerRadar\"></div>\n          <div class=\"rmap-hint\">Toca el mapa para mover el punto</div>\n          <div class=\"rmap-zoom\">\n            <button class=\"rmap-zbtn\" id=\"rzIn\" type=\"button\" aria-label=\"Acercar\">+</button>\n            <button class=\"rmap-zbtn\" id=\"rzOut\" type=\"button\" aria-label=\"Alejar\">&#8722;</button>\n          </div>\n          <div class=\"rbar\">\n            <button class=\"rbar-play\" id=\"rbarPlay\" type=\"button\" aria-label=\"Reproducir\">&#9654;</button>\n            <span class=\"rbar-lbl\" id=\"rbarLbl\">--:--</span>\n            <input class=\"rbar-slider\" id=\"rbarSlider\" type=\"range\" min=\"0\" max=\"0\" step=\"1\" value=\"0\">\n          </div>\n        </div>\n      </div>\n      <div class=\"rside\" id=\"rside\">\n        <h3 id=\"rsideTitle\">Pamplona</h3>\n        <div id=\"rsideBody\"><div class=\"rloading\">Cargando…</div></div>\n      </div>\n    </div>\n  </div>\n</div>\n\n\n\n<div class=\"fab-bar\">\n  <button class=\"fab\" id=\"modeBtn\" type=\"button\" aria-label=\"Cambiar a vista mini\" aria-pressed=\"false\"></button>\n  <button class=\"fab\" id=\"refreshAll\" type=\"button\" aria-label=\"Actualizar todo\">\n    <svg class=\"ring\" viewBox=\"0 0 40 40\" aria-hidden=\"true\"><circle class=\"ring-fg\" cx=\"20\" cy=\"20\" r=\"18\"/></svg>\n    <svg width=\"18\" height=\"18\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\"><path d=\"M21 12a9 9 0 1 1-2.64-6.36\"/><path d=\"M21 3v6h-6\"/></svg>\n  </button>\n</div>\n\n<main class=\"grid\">\n  <article class=\"card paper-card\" id=\"c-mundo\"></article>\n  <article class=\"card paper-card\" id=\"c-pais\"></article>\n  <article class=\"card paper-card\" id=\"c-marca\"></article>\n  <article class=\"card paper-card\" id=\"c-navarra\"></article>\n  <article class=\"card weather\" id=\"c-tiempo\"></article>\n  <article class=\"card\" id=\"c-deportes\"></article>\n  <article class=\"card\" id=\"c-btc\"></article>\n  <article class=\"card\" id=\"c-plan\"></article>\n</main>\n<p class=\"foot\">Fuentes: RSS de El Mundo, El País, Marca y SoyMotor · Open-Meteo · Kraken · Yahoo Finance · ESPN · Jolpica F1. El plan de pensiones es una estimación a partir de ETF equivalentes a la cartera de Indexa.</p>\n\n<script>/*__DATA__*/</script>\n<script>\n/* ================= Helpers ================= */\nconst $ = s => document.querySelector(s);\nconst esc = s => String(s ?? \"\").replace(/[&<>\"']/g, c => ({\"&\":\"&amp;\",\"<\":\"&lt;\",\">\":\"&gt;\",'\"':\"&quot;\",\"'\":\"&#39;\"}[c]));\nconst now = new Date();\nconst TZ = \"Europe/Madrid\";\nconst fechaLarga = now.toLocaleDateString(\"es-ES\",{weekday:\"long\",day:\"numeric\",month:\"long\",year:\"numeric\",timeZone:TZ});\nconst horaLocal = now.toLocaleTimeString(\"es-ES\",{hour:\"2-digit\",minute:\"2-digit\",timeZone:TZ});\nconst eur = (v,d=0) => new Intl.NumberFormat(\"es-ES\",{style:\"currency\",currency:\"EUR\",maximumFractionDigits:d,minimumFractionDigits:d}).format(v);\nconst pct = v => (v>0?\"+\":\"\") + Number(v).toFixed(2).replace(\".\",\",\") + \" %\";\n\nlet gid = 0;\n\nfunction fmtDT(iso, opts){\n  const d = new Date(iso);\n  if(isNaN(d)) return esc(iso || \"Por confirmar\");\n  return d.toLocaleString(\"es-ES\",Object.assign({timeZone:TZ},opts));\n}\n\nconst I = {\n  refresh:`<svg width=\"16\" height=\"16\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\"><path d=\"M21 12a9 9 0 1 1-2.64-6.36\"/><path d=\"M21 3v6h-6\"/></svg>`,\n  paper:`<svg width=\"18\" height=\"18\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M4 4h13v16H6a2 2 0 0 1-2-2z\"/><path d=\"M17 8h3v10a2 2 0 0 1-2 2\"/><path d=\"M8 8h5M8 12h5M8 16h3\"/></svg>`,\n  menu:`<svg width=\"22\" height=\"22\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\"><path d=\"M4 7h16M4 12h16M4 17h16\"/></svg>`,\n  user:`<svg width=\"22\" height=\"22\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\"><circle cx=\"12\" cy=\"8\" r=\"4\"/><path d=\"M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6\"/></svg>`,\n  battery:`<svg width=\"22\" height=\"11\" viewBox=\"0 0 24 12\"><rect x=\".5\" y=\".5\" width=\"20\" height=\"11\" rx=\"3\" fill=\"none\" stroke=\"currentColor\" opacity=\".5\"/><rect x=\"2\" y=\"2\" width=\"15\" height=\"8\" rx=\"1.5\" fill=\"currentColor\"/><rect x=\"21.5\" y=\"4\" width=\"2\" height=\"4\" rx=\"1\" fill=\"currentColor\" opacity=\".5\"/></svg>`,\n  signal:`<svg width=\"16\" height=\"11\" viewBox=\"0 0 16 11\" fill=\"currentColor\"><rect x=\"0\" y=\"7\" width=\"3\" height=\"4\" rx=\"1\"/><rect x=\"4.3\" y=\"5\" width=\"3\" height=\"6\" rx=\"1\"/><rect x=\"8.6\" y=\"2.5\" width=\"3\" height=\"8.5\" rx=\"1\"/><rect x=\"12.9\" y=\"0\" width=\"3\" height=\"11\" rx=\"1\"/></svg>`,\n  image:`<svg width=\"44\" height=\"44\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"#fff\" stroke-width=\"1.5\"><rect x=\"3\" y=\"4\" width=\"18\" height=\"16\" rx=\"2\"/><circle cx=\"9\" cy=\"10\" r=\"2\"/><path d=\"m3 17 5-5 4 4 3-3 6 6\"/></svg>`,\n  btc:`<svg width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"#fff\" stroke-width=\"2.2\" stroke-linecap=\"round\"><path d=\"M8 5h6a3 3 0 0 1 0 6H8zM8 11h7a3.2 3.2 0 0 1 0 6.5H8zM8 5v12.5M10 3v2M13 3v2M10 17.5v2M13 17.5v2\"/></svg>`,\n  trend:`<svg width=\"18\" height=\"18\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"#fff\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"m3 17 6-6 4 4 8-8\"/><path d=\"M15 7h6v6\"/></svg>`,\n  trophy:`<svg width=\"18\" height=\"18\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"#fff\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M8 4h8v5a4 4 0 0 1-8 0z\"/><path d=\"M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8 20h8M9.5 17h5\"/></svg>`,\n  ball:`<svg width=\"16\" height=\"16\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\"><circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"m12 7 4 3-1.5 4.5h-5L8 10z\" fill=\"currentColor\"/></svg>`,\n  stars:`<svg width=\"16\" height=\"16\" viewBox=\"0 0 24 24\" fill=\"currentColor\"><path d=\"m12 3 1.8 3.9 4.2.5-3.1 2.9.8 4.2L12 12.4l-3.7 2.1.8-4.2L6 7.4l4.2-.5z\"/><circle cx=\"4\" cy=\"18\" r=\"1.4\"/><circle cx=\"12\" cy=\"20\" r=\"1.4\"/><circle cx=\"20\" cy=\"18\" r=\"1.4\"/></svg>`,\n  flagChk:`<svg width=\"16\" height=\"16\" viewBox=\"0 0 24 24\"><path d=\"M5 3v18\" stroke=\"currentColor\" stroke-width=\"2\"/><path d=\"M6 4h14v10H6z\" fill=\"#fff\"/><path d=\"M6 4h3.5v2.5H6zM13 4h3.5v2.5H13zM9.5 6.5H13V9H9.5zM16.5 6.5H20V9h-3.5zM6 9h3.5v2.5H6zM13 9h3.5v2.5H13zM9.5 11.5H13V14H9.5zM16.5 11.5H20V14h-3.5z\" fill=\"#15151E\"/></svg>`,\n  rain:`<svg width=\"12\" height=\"12\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\"><path d=\"M7 16h10a4 4 0 0 0 .3-8A5.5 5.5 0 0 0 6.6 9.5 3.3 3.3 0 0 0 7 16z\"/><path d=\"M8 19l-1 2.5M12 19l-1 2.5M16 19l-1 2.5\"/></svg>`,\n  wind:`<svg width=\"12\" height=\"12\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\"><path d=\"M3 8h11a3 3 0 1 0-3-3M3 16h15a3 3 0 1 1-3 3M3 12h8\"/></svg>`,\n  clock:`<svg width=\"12\" height=\"12\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\"><circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M12 7v5l3 2\"/></svg>`,\n  tennis:`<svg width=\"16\" height=\"16\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\"><circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M5.6 5.6c3.4 1 5.8 3.4 6.8 6.8M18.4 18.4c-3.4-1-5.8-3.4-6.8-6.8\"/></svg>`,\n  cal:`<svg width=\"12\" height=\"12\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\"><rect x=\"3\" y=\"5\" width=\"18\" height=\"16\" rx=\"2\"/><path d=\"M3 10h18M8 3v4M16 3v4\"/></svg>`\n};\n\n/* Weather icons, iOS-like multicolour */\nfunction wIcon(code, size=28, day=true){\n  const c = (code||\"\").toLowerCase();\n  const sun = `<circle cx=\"12\" cy=\"12\" r=\"4.2\" fill=\"#FFD23F\"/><g stroke=\"#FFD23F\" stroke-width=\"1.8\" stroke-linecap=\"round\"><path d=\"M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4\"/></g>`;\n  const moon = `<path d=\"M15.5 3.5a8.5 8.5 0 1 0 5 13.9A7 7 0 0 1 15.5 3.5z\" fill=\"#F4F1C9\"/>`;\n  const cloud = (y=0,f=\"#fff\") => `<path transform=\"translate(0 ${y})\" d=\"M7 19h10.5a4.2 4.2 0 0 0 .3-8.4A5.8 5.8 0 0 0 6.6 12 3.5 3.5 0 0 0 7 19z\" fill=\"${f}\"/>`;\n  const drops = `<g stroke=\"#5AC8FA\" stroke-width=\"1.8\" stroke-linecap=\"round\"><path d=\"M8 20l-1 2.5M12 20l-1 2.5M16 20l-1 2.5\"/></g>`;\n  let body;\n  if(/torment/.test(c)) body = cloud(-3,\"#E4E8EE\") + `<path d=\"M12.5 15.5 10 20h3l-1.5 3.5\" stroke=\"#FFD23F\" stroke-width=\"1.8\" fill=\"none\" stroke-linejoin=\"round\"/>`;\n  else if(/niev/.test(c)) body = cloud(-3) + `<g fill=\"#fff\"><circle cx=\"8\" cy=\"20.5\" r=\"1.1\"/><circle cx=\"12\" cy=\"22\" r=\"1.1\"/><circle cx=\"16\" cy=\"20.5\" r=\"1.1\"/></g>`;\n  else if(/chubas/.test(c)) body = `<g transform=\"translate(-4 -5) scale(.8)\">${day?sun:moon}</g>` + cloud(-2) + drops;\n  else if(/lluv/.test(c)) body = cloud(-3,\"#E4E8EE\") + drops;\n  else if(/niebl/.test(c)) body = `<g stroke=\"#fff\" stroke-width=\"1.8\" stroke-linecap=\"round\"><path d=\"M4 9h16M3 13h18M5 17h14\"/></g>`;\n  else if(/parc/.test(c)) body = `<g transform=\"translate(-3 -4) scale(.85)\">${day?sun:moon}</g>` + cloud(1);\n  else if(/nub/.test(c)) body = cloud(-1,\"#F1F4F8\");\n  else body = day ? sun : moon;\n  return `<svg width=\"${size}\" height=\"${size}\" viewBox=\"0 0 24 24\" aria-hidden=\"true\">${body}</svg>`;\n}\n\n/* Line chart */\nfunction lineChart(vals, color){\n  if(!vals || vals.length<2) return \"\";\n  const W=300,H=130,P=8, id=\"g\"+(++gid);\n  const mn=Math.min(...vals), mx=Math.max(...vals), rg=(mx-mn)||1;\n  const pts = vals.map((v,i)=>[P+i*(W-2*P)/(vals.length-1), P+ (H-2*P)*(1-(v-mn)/rg)]);\n  const line = pts.map((p,i)=>(i?\"L\":\"M\")+p[0].toFixed(1)+\" \"+p[1].toFixed(1)).join(\" \");\n  const area = line + ` L${pts.at(-1)[0]} ${H} L${pts[0][0]} ${H} Z`;\n  const last = pts.at(-1);\n  return `<svg viewBox=\"0 0 ${W} ${H}\" preserveAspectRatio=\"none\" role=\"img\" aria-label=\"Gráfico de la última semana\">\n    <defs><linearGradient id=\"${id}\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"${color}\" stop-opacity=\".32\"/><stop offset=\"1\" stop-color=\"${color}\" stop-opacity=\"0\"/></linearGradient></defs>\n    <path d=\"${area}\" fill=\"url(#${id})\"/>\n    <path d=\"${line}\" fill=\"none\" stroke=\"${color}\" stroke-width=\"2.4\" stroke-linejoin=\"round\" stroke-linecap=\"round\" vector-effect=\"non-scaling-stroke\"/>\n    <circle cx=\"${last[0]}\" cy=\"${last[1]}\" r=\"4\" fill=\"${color}\" stroke=\"var(--surface)\" stroke-width=\"2\" vector-effect=\"non-scaling-stroke\"/>\n  </svg>`;\n}\nfunction enDias(fecha){\n  const d=new Date(fecha); if(isNaN(d)) return \"\";\n  const hoy=new Date(new Date().toLocaleString(\"en-US\",{timeZone:TZ})); hoy.setHours(0,0,0,0);\n  const t=new Date(d.toLocaleString(\"en-US\",{timeZone:TZ})); t.setHours(0,0,0,0);\n  const n=Math.round((t-hoy)/864e5);\n  if(n===0) return \"hoy\"; if(n===1) return \"mañana\"; if(n===-1) return \"ayer\";\n  return n>0 ? `en ${n} días` : `hace ${-n} días`;\n}\nconst dayLbl = d => { const x=new Date(d); return isNaN(x)? esc(d) : x.toLocaleDateString(\"es-ES\",{weekday:\"short\",day:\"numeric\"}); };\n\n/* Team emblems: colour shields (not official crests) */\nconst TEAMS = [\n  [\"barcel\",\"BAR\",\"#A50044\",\"#004D98\"],[\"real madrid\",\"RMA\",\"#FFFFFF\",\"#FEBE10\"],[\"osasuna\",\"OSA\",\"#D91A21\",\"#0A346F\"],\n  [\"atl\",\"ATM\",\"#CB3524\",\"#272E61\"],[\"athletic\",\"ATH\",\"#EE2523\",\"#FFFFFF\"],[\"sevilla\",\"SEV\",\"#FFFFFF\",\"#D4001F\"],\n  [\"betis\",\"BET\",\"#0BB363\",\"#FFFFFF\"],[\"valencia\",\"VAL\",\"#FFFFFF\",\"#EE3524\"],[\"villarreal\",\"VIL\",\"#FFE667\",\"#005187\"],\n  [\"sociedad\",\"RSO\",\"#0067B1\",\"#FFFFFF\"],[\"celta\",\"CEL\",\"#8AC3EE\",\"#E5254E\"],[\"getafe\",\"GET\",\"#005999\",\"#FFFFFF\"],\n  [\"girona\",\"GIR\",\"#CD2534\",\"#FFFFFF\"],[\"mallorca\",\"MLL\",\"#E20613\",\"#1A1A1A\"],[\"rayo\",\"RAY\",\"#FFFFFF\",\"#E53027\"],\n  [\"espanyol\",\"ESP\",\"#007FC8\",\"#FFFFFF\"],[\"alav\",\"ALA\",\"#0761AF\",\"#FFFFFF\"],[\"levante\",\"LEV\",\"#B4053F\",\"#005AA6\"],\n  [\"elche\",\"ELC\",\"#FFFFFF\",\"#05642C\"],[\"oviedo\",\"OVI\",\"#0055A4\",\"#FFFFFF\"],[\"bayern\",\"BAY\",\"#DC052D\",\"#0066B2\"],\n  [\"liverpool\",\"LIV\",\"#C8102E\",\"#F6EB61\"],[\"manchester city\",\"MCI\",\"#6CABDD\",\"#1C2C5B\"],[\"arsenal\",\"ARS\",\"#EF0107\",\"#FFFFFF\"],\n  [\"paris\",\"PSG\",\"#004170\",\"#DA291C\"],[\"inter\",\"INT\",\"#0068A8\",\"#1A1A1A\"],[\"juventus\",\"JUV\",\"#1A1A1A\",\"#FFFFFF\"],\n  [\"dortmund\",\"BVB\",\"#FDE100\",\"#1A1A1A\"],[\"chelsea\",\"CHE\",\"#034694\",\"#FFFFFF\"],[\"benfica\",\"BEN\",\"#E83030\",\"#FFFFFF\"],\n  [\"milan\",\"MIL\",\"#FB090B\",\"#1A1A1A\"],[\"napoli\",\"NAP\",\"#12A0D7\",\"#FFFFFF\"],[\"newcastle\",\"NEW\",\"#241F20\",\"#FFFFFF\"]\n];\nfunction lum(h){const n=parseInt(h.slice(1),16);return (0.299*(n>>16)+0.587*((n>>8)&255)+0.114*(n&255))/255}\nfunction teamInfo(name){\n  const n=(name||\"\").toLowerCase().normalize(\"NFD\").replace(/[\\u0300-\\u036f]/g,\"\");\n  const t = TEAMS.find(t=>n.includes(t[0]));\n  if(t) return {abbr:t[1],c1:t[2],c2:t[3]};\n  let h=0; for(const ch of n) h=(h*31+ch.charCodeAt(0))%360;\n  return {abbr:(name||\"?\").replace(/[^A-Za-zÀ-ÿ]/g,\"\").slice(0,3).toUpperCase(),c1:`hsl(${h} 55% 45%)`,c2:`hsl(${(h+40)%360} 45% 30%)`};\n}\nfunction crest(name, url, size){\n  if(url) return `<img class=\"crest\" src=\"${esc(url)}\" alt=\"\" style=\"width:${size||26}px;height:${size||26}px\" loading=\"lazy\" onerror=\"this.replaceWith(document.createRange().createContextualFragment(this.dataset.fb||''))\" data-fb=\"${esc(badge(name))}\">`;\n  return badge(name);\n}\nfunction badge(name){\n  const t=teamInfo(name), id=\"b\"+(++gid);\n  const txt = t.c1.startsWith(\"#\") && lum(t.c1)>0.7 ? \"#0B2A5B\" : \"#fff\";\n  return `<svg width=\"28\" height=\"32\" viewBox=\"0 0 32 36\" aria-hidden=\"true\" style=\"flex:none\">\n    <defs><linearGradient id=\"${id}\" x1=\"0\" x2=\"1\"><stop offset=\".5\" stop-color=\"${t.c1}\"/><stop offset=\".5\" stop-color=\"${t.c2}\"/></linearGradient></defs>\n    <path d=\"M16 1.5 30 5.5V17c0 9-6 15-14 17.5C8 32 2 26 2 17V5.5z\" fill=\"url(#${id})\" stroke=\"rgba(0,0,0,.25)\" stroke-width=\"1\"/>\n    <text x=\"16\" y=\"21.5\" text-anchor=\"middle\" font-family=\"Onest,system-ui,sans-serif\" font-size=\"9\" font-weight=\"800\" fill=\"${txt}\" stroke=\"${txt===\"#fff\"?\"rgba(0,0,0,.35)\":\"rgba(255,255,255,.6)\"}\" stroke-width=\".6\" paint-order=\"stroke\">${esc(t.abbr)}</text>\n  </svg>`;\n}\n\nfunction head(title, sub, icoHTML, icoBg, key){\n  return `<div class=\"card-head\">\n    <div class=\"ico\" style=\"background:${icoBg}\">${icoHTML}</div>\n    <div class=\"grow\"><h2>${title}</h2><small>${sub}</small></div>\n    <button class=\"icon-btn\" type=\"button\" aria-label=\"Actualizar ${title}\" onclick=\"load('${key}',true)\">${I.refresh}</button>\n  </div>`;\n}\nconst stamp = () => \"Actualizado \" + new Date().toLocaleTimeString(\"es-ES\",{hour:\"2-digit\",minute:\"2-digit\",timeZone:TZ});\nconst errBox = (key,msg) => `<div class=\"err\"><b>No se pudieron cargar los datos.</b>${esc(msg)}. Pulsa el botón de actualizar para volver a intentarlo.</div>`;\nconst skel = (n=4) => Array.from({length:n},(_,i)=>`<div class=\"sk\" style=\"height:${i?18:120}px;margin-bottom:10px;width:${i?90-i*8:100}%\"></div>`).join(\"\");\n\n/* ================= Cards ================= */\nconst CARDS = {\n  pais:{\n    el:\"#c-pais\", noHead:true, name:\"El País\", mini:d=>paperMini(d,\"pais\",\"El País\"),\n    head:s=>\"\",\n    render:d=>paperView(d,\"pais\",\"El País\",[\"España\",\"Internacional\",\"Opinión\",\"Economía\",\"Sociedad\",\"Cultura\",\"Deportes\"])\n  },\n  marca:{\n    el:\"#c-marca\", noHead:true, name:\"Marca\", mini:d=>paperMini(d,\"marca\",\"MARCA\"),\n    head:s=>\"\",\n    render:d=>paperView(d,\"marca\",\"MARCA\",[\"Fútbol\",\"Baloncesto\",\"Motor\",\"Tenis\",\"Ciclismo\",\"Más deportes\"])\n  },\n  navarra:{\n    el:\"#c-navarra\", noHead:true, name:\"Diario de Navarra\", mini:d=>paperMini(d,\"navarra\",\"Diario de Navarra\"),\n    head:s=>\"\",\n    render:d=>paperView(d,\"navarra\",\"Diario de Navarra\",NAVS.navarra)\n  },\n  mundo:{\n    el:\"#c-mundo\", noHead:true, name:\"El Mundo\", mini:d=>paperMini(d,\"mundo\",\"EL MUNDO\"),\n    head:s=>\"\",\n    render:d=>paperView(d,\"mundo\",MAST_MUNDO,[\"España\",\"Internacional\",\"Economía\",\"Opinión\",\"Deportes\",\"Cultura\",\"Ciencia\"])\n  },\n  tiempo:{\n    el:\"#c-tiempo\",\n    head:s=>head(\"Tiempo\", s, wIcon(\"parcial\",22), \"rgba(255,255,255,.2)\",\"tiempo\"),\n    render:renderWeather, mini:weatherMini\n  },\n  btc:{\n    el:\"#c-btc\",\n    head:s=>head(\"Bitcoin\", s, I.btc, \"var(--btc)\",\"btc\"),\n    render:renderBTC, mini:d=>finMini(\"Bitcoin\",\"var(--btc)\",eur(d.precio),\n      [{v:d.cambio24h,suf:\"24h\"},{v:d.cambio7d,suf:\"7d\"}],(d.semana||[]).map(x=>x.p),\"#F7931A\",\n      `<div class=\"m-hold\">Tus BTC <b>${eur(d.precio*BTC_QTY,2)}</b></div>`)\n  },\n  plan:{\n    el:\"#c-plan\",\n    head:s=>head(\"Plan de pensiones\", s, I.trend, \"var(--indexa)\",\"plan\"),\n    render:renderPlan, mini:planMini\n  },\n  futbol:{\n    el:\"#sp-futbol\", sub:true,\n    render:renderFutbol, mini:futbolMini\n  },\n  tenis:{\n    el:\"#sp-tenis\", sub:true,\n    render:renderTenis, mini:tenisMini\n  },\n  f1:{\n    el:\"#sp-f1\", sub:true,\n    render:renderF1, mini:f1Mini\n  }\n};\n\nconst HOMES={pais:\"https://elpais.com/\",mundo:\"https://www.elmundo.es/\",marca:\"https://www.marca.com/\",navarra:\"https://www.diariodenavarra.es/\"};\n// Reintenta un par de veces con una URL nueva antes de ocultar la imagen.\nfunction onImgErr(img){\n  const n = (parseInt(img.dataset.reintento||\"0\",10))+1;\n  if(n<=2){\n    img.dataset.reintento = String(n);\n    const base = img.src.split(\"&_r=\")[0];\n    img.src = base + \"&_r=\" + n + \"_\" + Date.now();\n  } else {\n    img.remove();\n  }\n}\nfunction paperView(d, cls, mast, nav){\n  const a = d.apertura || {};\n  const link = (u, inner) => u ? `<a href=\"${esc(u)}\" target=\"_blank\" rel=\"noopener\">${inner}</a>` : inner;\n  const img = u => u ? `/img?u=${encodeURIComponent(u)}` : \"\";\n  const stories = (d.titulares||[]).map(t=>`<div class=\"story${t.img?\" has-img\":\"\"}\"><div>${t.seccion?`<div class=\"kicker\">${esc(t.seccion)}</div>`:\"\"}${link(t.url,`<h4>${esc(t.titulo)}</h4>`)}</div>${t.img?`<img class=\"thumb\" src=\"${img(t.img)}\" alt=\"\" loading=\"lazy\" onerror=\"onImgErr(this)\">`:\"\"}</div>`).join(\"\");\n  return `<div class=\"phone ${cls}\">\n    <div class=\"status\"><span>${horaLocal}</span><span>${I.signal}${I.battery}</span></div>\n    <div class=\"site-head\"><span>${I.menu}</span><a class=\"mast\" href=\"${HOMES[cls]||\"#\"}\" target=\"_blank\" rel=\"noopener\">${mast}</a><span style=\"justify-self:end\">${I.user}</span></div>\n    <nav class=\"site-nav\" aria-label=\"Secciones\">${nav.map(n=>`<span>${n}</span>`).join(\"\")}</nav>\n    <div class=\"site-body\">\n      <div class=\"dateline\">${fechaLarga.charAt(0).toUpperCase()+fechaLarga.slice(1)}</div>\n      <div class=\"lead\">\n        <div class=\"lead-visual\">${I.image}${a.img?`<img src=\"${img(a.img)}\" alt=\"\" decoding=\"async\" onerror=\"onImgErr(this)\">`:\"\"}</div>\n        ${a.seccion?`<div class=\"kicker\">${esc(a.seccion)}</div>`:\"\"}\n        ${link(a.url,`<h3>${esc(a.titulo)}</h3>`)}\n        ${a.resumen?`<p>${esc(a.resumen)}</p>`:\"\"}\n      </div>\n      ${stories}\n    </div>\n  </div>`;\n}\n\nconst isPhone = () => window.matchMedia(\"(max-width:759px)\").matches;\nconst linkT = (u, inner) => u ? `<a href=\"${esc(u)}\" target=\"_blank\" rel=\"noopener\">${inner}</a>` : inner;\nconst MAST_MUNDO = 'EL<i></i>MUNDO';\nconst NAVS={\n  pais:[\"España\",\"Internacional\",\"Opinión\",\"Economía\",\"Sociedad\",\"Cultura\",\"Deportes\"],\n  mundo:[\"España\",\"Internacional\",\"Economía\",\"Opinión\",\"Deportes\",\"Cultura\",\"Ciencia\"],\n  marca:[\"Fútbol\",\"Baloncesto\",\"Motor\",\"Tenis\",\"Ciclismo\",\"Más deportes\"],\n  navarra:[\"Navarra\",\"Pamplona\",\"Deportes\",\"Osasuna\",\"Actualidad\",\"Opinión\"]\n};\nfunction paperMini(d, cls, mast){\n  const items=[d.apertura,...(d.titulares||[])].filter(Boolean);\n  const lista=`<div class=\"m-paper m-list ${cls}\"><a class=\"m-mast\" href=\"${HOMES[cls]||\"#\"}\" target=\"_blank\" rel=\"noopener\">${mast}</a><ul>${items.map(t=>`<li>${linkT(t.url,esc(t.titulo))}</li>`).join(\"\")}</ul></div>`;\n  const shot = document.body.classList.contains(\"mini\") ? `<div class=\"m-shot\"><div class=\"shot-in\">${paperView(d,cls,mast,NAVS[cls]||[])}</div></div>` : \"\";\n  return shot+lista;\n}\nfunction weatherMini(d){\n  renderWeather(d);\n  const a=d.actual||{}, day=a.esDeDia!==false;\n  const days=(d.dias||[]).slice(1,9).map(x=>{const dt=new Date(x.fecha+\"T12:00:00\");\n    return `<div><small>${isNaN(dt)?\"\":dt.toLocaleDateString(\"es-ES\",{weekday:\"short\"}).replace(\".\",\"\").slice(0,2)}</small>${wIcon(x.c,18)}<span>${Math.round(x.max)}°</span><em>${Math.round(x.min)}°</em></div>`;}).join(\"\");\n  return `<div class=\"m-w\"><div class=\"m-w-now\">${wIcon(a.codigo,34,day)}<b>${Math.round(a.temp)}°</b><div><span>${esc(a.estado)}</span><small>Pamplona · ${Math.round(a.max)}° / ${Math.round(a.min)}° · ${Math.round(a.lluvia??(d.dias&&d.dias[0]?d.dias[0].lluvia:0))}% lluvia</small></div></div><div class=\"m-days\">${days}</div></div>`;\n}\nfunction finMini(label, bg, value, chips, vals, color, extra){\n  const tags = (chips||[]).filter(x=>x && x.v!=null).map(x=>{\n    const up=x.v>=0;\n    return `<span class=\"chip ${up?\"up\":\"down\"}\">${up?\"▲\":\"▼\"} ${pct(x.v)} ${x.suf}</span>`;\n  }).join(\"\");\n  return `<div class=\"m-fin\"><div class=\"m-lbl\"><i style=\"background:${bg}\"></i>${label}</div><b>${value}</b>\n    <div class=\"chips\">${tags}</div>${extra||\"\"}<div class=\"spark\">${lineChart(vals,color)}</div></div>`;\n}\nfunction miniMatch(p){\n  if(!p) return \"\";\n  if(p.estado===\"sin_partido\"||!p.local) return `<div class=\"m-none\">${esc(p.equipo)}: sin partido programado</div>`;\n  let mid;\n  if(p.estado===\"final\") mid=`<b>${p.gl??\"-\"}–${p.gv??\"-\"}</b>`;\n  else if(p.estado===\"en_juego\") mid=`<b><span class=\"live-dot\"></span>${p.gl??0}–${p.gv??0}</b>`;\n  else mid=`<b class=\"pre\">${fmtDT(p.fecha,{day:\"numeric\",month:\"short\"})} ${fmtDT(p.fecha,{hour:\"2-digit\",minute:\"2-digit\"})}<i>${enDias(p.fecha)}</i></b>`;\n  return `<div class=\"m-match\"><div class=\"t\">${crest(equipoES(p.local),p.escudoL,15)}<span>${esc(equipoES(p.local))}</span></div>${mid}<div class=\"t away\">${crest(equipoES(p.visitante),p.escudoV,15)}<span>${esc(equipoES(p.visitante))}</span></div></div>`;\n}\nconst miniGroup = (cls, icono, titulo, sub, cuerpo) =>\n  `<div class=\"m-group ${cls}\"><div class=\"m-ghead\">${icono}<span>${titulo}</span>${sub?`<small>${sub}</small>`:\"\"}</div><div class=\"m-gbody\">${cuerpo}</div></div>`;\nfunction futbolMini(d){\n  const l=d.liga||{}, c=d.champions||{}, e=espPartidos(d);\n  const compEsp = (e.find(p=>p.competicion) || {}).competicion || \"Selección\";\n  const esp = e.length ? miniGroup(\"esp\", I.ball, compEsp, \"\", e.map(miniMatch).join(\"\")) : \"\";\n  const clubes = miniGroup(\"liga\", I.ball, \"LaLiga\", esc(l.jornada||\"\"), (l.partidos||[]).map(miniMatch).join(\"\"))\n    + miniGroup(\"ucl\", I.stars, \"Champions\", esc(c.fase||\"\"), (c.partidos||[]).map(miniMatch).join(\"\"));\n  return primera(e) <= primera([...(l.partidos||[]),...(c.partidos||[])]) ? esp + clubes : clubes + esp;\n}\nfunction f1Mini(d){\n  const o={weekday:\"short\",day:\"numeric\",hour:\"2-digit\",minute:\"2-digit\"};\n  const g=(x,tag,extra)=> x ? `<div class=\"m-gp\">${x.iso?`<img src=\"https://flagcdn.com/w40/${esc(x.iso)}.png\" alt=\"\">`:esc(x.bandera)}<span><b>${esc(x.gp)}</b> · ${tag}<small>${extra||`Clasif. ${fmtDT(x.clasificacion,o)} · Carrera ${fmtDT(x.carrera,o)} · ${enDias(x.carrera)}`}</small></span></div>` : \"\";\n  const r=d.resultados;\n  const podio = r ? r.podio.map(x=>`${x.pos}. ${esc(x.cod)}`).join(\" · \") + (r.alonso && r.alonso.pos>3 ? ` · ${r.alonso.pos}. ALO` : \"\") : \"\";\n  return miniGroup(\"f1\", I.flagChk, \"Fórmula 1\", \"Hora peninsular\",\n    g(d.cercana,d.cercana&&d.cercana.disputada?\"Última\":\"Ahora\",podio||undefined) + g(d.proxima,\"Próx.\"));\n}\n\n// Mini radar: teselas de mapa y de lluvia colocadas respecto al centro de la\n// tarjeta, de modo que Pamplona queda siempre en el medio sea cual sea el ancho.\nconst PAMPLONA = {lat:42.8125, lon:-1.6458};\nfunction radarHTML(radar, z){\n  if(!radar || !radar.path) return \"\";\n  const n = Math.pow(2, z);\n  const cx = (PAMPLONA.lon + 180) / 360 * n;\n  const la = PAMPLONA.lat * Math.PI / 180;\n  const cy = (1 - Math.log(Math.tan(la) + 1/Math.cos(la)) / Math.PI) / 2 * n;\n  const x0 = Math.floor(cx), y0 = Math.floor(cy);\n  let base = \"\", lluvia = \"\";\n  for(let i = -1; i <= 1; i++){\n    for(let j = -1; j <= 1; j++){\n      const x = x0 + i, y = y0 + j;\n      if(y < 0 || y >= n) continue;\n      // calc() no admite \"+ -106px\": hay que escribir el signo aparte.\n      const dx = (x - cx) * 256, dy = (y - cy) * 256;\n      const op = v => `${v < 0 ? \"-\" : \"+\"} ${Math.abs(v).toFixed(1)}px`;\n      const pos = `left:calc(50% ${op(dx)});top:calc(50% ${op(dy)})`;\n      base += `<img class=\"map\" src=\"/tile?t=base&v=2&z=${z}&x=${(x%n+n)%n}&y=${y}\" alt=\"\" loading=\"lazy\" style=\"${pos}\">`;\n      lluvia += `<img class=\"rad\" src=\"/tile?t=radar&p=${encodeURIComponent(radar.path)}&z=${z}&x=${(x%n+n)%n}&y=${y}\" alt=\"\" loading=\"lazy\" style=\"${pos}\">`;\n    }\n  }\n  return `<div class=\"glass\"><div class=\"glass-title\">${I.rain} Radar de lluvia</div>\n    <a class=\"radar lnk\" href=\"https://www.windy.com/-Radar-radar?radar,${PAMPLONA.lat},${PAMPLONA.lon},8\" target=\"_blank\" rel=\"noopener\">${base}${lluvia}<span class=\"pin\"></span><span class=\"lbl\">Pamplona</span></a>\n    <div class=\"radar-leyenda\"><span>Lluvia</span><i></i><span>débil</span><em></em><span>fuerte</span></div>\n    <div class=\"radar-pie\">Navarra y alrededores · RainViewer y OpenStreetMap</div></div>`;\n}\nfunction renderWeather(d){\n  const a=d.actual||{}, day=a.esDeDia!==false, c=(a.codigo||\"\").toLowerCase(), card=$(\"#c-tiempo\");\n  let bg=\"linear-gradient(170deg,#2F7ED8,#76B7EE)\";\n  if(!day) bg=\"linear-gradient(170deg,#0B1C3D,#2B4674)\";\n  else if(/lluv|chubas|torment/.test(c)) bg=\"linear-gradient(170deg,#3F5266,#72879B)\";\n  else if(/nub|niebl/.test(c)) bg=\"linear-gradient(170deg,#56708C,#93A9BF)\";\n  card.style.background=bg;\n  const dias=(d.dias||[]).slice(0,9);\n  const wMin=Math.min(...dias.map(x=>x.min)), wMax=Math.max(...dias.map(x=>x.max)), rg=(wMax-wMin)||1;\n  const hours=(d.horas||[]).map((h,i)=>`<div class=\"hour\"><small>${i?esc(h.h)+\"h\":\"Ahora\"}</small>${wIcon(h.c,26,h.d??day)}<span>${Math.round(h.t)}°</span></div>`).join(\"\");\n  const rows=dias.map((x,i)=>{\n    const dt=new Date(x.fecha+\"T12:00:00\");\n    const name = i===0?\"Hoy\":(isNaN(dt)?esc(x.fecha):dt.toLocaleDateString(\"es-ES\",{weekday:\"short\"}).replace(\".\",\"\"));\n    const l=(x.min-wMin)/rg*100, w=Math.max(6,(x.max-x.min)/rg*100);\n    const enlaceDia = `https://www.google.com/search?q=${encodeURIComponent(\"tiempo Pamplona \" + (isNaN(dt) ? \"\" : dt.toLocaleDateString(\"es-ES\",{day:\"numeric\",month:\"long\"})))}`;\n    return `<a class=\"day lnk\" href=\"${enlaceDia}\" target=\"_blank\" rel=\"noopener\"><span style=\"text-transform:capitalize\">${name}</span>\n      <span class=\"pop\">${wIcon(x.c,26)}${x.lluvia>=20?`<span>${Math.round(x.lluvia)}%</span>`:\"\"}</span>\n      <span class=\"lo\">${Math.round(x.min)}°</span><span class=\"bar\"><i style=\"left:${l}%;width:${Math.min(w,100-l)}%\"></i></span><span>${Math.round(x.max)}°</span></a>`;\n  }).join(\"\");\n  const swellColor=(a)=>a==null?\"rgba(255,255,255,.5)\":a>=6?\"#FF6B57\":a>2.5?\"#FFD166\":\"#4ADE80\";\n  const swell=(d.oleaje||[]).slice(0,7).map((x,i)=>{\n    const dt=new Date(x.fecha+\"T12:00:00\");\n    const name = i===0?\"Hoy\":(isNaN(dt)?esc(x.fecha):dt.toLocaleDateString(\"es-ES\",{weekday:\"short\"}).replace(\".\",\"\"));\n    const c=swellColor(x.altura);\n    const pct=x.altura!=null?Math.max(6,Math.min(100,x.altura/8*100)):0;\n    return `<div class=\"swell\"><span style=\"text-transform:capitalize\">${name}</span><span class=\"bar\"><i style=\"width:${pct}%;background:${c}\"></i></span><span class=\"alt\" style=\"color:${c}\">${x.altura!=null?x.altura.toFixed(1)+\" m\":\"—\"}</span><span class=\"pm\">${x.pleamar?x.pleamar+\" h\":\"—\"}</span></div>`;\n  }).join(\"\");\n  return `<div class=\"w-now\">\n      <div class=\"w-city\">Pamplona</div>\n      <div class=\"w-temp\">${Math.round(a.temp)}°</div>\n      <div class=\"w-cond\">${esc(a.estado)}</div>\n      <div class=\"w-range\">Máx. <b class=\"t-max\">${Math.round(a.max)}°</b>  Mín. <b class=\"t-min\">${Math.round(a.min)}°</b></div>\n    </div>\n    ${hours?`<div class=\"glass\"><div class=\"glass-title\">${I.clock} Próximas horas</div><div class=\"hours\">${hours}</div></div>`:\"\"}\n    ${radarHTML(d.radar, 7)}\n    <div class=\"glass\"><div class=\"glass-title\">${I.cal} Previsión de 9 días</div>${rows}</div>\n    ${swell?`<div class=\"glass\"><div class=\"glass-title\">🌊 Oleaje · San Sebastián</div>${swell}</div>`:\"\"}\n    <div class=\"w-stats\">\n      <div>Sensación<b>${Math.round(a.sensacion)}°</b></div>\n      <div>Humedad<b>${Math.round(a.humedad)}%</b></div>\n      <div>Viento<b>${Math.round(a.viento)} km/h</b></div>\n    </div>`;\n}\n\nconst BTC_QTY = 0.03719887;\nconst qtyTxt = BTC_QTY.toLocaleString(\"es-ES\",{minimumFractionDigits:8, maximumFractionDigits:8});\nfunction renderBTC(d){\n  const s=(d.semana||[]), up=d.cambio24h>=0, col=\"#F7931A\";\n  const wk = s.length>1 ? (s.at(-1).p - s[0].p)/s[0].p*100 : null;\n  const sem7 = d.cambio7d ?? wk ?? 0;\n  return `<div class=\"big-num\">${eur(d.precio)}</div>\n    <div class=\"chips\">\n      <span class=\"chip ${up?\"up\":\"down\"}\">${up?\"▲\":\"▼\"} ${pct(d.cambio24h)} 24h</span>\n      <span class=\"chip ${sem7>=0?\"up\":\"down\"}\">${sem7>=0?\"▲\":\"▼\"} ${pct(sem7)} 7d</span>\n    </div>\n    <div class=\"trend\">Tendencia 24h: <b style=\"color:${up?\"var(--up)\":\"var(--down)\"}\">${up?\"alcista\":\"bajista\"}</b></div>\n    <div class=\"holding\"><span>${qtyTxt} BTC</span><b>${eur(d.precio*BTC_QTY, 2)}</b></div>\n    <a class=\"chart lnk\" href=\"https://www.coingecko.com/es/monedas/bitcoin\" target=\"_blank\" rel=\"noopener\">${lineChart(s.map(x=>x.p), col)}</a>\n    <div class=\"xlabels\">${s.length?`<span>${dayLbl(s[0].d)}</span><span>${dayLbl(s[Math.floor(s.length/2)].d)}</span><span>Hoy</span>`:\"\"}</div>\n    <div class=\"kv\"><div>Máximo 24h<b>${eur(d.alto24h)}</b></div><div>Mínimo 24h<b>${eur(d.bajo24h)}</b></div></div>`;\n}\n\nfunction renderPlan(d){\n  const s=(d.serie||[]), up=(d.cambio??0)>=0, up1=(d.cambio1d??0)>=0;\n  return `<div class=\"big-num\" style=\"color:${up?\"var(--up)\":\"var(--down)\"}\">${pct(d.cambio??0)}</div>\n    <div class=\"chips\">\n      <span class=\"chip ${up1?\"up\":\"down\"}\">${up1?\"▲\":\"▼\"} ${pct(d.cambio1d??0)} 24h</span>\n      ${d.cambioSemana!=null?`<span class=\"chip ${d.cambioSemana>=0?\"up\":\"down\"}\">${d.cambioSemana>=0?\"▲\":\"▼\"} ${pct(d.cambioSemana)} 7d</span>`:\"\"}\n    </div>\n    <div class=\"trend\">Variación de las últimas ${(d.dias||16)-1} sesiones</div>\n    ${carteraBox(d.cartera)}\n    <a class=\"chart lnk\" href=\"https://indexacapital.com/es/es/rentabilidad\" target=\"_blank\" rel=\"noopener\">${lineChart(s.map(x=>x.v), up?\"#0B8F86\":\"#E0443A\")}</a>\n    <div class=\"xlabels\">${s.length?`<span>${dayLbl(s[0].d)}</span><span>${dayLbl(s.at(-1).d)}</span>`:\"\"}</div>\n    <div class=\"kv\"><div>Acciones 70,9 %<b style=\"color:${(d.acciones??0)>=0?\"var(--up)\":\"var(--down)\"}\">${pct(d.acciones??0)}</b></div>\n      <div>Bonos 29,1 %<b style=\"color:${(d.bonos??0)>=0?\"var(--up)\":\"var(--down)\"}\">${pct(d.bonos??0)}</b></div></div>`;\n}\nfunction carteraBox(c){\n  if(!c) return \"\";\n  const up=(c.ganancia??0)>=0;\n  return `<div class=\"cartera\">\n    <div class=\"cartera-top\"><span>Simulación</span><b>${eur(c.valor,2)}</b></div>\n    <div class=\"cartera-row\"><span></span><b style=\"color:${up?\"var(--up)\":\"var(--down)\"}\">${up?\"+\":\"\"}${eur(c.ganancia,2)}</b></div>\n  </div>`;\n}\nfunction planMini(d){\n  const s=(d.serie||[]).map(x=>x.v), up=(d.cambio??0)>=0, c=d.cartera;\n  const extra = c ? `<div class=\"m-hold\">Cartera <b>${eur(c.valor,0)}</b> · ${(c.ganancia??0)>=0?\"+\":\"\"}${eur(c.ganancia,0)}</div>` : \"\";\n  return finMini(\"Plan pensiones\",\"var(--indexa)\",pct(d.cambio??0),\n    [{v:d.cambio1d,suf:\"24h\"},{v:d.cambioSemana,suf:\"7d\"}],s,up?\"#0B8F86\":\"#E0443A\",extra);\n}\n\nconst PAISES_ES={\n \"spain\":\"España\",\"england\":\"Inglaterra\",\"croatia\":\"Croacia\",\"czechia\":\"Chequia\",\"czech republic\":\"Chequia\",\n \"turkiye\":\"Turquía\",\"turkey\":\"Turquía\",\"georgia\":\"Georgia\",\"portugal\":\"Portugal\",\"france\":\"Francia\",\"germany\":\"Alemania\",\n \"italy\":\"Italia\",\"netherlands\":\"Países Bajos\",\"holland\":\"Países Bajos\",\"belgium\":\"Bélgica\",\"switzerland\":\"Suiza\",\n \"sweden\":\"Suecia\",\"denmark\":\"Dinamarca\",\"norway\":\"Noruega\",\"finland\":\"Finlandia\",\"iceland\":\"Islandia\",\"poland\":\"Polonia\",\n \"ukraine\":\"Ucrania\",\"serbia\":\"Serbia\",\"scotland\":\"Escocia\",\"wales\":\"Gales\",\"ireland\":\"Irlanda\",\n \"northern ireland\":\"Irlanda del Norte\",\"greece\":\"Grecia\",\"austria\":\"Austria\",\"hungary\":\"Hungría\",\"romania\":\"Rumanía\",\n \"bulgaria\":\"Bulgaria\",\"slovakia\":\"Eslovaquia\",\"slovenia\":\"Eslovenia\",\"albania\":\"Albania\",\"kosovo\":\"Kosovo\",\n \"bosnia and herzegovina\":\"Bosnia\",\"north macedonia\":\"Macedonia del Norte\",\"montenegro\":\"Montenegro\",\"moldova\":\"Moldavia\",\n \"estonia\":\"Estonia\",\"latvia\":\"Letonia\",\"lithuania\":\"Lituania\",\"belarus\":\"Bielorrusia\",\"russia\":\"Rusia\",\"israel\":\"Israel\",\n \"cyprus\":\"Chipre\",\"malta\":\"Malta\",\"luxembourg\":\"Luxemburgo\",\"andorra\":\"Andorra\",\"san marino\":\"San Marino\",\n \"faroe islands\":\"Islas Feroe\",\"gibraltar\":\"Gibraltar\",\"liechtenstein\":\"Liechtenstein\",\"kazakhstan\":\"Kazajistán\",\n \"armenia\":\"Armenia\",\"azerbaijan\":\"Azerbaiyán\",\"morocco\":\"Marruecos\",\"brazil\":\"Brasil\",\"argentina\":\"Argentina\",\n \"uruguay\":\"Uruguay\",\"colombia\":\"Colombia\",\"mexico\":\"México\",\"united states\":\"Estados Unidos\",\"usa\":\"Estados Unidos\",\n \"japan\":\"Japón\",\"south korea\":\"Corea del Sur\",\"korea republic\":\"Corea del Sur\",\"australia\":\"Australia\",\"canada\":\"Canadá\",\n \"egypt\":\"Egipto\",\"nigeria\":\"Nigeria\",\"senegal\":\"Senegal\",\"ivory coast\":\"Costa de Marfil\",\"algeria\":\"Argelia\",\"tunisia\":\"Túnez\",\n \"saudi arabia\":\"Arabia Saudí\",\"qatar\":\"Catar\",\"china pr\":\"China\",\"china\":\"China\",\"new zealand\":\"Nueva Zelanda\"};\nconst equipoES = n => PAISES_ES[(n||\"\").trim().toLowerCase()] || n;\nconst FAVS=[\"barcel\",\"real madrid\",\"osasuna\"];\nfunction matchRow(p){\n  if(!p) return \"\";\n  if(p.estado===\"sin_partido\"||!p.local) return `<div class=\"nomatch\">${esc(p.equipo)}: sin partido programado</div>`;\n  const fav = n => FAVS.some(f=>(n||\"\").toLowerCase().includes(f)) ? \" fav\" : \"\";\n  let mid;\n  if(p.estado===\"final\") mid=`<b>${p.gl??\"-\"} – ${p.gv??\"-\"}</b><small>Final · ${enDias(p.fecha)}</small>`;\n  else if(p.estado===\"en_juego\") mid=`<b>${p.gl??0} – ${p.gv??0}</b><small><span class=\"live-dot\"></span>En juego</small>`;\n  else mid=`<div class=\"when\">${fmtDT(p.fecha,{weekday:\"short\",day:\"numeric\",month:\"short\"})}</div><small>${fmtDT(p.fecha,{hour:\"2-digit\",minute:\"2-digit\"})} h · ${enDias(p.fecha)}</small>`;\n  const dentro = `<div class=\"team${fav(p.local)}\">${crest(equipoES(p.local),p.escudoL,26)}<span>${esc(equipoES(p.local))}</span></div>\n    <div class=\"score\">${mid}</div>\n    <div class=\"team away${fav(p.visitante)}\">${crest(equipoES(p.visitante),p.escudoV,26)}<span>${esc(equipoES(p.visitante))}</span></div>`;\n  return p.url\n    ? `<a class=\"match lnk\" href=\"${esc(p.url)}\" target=\"_blank\" rel=\"noopener\">${dentro}</a>`\n    : `<div class=\"match\">${dentro}</div>`;\n}\nconst primera = ps => Math.min(...(ps||[]).filter(p=>p&&p.fecha&&p.estado!==\"final\").map(p=>+new Date(p.fecha)).concat(Infinity));\nconst porFecha = ps => (ps||[]).slice().sort((a,b)=>(a&&a.fecha?+new Date(a.fecha):Infinity)-(b&&b.fecha?+new Date(b.fecha):Infinity));\n// Partidos de la selección: siempre los dos primeros y, además, los que se\n// jueguen antes que el primer partido de club que se muestra, hasta cinco.\nfunction espPartidos(d){\n  const e=(d.espana||[]).filter(Boolean);\n  const l=d.liga||{}, c=d.champions||{};\n  const limite = primera([...(l.partidos||[]), ...(c.partidos||[])]);\n  const out=[];\n  for(const p of e){\n    if(out.length>=5) break;\n    if(out.length<2 || (p.fecha && +new Date(p.fecha) < limite)) out.push(p);\n  }\n  return porFecha(out);\n}\nfunction renderFutbol(d){\n  const l=d.liga||{}, c=d.champions||{}, e=espPartidos(d);\n  const compEsp = (e.find(p=>p.competicion) || {}).competicion || \"Selección\";\n  const esp = e.length ? `<section class=\"sport esp\"><div class=\"sport-head\">${I.ball} ${esc(compEsp)}</div>${e.map(matchRow).join(\"\")}</section>` : \"\";\n  const clubes = `<section class=\"sport liga\"><div class=\"sport-head\">${I.ball} LaLiga<small>${esc(l.jornada)}</small></div>${porFecha(l.partidos).map(matchRow).join(\"\")}</section>\n    <section class=\"sport ucl\"><div class=\"sport-head\">${I.stars} Champions League<small>${esc(c.fase)}</small></div>${porFecha(c.partidos).map(matchRow).join(\"\")}</section>`;\n  return primera(e) <= primera([...(l.partidos||[]),...(c.partidos||[])]) ? esp + clubes : clubes + esp;\n}\nfunction tenisSinPartido(torneo){\n  return torneo\n    ? {txt:`Próximo torneo: ${esc(torneo.nombre)}`, sub:`${torneo.lugar?esc(torneo.lugar)+\" · \":\"\"}desde el ${fmtDT(torneo.fecha,{day:\"numeric\",month:\"short\"})} (${enDias(torneo.fecha)})`}\n    : {txt:\"Sin partido confirmado\", sub:\"Tampoco hay torneos anunciados en las próximas semanas\"};\n}\nfunction tenisLine(p){\n  const o={weekday:\"short\",day:\"numeric\",month:\"short\",hour:\"2-digit\",minute:\"2-digit\"};\n  if(p.estado===\"final\") return {txt:`${p.gano?\"Ganó\":\"Perdió\"} ante ${esc(p.rival)}`, sub:`${p.sets?esc(p.sets)+\" · \":\"\"}${fmtDT(p.fecha,{weekday:\"short\",day:\"numeric\",month:\"short\"})} · ${enDias(p.fecha)}`};\n  if(p.estado===\"en_juego\") return {txt:`En juego ante ${esc(p.rival)}`, sub:`${p.sets?esc(p.sets):\"Partido en curso\"}`};\n  if(!p.fecha) return {txt:`Próximo ante ${esc(p.rival)}`, sub:\"Hora por confirmar\"};\n  if(p.horaValida===false) return {txt:`Próximo ante ${esc(p.rival)}`, sub:`${fmtDT(p.fecha,{weekday:\"short\",day:\"numeric\",month:\"short\"})} · Hora por confirmar · ${enDias(p.fecha)}`};\n  return {txt:`Próximo ante ${esc(p.rival)}`, sub:`${fmtDT(p.fecha,o)} · ${enDias(p.fecha)}`};\n}\nfunction tenisRow(p){\n  const l=tenisLine(p);\n  return `<a class=\"tenis-row lnk\" href=\"${esc(p.url||\"https://www.atptour.com/es/scores/current\")}\" target=\"_blank\" rel=\"noopener\">\n      <div class=\"tenis-av\">CA</div>\n      <div><div class=\"tenis-main\">${l.txt}</div><div class=\"tenis-sub\">${l.sub}</div></div>\n      ${p.estado===\"en_juego\"?`<span class=\"gp-tag\" style=\"background:color-mix(in srgb,var(--down) 14%,transparent);color:var(--down)\"><span class=\"live-dot\"></span>En juego</span>`:\"\"}\n    </a>`;\n}\nfunction renderTenis(d){\n  const filas=[d.reciente,d.proximo].filter(Boolean);\n  const cab = filas.length ? esc([filas[0].torneo,filas[0].ronda].filter(Boolean).join(\" · \")) : \"\";\n  const cuerpo = filas.length ? filas.map(tenisRow).join(\"\") : (()=>{\n    const l=tenisSinPartido(d.torneo);\n    return `<a class=\"tenis-row lnk\" href=\"${esc((d.torneo&&d.torneo.url)||\"https://www.atptour.com/es/scores/current\")}\" target=\"_blank\" rel=\"noopener\">\n      <div class=\"tenis-av\">CA</div>\n      <div><div class=\"tenis-main\">${l.txt}</div><div class=\"tenis-sub\">${l.sub}</div></div>\n    </a>`;\n  })();\n  return `<section class=\"sport tenis\"><div class=\"sport-head\">${I.tennis} Tenis · Alcaraz<small>${cab}</small></div>\n    ${cuerpo}</section>`;\n}\nfunction tenisMini(d){\n  const filas=[d.reciente,d.proximo].filter(Boolean);\n  const cuerpo = filas.length\n    ? filas.map(p=>{ const l=tenisLine(p); return `<div class=\"m-gp\"><span><b>${l.txt}</b><small>${p.torneo?esc(p.torneo)+(l.sub?\" · \"+l.sub:\"\"):l.sub}</small></span></div>`; }).join(\"\")\n    : (()=>{ const l=tenisSinPartido(d.torneo); return `<div class=\"m-gp\"><span><b>${l.txt}</b><small>${l.sub}</small></span></div>`; })();\n  return miniGroup(\"tenis\", I.tennis, \"Tenis\", \"Alcaraz\", cuerpo);\n}\nfunction renderF1(d){\n  const gp=(g,tag)=> g ? `<div class=\"gp\">\n      <div class=\"gp-top\"><span class=\"gp-flag\">${g.iso?`<img src=\"https://flagcdn.com/w80/${esc(g.iso)}.png\" alt=\"${esc(g.pais)}\">`:esc(g.bandera)}</span>\n        <div class=\"gp-info\"><div class=\"gp-name\">${esc(g.gp)} <span class=\"gp-tag\">${tag}</span></div>\n          <div class=\"gp-place\">${esc(g.circuito)} · ${esc(g.ciudad)}, ${esc(g.pais)}</div></div></div>\n      <div class=\"gp-times\">\n        <div>Clasificación<b>${fmtDT(g.clasificacion,{weekday:\"short\",day:\"numeric\",month:\"short\",hour:\"2-digit\",minute:\"2-digit\"})}</b><i>${enDias(g.clasificacion)}</i></div>\n        <div>Carrera<b>${fmtDT(g.carrera,{weekday:\"short\",day:\"numeric\",month:\"short\",hour:\"2-digit\",minute:\"2-digit\"})}</b><i>${enDias(g.carrera)}</i></div>\n      </div></div>` : \"\";\n  const pos=(x,cls)=>`<div class=\"podio-row ${cls||\"\"}\"><span class=\"podio-pos ${cls===\"alo\"?\"\":\"p\"+x.pos}\">${x.pos}</span><span>${esc(x.nombre)} <small>· ${esc(x.equipo)}</small></span><small>${esc(x.tiempo||\"\")}</small></div>`;\n  const res = d.resultados ? `<div class=\"podio\">${d.resultados.podio.map(x=>pos(x)).join(\"\")}${d.resultados.alonso && d.resultados.alonso.pos>3 ? pos(d.resultados.alonso,\"alo\") : \"\"}</div>` : \"\";\n  return `<section class=\"sport f1\"><div class=\"sport-head\">${I.flagChk} <span><span style=\"color:#E10600;font-style:italic;font-weight:800\">F1</span> Fórmula 1</span><small>Hora peninsular</small></div>\n    ${gp(d.cercana, d.cercana&&d.cercana.disputada?\"Última\":\"Este fin de semana\")}${res}${gp(d.proxima,\"Próxima\")}</section>`;\n}\n\n/* ================= Loading ================= */\nfunction shell(){\n  for(const k of [\"mundo\",\"pais\",\"marca\",\"navarra\",\"tiempo\",\"btc\",\"plan\"]){\n    const cd=CARDS[k];\n    $(cd.el).innerHTML = (cd.noHead?\"\":cd.head(\"Cargando…\")) + `<div class=\"body\">${skel(cd.noHead?6:4)}</div>`;\n  }\n  $(\"#c-deportes\").innerHTML = `<div class=\"card-head\"><div class=\"ico\" style=\"background:linear-gradient(135deg,#FF4B44,#0B1F5C)\">${I.trophy}</div>\n    <div class=\"grow\"><h2>Deportes</h2><small id=\"sp-stamp\">Cargando…</small></div>\n    <button class=\"icon-btn\" type=\"button\" aria-label=\"Actualizar deportes\" onclick=\"load('futbol',true);load('tenis',true);load('f1',true)\">${I.refresh}</button></div>\n    <div id=\"sp-futbol\" style=\"margin-bottom:12px\">${skel(4)}</div><div id=\"sp-tenis\" style=\"margin-bottom:12px\">${skel(2)}</div><div id=\"sp-f1\">${skel(3)}</div>`;\n}\n\n/* ================= Carga de datos ================= */\nfunction show(key,data){\n  const c=CARDS[key], box=$(c.el); LAST[key]=data;\n  let mini=\"\"; try{ mini=c.mini?c.mini(data):\"\"; }catch(e){ mini=`<div class=\"m-err\">Sin datos</div>`; }\n  const full=c.render(data);\n  const src=(data._viejo?\" · dato anterior\":\"\")+(data.fuente?` · ${esc(data.fuente)}`:\"\");\n  const st = \"Actualizado \" + new Date(data._ts||Date.now()).toLocaleTimeString(\"es-ES\",{hour:\"2-digit\",minute:\"2-digit\",timeZone:TZ});\n  if(c.sub){ box.innerHTML=`<div class=\"v-full\">${full}</div><div class=\"v-mini\">${mini}</div>`; const s=$(\"#sp-stamp\"); if(s) s.textContent=st; }\n  else if(c.noHead) box.innerHTML=`<div class=\"v-full body fx\">${full}</div><div class=\"v-mini\">${mini}</div>`;\n  else box.innerHTML=c.head(st+src)+`<div class=\"v-full body fx\">${full}</div><div class=\"v-mini\">${mini}</div>`;\n  requestAnimationFrame(fitShots);\n}\n\nfunction showError(key,msg){\n  const c=CARDS[key], box=$(c.el);\n  const miniErr=`<div class=\"m-err\">${esc(c.name||\"\")} · sin datos</div>`;\n  if(c.sub) box.innerHTML=`<div class=\"v-full\">${errBox(key,msg)}<button class=\"btn\" style=\"margin-top:8px\" type=\"button\" onclick=\"load('${key}',true)\">Reintentar</button></div><div class=\"v-mini\">${miniErr}</div>`;\n  else if(c.noHead) box.innerHTML=`<div class=\"v-full\"><div class=\"err\"><b>${esc(c.name)}: no se pudieron cargar los titulares.</b>${esc(msg)}. Pulsa el botón de actualizar para reintentarlo.</div></div><div class=\"v-mini\">${miniErr}</div>`;\n  else box.innerHTML=c.head(\"Sin datos\")+`<div class=\"v-full\">${errBox(key,msg)}</div><div class=\"v-mini\">${miniErr}</div>`;\n}\nconst pending=new Set();\nfunction spin(){ $(\"#refreshAll\").classList.toggle(\"spin\", pending.size>0); }\nasync function load(key, fresh){\n  if(pending.has(key)) return; pending.add(key); spin();\n  const c=CARDS[key], box=$(c.el);\n  if(c.sub){ box.innerHTML=skel(3); }\n  else box.innerHTML=(c.noHead?\"\":c.head(\"Cargando…\"))+`<div class=\"body\">${skel(4)}</div>`;\n  try{\n    const ac = typeof AbortController!==\"undefined\" ? new AbortController() : null;\n    const to = ac ? setTimeout(()=>ac.abort(), 20000) : null;\n    const r=await fetch(`/api/${key}${fresh?\"?fresh=1\":\"\"}`,{cache:\"no-store\", signal: ac?ac.signal:undefined}).finally(()=>{ if(to) clearTimeout(to); });\n    const d=await r.json();\n    if(!r.ok||d.error) throw new Error(d.error||(\"Error \"+r.status));\n    show(key,d);\n  }catch(e){ showError(key, e.message||\"Error de conexión\"); }\n  finally{ pending.delete(key); spin(); }\n}\nconst ORDER=[\"mundo\",\"pais\",\"marca\",\"navarra\",\"tiempo\",\"btc\",\"plan\",\"futbol\",\"tenis\",\"f1\"];\nvar AUTO_MS = 600000;\nvar nextAuto = Date.now() + AUTO_MS;\nfunction loadAll(fresh){ nextAuto = Date.now() + AUTO_MS; ORDER.forEach(k=>load(k, fresh===true)); }\n\nconst ICON_MINI=`<svg width=\"18\" height=\"18\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7\"/></svg>`;\nconst ICON_FULL=`<svg width=\"18\" height=\"18\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7\"/></svg>`;\nconst shotRO = typeof ResizeObserver!==\"undefined\" ? new ResizeObserver(es=>{\n  for(const e of es){\n    const inner=e.target.querySelector(\".shot-in\"), w=e.contentRect.width;\n    if(inner && w) inner.style.setProperty(\"--s\", (w/390).toFixed(4));\n  }\n}) : null;\nfunction fitShots(){\n  document.querySelectorAll(\".m-shot\").forEach(el=>{\n    if(shotRO) shotRO.observe(el);\n    const inner=el.querySelector(\".shot-in\"), w=el.clientWidth;\n    if(inner && w) inner.style.setProperty(\"--s\", (w/390).toFixed(4));\n  });\n}\nwindow.addEventListener(\"resize\", fitShots);\nconst LAST={};\nfunction rerenderPapers(){\n  for(const k of [\"mundo\",\"pais\",\"marca\",\"navarra\"]) if(LAST[k]) show(k, LAST[k]);\n}\nlet wasPhone = isPhone();\nwindow.addEventListener(\"resize\", ()=>{\n  const p=isPhone();\n  if(p!==wasPhone){\n    wasPhone=p;\n    let pref=false; try{ pref = localStorage.getItem(\"panel-mode\")===\"mini\"; }catch(e){}\n    setMode(p && pref, false);          // la vista compacta, de momento, solo en móvil\n    rerenderPapers();\n  }\n});\nfunction setMode(mini, persist){\n  document.body.classList.toggle(\"mini\", mini);\n  const b=$(\"#modeBtn\"); b.innerHTML = mini?ICON_FULL:ICON_MINI;\n  b.setAttribute(\"aria-pressed\", String(mini));\n  b.setAttribute(\"aria-label\", mini?\"Cambiar a vista completa\":\"Cambiar a vista mini\");\n  if(persist!==false){ try{ localStorage.setItem(\"panel-mode\", mini?\"mini\":\"full\"); }catch(e){} }\n  rerenderPapers();\n  requestAnimationFrame(fitShots);\n}\n\n$(\"#refreshAll\").addEventListener(\"click\", ()=>loadAll(true));\n$(\"#modeBtn\").addEventListener(\"click\", ()=>setMode(!document.body.classList.contains(\"mini\")));\nlet startMini=false; try{ startMini = localStorage.getItem(\"panel-mode\")===\"mini\"; }catch(e){}\nsetMode(startMini && isPhone(), false);\nconst ringFg = document.querySelector(\".ring-fg\");\nfunction tickRing(){\n  const left = Math.max(0, nextAuto - Date.now());\n  if(ringFg) ringFg.style.strokeDashoffset = (113.1 * (left/AUTO_MS)).toFixed(1);\n  if(left<=0 && !document.hidden && pending.size===0) loadAll(false);\n}\nsetInterval(tickRing, 250); tickRing();\ndocument.addEventListener(\"visibilitychange\", ()=>{ if(!document.hidden) loadAll(false); });\n/* ================= Radar ampliado (Navarra) ================= */\nconst NAV_BBOX = {latMin:41.75, latMax:43.35, lonMin:-2.65, lonMax:-0.65};\nconst NAV_CENTER = {lat:(41.75+43.35)/2, lon:(-2.65+-0.65)/2};\nfunction rlon2tile(lon,z){ return (lon+180)/360*Math.pow(2,z); }\nfunction rlat2tile(lat,z){\n  const la = lat*Math.PI/180;\n  return (1 - Math.log(Math.tan(la)+1/Math.cos(la))/Math.PI)/2*Math.pow(2,z);\n}\nfunction rtile2lon(x,z){ return x/Math.pow(2,z)*360-180; }\nfunction rtile2lat(y,z){\n  const n = Math.pow(2,z);\n  const a = Math.PI*(1-2*y/n);\n  return Math.atan(Math.sinh(a))*180/Math.PI;\n}\nfunction windDir(deg){\n  const dirs=[\"N\",\"NE\",\"E\",\"SE\",\"S\",\"SO\",\"O\",\"NO\"];\n  return dirs[Math.round(((deg%360)+360)%360/45)%8];\n}\nlet rState = null, rPlaying = null, rPinch = null, rDrag = null, rResizeTimer = null, rReconcileTimer = null;\nfunction stopPlay(){\n  if(rPlaying){ clearInterval(rPlaying); rPlaying = null; }\n  const b = $(\"#rbarPlay\"); if(b) b.textContent = \"▶\";\n}\nfunction togglePlay(){\n  if(!rState) return;\n  if(rPlaying){ stopPlay(); return; }\n  const b = $(\"#rbarPlay\"); if(b) b.textContent = \"❚❚\";\n  rPlaying = setInterval(()=>{\n    updateRadarFrame((rState.idx + 1) % rState.frames.length);\n  }, 700);\n}\nfunction clampZFloat(z){\n  return Math.max(rState.minZFloat, Math.min(rState.maxZFloat, z));\n}\nfunction pixelToGeo(px,py){\n  if(!rState) return null;\n  const z = rState.zFloat;\n  const cx = rlon2tile(rState.lon,z), cy = rlat2tile(rState.lat,z);\n  const tx = cx + (px - rState.w/2)/256, ty = cy + (py - rState.h/2)/256;\n  return { lat: rtile2lat(ty,z), lon: rtile2lon(tx,z) };\n}\nfunction geoToPixel(lat,lon){\n  if(!rState) return null;\n  const z = rState.zFloat;\n  const cx = rlon2tile(rState.lon,z), cy = rlat2tile(rState.lat,z);\n  const tx = rlon2tile(lon,z), ty = rlat2tile(lat,z);\n  return { x: rState.w/2 + (tx-cx)*256, y: rState.h/2 + (ty-cy)*256 };\n}\nfunction centerForAnchor(zFloat, anchorLat, anchorLon, screenPx, screenPy){\n  const tx = rlon2tile(anchorLon, zFloat), ty = rlat2tile(anchorLat, zFloat);\n  const cx = tx - (screenPx - rState.w/2)/256;\n  const cy = ty - (screenPy - rState.h/2)/256;\n  return { lat: rtile2lat(cy, zFloat), lon: rtile2lon(cx, zFloat) };\n}\nfunction zoomAroundScreenPoint(deltaZ, px, py){\n  if(!rState) return;\n  const anchor = pixelToGeo(px,py);\n  const newZ = clampZFloat(rState.zFloat + deltaZ);\n  const newCenter = centerForAnchor(newZ, anchor.lat, anchor.lon, px, py);\n  rState.zFloat = newZ; rState.lat = newCenter.lat; rState.lon = newCenter.lon;\n  renderFrame();\n  scheduleReconcile(180);\n}\nfunction buildLayer(name, zL){\n  if(!rState) return;\n  const w = rState.w, h = rState.h;\n  const cx = rlon2tile(rState.lon, zL), cy = rlat2tile(rState.lat, zL);\n  const n = Math.pow(2, zL);\n  const x0 = Math.floor(cx), y0 = Math.floor(cy);\n  const tilesX = Math.ceil(w/(256*0.7))+4, tilesY = Math.ceil(h/(256*0.7))+4;\n  const rx = Math.ceil(tilesX/2), ry = Math.ceil(tilesY/2);\n  let html = \"\";\n  for(let i=-rx;i<=rx;i++){\n    for(let j=-ry;j<=ry;j++){\n      const x = x0+i, y = y0+j;\n      if(y<0 || y>=n) continue;\n      const dx = (x-cx)*256, dy = (y-cy)*256;\n      const op = v => `${v<0?\"-\":\"+\"} ${Math.abs(v).toFixed(1)}px`;\n      const pos = `left:calc(50% ${op(dx)});top:calc(50% ${op(dy)})`;\n      const xx = (x%n+n)%n;\n      if(name===\"base\"){\n        html += `<img class=\"map\" src=\"/tile?t=base&v=2&z=${zL}&x=${xx}&y=${y}\" alt=\"\" loading=\"lazy\" style=\"${pos}\">`;\n      } else {\n        html += `<img class=\"rad\" data-x=\"${xx}\" data-y=\"${y}\" alt=\"\" loading=\"lazy\" style=\"${pos}\">`;\n      }\n    }\n  }\n  const wrap = $(name===\"base\" ? \"#rLayerBase\" : \"#rLayerRadar\");\n  if(wrap) wrap.innerHTML = html;\n  rState.layers[name] = { zL, refLat: rState.lat, refLon: rState.lon, ox:0, oy:0, s:1 };\n  if(name===\"radar\") applyRadarFrame();\n}\nfunction renderLayer(name){\n  if(!rState) return;\n  const L = rState.layers[name]; if(!L) return;\n  const s = Math.pow(2, rState.zFloat - L.zL);\n  const cxRef = rlon2tile(L.refLon, L.zL), cyRef = rlat2tile(L.refLat, L.zL);\n  const cxCur = rlon2tile(rState.lon, L.zL), cyCur = rlat2tile(rState.lat, L.zL);\n  const ox = (cxRef-cxCur)*256*s, oy = (cyRef-cyCur)*256*s;\n  L.ox = ox; L.oy = oy; L.s = s;\n  const wrap = $(name===\"base\" ? \"#rLayerBase\" : \"#rLayerRadar\");\n  if(wrap) wrap.style.transform = `translate(${ox}px,${oy}px) scale(${s})`;\n}\nfunction renderFrame(){\n  if(!rState) return;\n  renderLayer(\"base\"); renderLayer(\"radar\");\n  if(rState.selLat!=null) movePinOnly(rState.selLat, rState.selLon);\n}\nfunction reconcileLayers(){\n  if(!rState) return;\n  const baseZL = Math.max(2, Math.min(19, Math.round(rState.zFloat)));\n  const radarZL = Math.max(2, Math.min(7, Math.round(rState.zFloat)));\n  const Lb = rState.layers.base, Lr = rState.layers.radar;\n  if(!Lb || Lb.zL !== baseZL || Math.abs(Lb.ox)>rState.w*0.5 || Math.abs(Lb.oy)>rState.h*0.5) buildLayer(\"base\", baseZL);\n  if(!Lr || Lr.zL !== radarZL || Math.abs(Lr.ox)>rState.w*0.5 || Math.abs(Lr.oy)>rState.h*0.5) buildLayer(\"radar\", radarZL);\n  renderFrame();\n}\nfunction scheduleReconcile(delay){\n  clearTimeout(rReconcileTimer);\n  rReconcileTimer = setTimeout(reconcileLayers, delay==null?150:delay);\n}\nfunction overBar(px,py){\n  const bar = $(\".rbar\"), map = $(\"#rmap\");\n  if(!bar || !map) return false;\n  const mapRect = map.getBoundingClientRect(), barRect = bar.getBoundingClientRect();\n  const pad = 14;\n  return px >= (barRect.left-mapRect.left-pad) && px <= (barRect.right-mapRect.left+pad)\n      && py >= (barRect.top-mapRect.top-pad) && py <= (barRect.bottom-mapRect.top+pad);\n}\nfunction movePinOnly(lat,lon){\n  if(!rState) return;\n  const p = geoToPixel(lat,lon); if(!p) return;\n  let pin = $(\"#rmapPin\");\n  const map = $(\"#rmap\");\n  if(!pin){ pin = document.createElement(\"span\"); pin.className = \"rpin\"; pin.id = \"rmapPin\"; map.appendChild(pin); }\n  pin.style.left = p.x+\"px\"; pin.style.top = p.y+\"px\";\n}\nfunction applyRadarFrame(){\n  if(!rState || !rState.frames.length) return;\n  const f = rState.frames[rState.idx];\n  document.querySelectorAll(\"#rLayerRadar .rad\").forEach(img=>{\n    const x = img.getAttribute(\"data-x\"), y = img.getAttribute(\"data-y\");\n    const zL = rState.layers.radar ? rState.layers.radar.zL : 7;\n    img.src = `/tile?t=radar&p=${encodeURIComponent(f.path)}&z=${zL}&x=${x}&y=${y}`;\n  });\n}\nfunction setupSlider(){\n  const slider = $(\"#rbarSlider\"); if(!slider || !rState) return;\n  slider.min = 0; slider.max = Math.max(0, rState.frames.length - 1);\n  const pastLen = rState.frames.filter(f=>f.tipo!==\"fc\").length;\n  const pct = rState.frames.length>1 ? (pastLen-1)/(rState.frames.length-1)*100 : 100;\n  slider.style.background = `linear-gradient(to right, rgba(47,126,216,.65) 0%, rgba(47,126,216,.65) ${pct}%, rgba(95,182,90,.5) ${pct}%, rgba(95,182,90,.5) 100%)`;\n}\nfunction updateRadarFrame(i){\n  if(!rState || !rState.frames.length) return;\n  rState.idx = ((i % rState.frames.length) + rState.frames.length) % rState.frames.length;\n  applyRadarFrame();\n  const slider = $(\"#rbarSlider\"); if(slider) slider.value = rState.idx;\n  const f = rState.frames[rState.idx];\n  const d = new Date(f.hora);\n  const hhmm = d.toLocaleTimeString(\"es-ES\",{hour:\"2-digit\",minute:\"2-digit\"});\n  const lbl = $(\"#rbarLbl\"); if(lbl) lbl.textContent = (f.tipo===\"fc\"?\"Previsión \":\"\") + hhmm;\n}\nfunction sideRainbow(p){\n  const w = (I.wind||\"\"), r = (I.rain||\"\");\n  return `\n    <div class=\"ricon\">${wIcon(p.codigo,40,p.esDeDia)}<div><b>${Math.round(p.temp)}°</b><small>Sensación ${Math.round(p.sensacion)}° · ${esc(p.estado)}</small></div></div>\n    <div class=\"rstats\">\n      <div>${r} <b>${p.lluvia} mm</b><small>Ahora</small></div>\n      <div>${r} <b>${p.acumulado24h} mm</b><small>Acum. 24h</small></div>\n      <div>${r} <b>${p.acumulado48h} mm</b><small>Acum. 48h</small></div>\n      <div>${w} <b>${Math.round(p.viento)} km/h</b><small>Viento ${windDir(p.direccionViento)}</small></div>\n      <div><b>${p.humedad}%</b><small>Humedad</small></div>\n      <div><b>${p.lat.toFixed(3)}, ${p.lon.toFixed(3)}</b><small>Coordenadas</small></div>\n    </div>`;\n}\nfunction selectPoint(lat, lon, nombre){\n  if(rState){ rState.selLat = lat; rState.selLon = lon; }\n  movePinOnly(lat, lon);\n  const title = $(\"#rsideTitle\"), body = $(\"#rsideBody\");\n  if(title) title.textContent = nombre || \"Punto seleccionado\";\n  if(body) body.innerHTML = `<div class=\"rloading\">Cargando…</div>`;\n  fetch(`/api/punto?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`).then(r=>r.json()).then(p=>{\n    if(p.error) throw new Error(p.error);\n    if(body) body.innerHTML = sideRainbow(p);\n  }).catch(()=>{ if(body) body.innerHTML = `<div class=\"m-err\">No se pudo cargar el dato</div>`; });\n}\nfunction openRadarModal(){\n  const modal = $(\"#radarModal\"); if(!modal) return;\n  modal.hidden = false;\n  document.body.style.overflow = \"hidden\";\n  requestAnimationFrame(()=>{\n    const wrap = $(\"#rmap\"); if(!wrap) return;\n    const w = wrap.clientWidth || Math.round(window.innerWidth*0.9*0.6);\n    const h = wrap.clientHeight || Math.round(window.innerHeight*0.9);\n    const bboxH = (rlat2tile(NAV_BBOX.latMin,7) - rlat2tile(NAV_BBOX.latMax,7)) * 256;\n    const fitZFloat = 7 + Math.log2(h / bboxH);\n    rState = {\n      lat: NAV_CENTER.lat, lon: NAV_CENTER.lon, zFloat: fitZFloat,\n      w, h,\n      minZFloat: Math.max(5, fitZFloat-1.5), maxZFloat: Math.min(17, fitZFloat+6),\n      layers: {}, frames: [], idx: 0, selLat: null, selLon: null\n    };\n    const d = (LAST.tiempo || (window.__DATA||{}).tiempo || {});\n    const radar = d.radar || {};\n    const past = (radar.past||[]).map(f=>({path:f.path, hora:f.hora, tipo:\"past\"}));\n    const nowcast = (radar.nowcast||[]).map(f=>({path:f.path, hora:f.hora, tipo:\"fc\"}));\n    rState.frames = past.concat(nowcast);\n    if(!rState.frames.length && radar.path){ rState.frames = [{path:radar.path, hora:radar.hora||Date.now(), tipo:\"past\"}]; }\n    rState.idx = past.length ? past.length - 1 : 0;\n    buildLayer(\"base\", Math.max(2, Math.min(19, Math.round(fitZFloat))));\n    buildLayer(\"radar\", Math.max(2, Math.min(7, Math.round(fitZFloat))));\n    renderFrame();\n    setupSlider();\n    updateRadarFrame(rState.idx);\n    selectPoint(PAMPLONA.lat, PAMPLONA.lon, \"Pamplona\");\n  });\n}\nfunction closeRadarModal(){\n  stopPlay();\n  const modal = $(\"#radarModal\"); if(modal) modal.hidden = true;\n  document.body.style.overflow = \"\";\n}\nfunction mapPointerDown(clientX, clientY){\n  rDrag = { x: clientX, y: clientY, lat: rState.lat, lon: rState.lon, moved: false };\n  const map = $(\"#rmap\"); if(map) map.classList.add(\"dragging\");\n}\nfunction mapPointerMove(clientX, clientY){\n  if(!rDrag || !rState) return;\n  const dxPx = clientX - rDrag.x, dyPx = clientY - rDrag.y;\n  if(!rDrag.moved && Math.hypot(dxPx,dyPx) > 4) rDrag.moved = true;\n  if(!rDrag.moved) return;\n  const z = rState.zFloat;\n  const cx0 = rlon2tile(rDrag.lon,z), cy0 = rlat2tile(rDrag.lat,z);\n  const tx = cx0 - dxPx/256, ty = cy0 - dyPx/256;\n  rState.lon = rtile2lon(tx,z); rState.lat = rtile2lat(ty,z);\n  renderFrame();\n  scheduleReconcile(150);\n}\nfunction mapPointerUp(){\n  const map = $(\"#rmap\"); if(map) map.classList.remove(\"dragging\");\n  const wasDrag = !!(rDrag && rDrag.moved);\n  const start = rDrag;\n  rDrag = null;\n  scheduleReconcile(60);\n  return { wasDrag, start };\n}\ndocument.addEventListener(\"click\", ev=>{\n  const lnk = ev.target.closest(\".radar.lnk\");\n  if(lnk){ ev.preventDefault(); openRadarModal(); return; }\n  if(ev.target.closest(\"#radarClose\") || ev.target === $(\"#radarModal\")){ closeRadarModal(); return; }\n  if(ev.target.closest(\"#rbarPlay\")){ togglePlay(); return; }\n  if(ev.target.closest(\"#rzIn\")){ zoomAroundScreenPoint(0.6, rState.w/2, rState.h/2); return; }\n  if(ev.target.closest(\"#rzOut\")){ zoomAroundScreenPoint(-0.6, rState.w/2, rState.h/2); return; }\n});\ndocument.addEventListener(\"input\", ev=>{\n  if(ev.target && ev.target.id === \"rbarSlider\"){ stopPlay(); updateRadarFrame(parseInt(ev.target.value,10)); }\n});\ndocument.addEventListener(\"keydown\", ev=>{\n  if(ev.key===\"Escape\"){ const modal=$(\"#radarModal\"); if(modal && !modal.hidden) closeRadarModal(); }\n});\ndocument.addEventListener(\"mousedown\", ev=>{\n  if(!rState || ev.button!==0) return;\n  if(ev.target.closest(\".rbar\") || ev.target.closest(\".rmap-zoom\")) return;\n  if(ev.target.closest(\"#rmap\")) mapPointerDown(ev.clientX, ev.clientY);\n});\ndocument.addEventListener(\"mousemove\", ev=>{ if(rDrag) mapPointerMove(ev.clientX, ev.clientY); });\ndocument.addEventListener(\"mouseup\", ev=>{\n  if(!rDrag) return;\n  const { wasDrag, start } = mapPointerUp();\n  if(!wasDrag && rState){\n    const map = $(\"#rmap\");\n    if(map){\n      const rect = map.getBoundingClientRect();\n      const px = start.x - rect.left, py = start.y - rect.top;\n      if(!overBar(px,py)){ const ll = pixelToGeo(px,py); if(ll) selectPoint(ll.lat, ll.lon, \"Punto seleccionado\"); }\n    }\n  }\n});\ndocument.addEventListener(\"wheel\", ev=>{\n  if(!rState || !ev.target.closest(\"#rmap\")) return;\n  if(ev.target.closest(\".rbar\") || ev.target.closest(\".rmap-zoom\")) return;\n  ev.preventDefault();\n  const map = $(\"#rmap\"), rect = map.getBoundingClientRect();\n  const px = ev.clientX - rect.left, py = ev.clientY - rect.top;\n  zoomAroundScreenPoint(ev.deltaY<0 ? 0.35 : -0.35, px, py);\n}, {passive:false});\ndocument.addEventListener(\"touchstart\", ev=>{\n  if(!rState) return;\n  if(ev.target.closest(\".rbar\") || ev.target.closest(\".rmap-zoom\")) return;\n  if(!ev.target.closest(\"#rmap\")) return;\n  if(ev.touches.length===1){\n    mapPointerDown(ev.touches[0].clientX, ev.touches[0].clientY);\n  } else if(ev.touches.length===2){\n    rDrag = null;\n    const map = $(\"#rmap\"), rect = map.getBoundingClientRect();\n    const [a,b] = ev.touches;\n    const midX = (a.clientX+b.clientX)/2 - rect.left, midY = (a.clientY+b.clientY)/2 - rect.top;\n    const anchor = pixelToGeo(midX, midY);\n    rPinch = { dist: Math.hypot(a.clientX-b.clientX, a.clientY-b.clientY), startZFloat: rState.zFloat, anchorLat: anchor.lat, anchorLon: anchor.lon };\n  }\n}, {passive:true});\ndocument.addEventListener(\"touchmove\", ev=>{\n  if(rPinch && ev.touches.length===2 && rState){\n    ev.preventDefault();\n    const map = $(\"#rmap\"), rect = map.getBoundingClientRect();\n    const [a,b] = ev.touches;\n    const dist = Math.hypot(a.clientX-b.clientX, a.clientY-b.clientY);\n    const midX = (a.clientX+b.clientX)/2 - rect.left, midY = (a.clientY+b.clientY)/2 - rect.top;\n    const newZ = clampZFloat(rPinch.startZFloat + Math.log2(dist/rPinch.dist));\n    const newCenter = centerForAnchor(newZ, rPinch.anchorLat, rPinch.anchorLon, midX, midY);\n    rState.zFloat = newZ; rState.lat = newCenter.lat; rState.lon = newCenter.lon;\n    renderFrame();\n    scheduleReconcile(150);\n    return;\n  }\n  if(rDrag && ev.touches.length===1){\n    ev.preventDefault();\n    mapPointerMove(ev.touches[0].clientX, ev.touches[0].clientY);\n  }\n}, {passive:false});\ndocument.addEventListener(\"touchend\", ev=>{\n  if(ev.touches.length<2) rPinch = null;\n  if(ev.touches.length===0 && rDrag){\n    const { wasDrag, start } = mapPointerUp();\n    if(!wasDrag && rState){\n      const map = $(\"#rmap\");\n      if(map){\n        const rect = map.getBoundingClientRect();\n        const px = start.x - rect.left, py = start.y - rect.top;\n        if(!overBar(px,py)){ const ll = pixelToGeo(px,py); if(ll) selectPoint(ll.lat, ll.lon, \"Punto seleccionado\"); }\n      }\n    }\n  }\n});\nwindow.addEventListener(\"resize\", ()=>{\n  const modal = $(\"#radarModal\");\n  if(!modal || modal.hidden || !rState) return;\n  clearTimeout(rResizeTimer);\n  rResizeTimer = setTimeout(()=>{\n    const wrap = $(\"#rmap\"); if(!wrap || !rState) return;\n    const w = wrap.clientWidth, h = wrap.clientHeight;\n    if(Math.abs(w-rState.w)<40 && Math.abs(h-rState.h)<40) return;\n    rState.w = w; rState.h = h;\n    reconcileLayers();\n  }, 250);\n});\nshell();\nconst D0=window.__DATA||{};\nORDER.forEach(k=>{ if(D0[k]) show(k,D0[k]); else load(k); });\n</script>\n</body>\n</html>\n";