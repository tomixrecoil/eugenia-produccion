/* TRACKER (31/12, Tomix): un solo contador del embudo orgánico, que se ve en la pestaña Tracker y en el
 * personaje Tracker de la oficina. Solo cantidades: ni mails, ni nombres, ni teléfonos salen de acá.
 * Cada fila es [día, curso, origen, paso, cantidad]; los filtros se aplican sobre estas filas. */
export const PASOS = [["vistas", "Vistas de los reels"], ["visitas", "Visitas a la página"], ["lista", "Abrieron la lista gratis"],
  ["pago", "Tocaron pagar"], ["wa", "Tocaron WhatsApp"], ["mensajes", "Mandaron el mensaje"],
  ["carritos", "Dejaron sus datos sin comprar"], ["mails", "Con mail de recuperación"], ["ventas", "Ventas"]];
export const CURSOS = { hidroponia: "Hidroponía", bonsai: "Bonsái", terrarios: "Terrarios", herbologia: "Plantas", varios: "Varios" };
const CURSO_RE = [["hidroponia", /hidro/], ["bonsai", /bons[aá]i/], ["terrarios", /terrario/], ["herbologia", /herbolog|plantas? medicinal/]];
const cursoDe = (t) => (CURSO_RE.find(([, re]) => re.test(String(t || "").toLowerCase())) || ["varios"])[0];

export function origenDe(sck) {
  const s = String(sck || "").toLowerCase();
  for (const [re, n] of [[/^historia/, "Historias"], [/^ig-bio/, "Perfil de Instagram"], [/^ig-(priv|dm|g-)/, "Privados de Instagram"],
    [/^fb-(priv|g-)|^meta-coment/, "Privados de Facebook"], [/^ig-/, "Reels de Instagram"], [/^fb-/, "Posts de Facebook"], [/^meta-ads/, "Anuncios"],
    [/^mail/, "Mails"], [/^whapp|^wa-/, "WhatsApp"], [/^salida/, "Cartel de salida"], [/^web-g/, "Página de la lista"], [/^(directo|web-|$)/, "Directo"]])
    if (re.test(s)) return n;
  return "Otros";
}

const dia = (ms) => new Date(ms - 3 * 3600e3).toISOString().slice(0, 10);   // día de Argentina

export function filasTracker({ visitas, ig, fb, mensajes, lista, enviados, ventas }) {
  const F = new Map(), R = {};
  const suma = (d, c, o, p, n) => { if (d && n > 0) { const k = [d, c, o, p].join("|"); F.set(k, (F.get(k) || 0) + n); } };
  for (const [d, pags] of Object.entries(visitas || {})) for (const [pag, x] of Object.entries(pags || {})) {
    const c = cursoDe(pag);
    for (const [s, n] of Object.entries(x.sck || {})) suma(d, c, origenDe(s), pag.startsWith("g-") ? "lista" : "visitas", n);
    for (const [ev, paso] of [["checkout", "pago"], ["whatsapp", "wa"]])
      for (const [s, n] of Object.entries((x.clics_sck || {})[ev] || {})) suma(d, c, origenDe(s), paso, n);
    if (x.robots) R[d] = (R[d] || 0) + x.robots;
  }
  for (const [M, o] of [[ig, "Reels de Instagram"], [fb, "Posts de Facebook"]]) for (const r of Object.values((M && M.reels) || {})) {
    const t = Date.parse(String(r.pub || "").replace(/([+-]\d\d)(\d\d)$/, "$1:$2"));
    if (t) suma(dia(t), cursoDe(r.nicho), o, "vistas", Number(r.views) || 0);
  }
  for (const [d, cs] of Object.entries((mensajes && mensajes.dias) || {})) for (const [c, ss] of Object.entries(cs))
    for (const [s, n] of Object.entries(ss)) suma(d, CURSOS[c] ? c : "varios", origenDe(s), "mensajes", n);
  // Carritos reales: los que avisa Hotmart. Lo importado en bloque (año nuevo, listas viejas sin fecha) no es un carrito.
  const conMail = new Set((enviados || []).map((x) => String(x).split("|")[0].toLowerCase())), visto = new Set();
  for (const x of lista || []) {
    if (x.seg !== "webhook" || !(Number(x.ts) > 0)) continue;
    const c = cursoDe(x.producto), d = dia(Number(x.ts)), m = String(x.email || "").toLowerCase(), k = d + c + m;
    if (visto.has(k)) continue;
    visto.add(k); suma(d, c, "Sin dato", "carritos", 1);
    if (conMail.has(m)) suma(d, c, "Sin dato", "mails", 1);
  }
  const tx = new Set();
  for (const v of ventas || []) {
    // Solo los 4 cursos: los agregados del mismo pago vienen en otra fila y no son otra venta.
    if (!["APPROVED", "COMPLETE"].includes(v.estado) || !(Number(v.ts) > 0) || tx.has(v.tx) || !/curso completo|capacitacion completa|desde cero/i.test(v.producto || "")) continue;
    if (v.tx) tx.add(v.tx);
    suma(dia(Number(v.ts)), cursoDe(v.producto), v.sck ? origenDe(v.sck) : "Sin dato", "ventas", 1);
  }
  return { filas: [...F].map(([k, n]) => [...k.split("|"), n]).sort((a, b) => (a[0] < b[0] ? -1 : 1)), robots: R };
}

// Totales por paso desde un día (lo que cuenta el personaje de la oficina).
export const totales = (filas, desde) => { const t = {}; for (const [d, , , p, n] of filas) if (d >= desde) t[p] = (t[p] || 0) + n; return t; };
export const enTexto = (t) => `${(t.vistas || 0).toLocaleString("es-AR")} vistas → ${t.visitas || 0} visitas → ${t.pago || 0} tocaron pagar · ${t.wa || 0} WhatsApp → ${t.ventas || 0} ${t.ventas === 1 ? "venta" : "ventas"}`;

export const PAGINA_TRACKER = (icono, barra) => `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Tracker · Eugenia</title>${icono}
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;700&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
<style>
:root{--bg:#07050f;--panel:rgba(255,255,255,.04);--line:rgba(255,255,255,.1);--txt:#f4f1ff;--mut:#a7a1c4;--violeta:#8b5cf6;--cian:#22d3ee;color-scheme:dark}
*{box-sizing:border-box}body{margin:0;color:var(--txt);font:15px/1.5 Inter,system-ui,sans-serif;min-height:100vh;background:var(--bg)}
main{max-width:1180px;margin:0 auto;padding:28px 20px 96px}h1,h2{font-family:"Space Grotesk",Inter,sans-serif;margin:0;letter-spacing:-.01em}
h1{font-size:clamp(28px,4vw,42px);line-height:1.05}h2{font-size:20px;margin:36px 0 8px}.nota{color:var(--mut);margin:8px 0 0;max-width:72ch;font-size:13.5px}
.filtros{display:flex;flex-wrap:wrap;gap:10px;margin:22px 0}.filtros label{color:var(--mut);font-size:13px;display:grid;gap:4px}
select,input{font:inherit;color:var(--txt);background:#141024;border:1px solid var(--line);border-radius:10px;padding:8px 10px;min-height:40px}
.pasos{list-style:none;margin:0;padding:0;border-top:1px solid var(--line)}
.pasos li{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 16px;padding:12px 0;border-bottom:1px solid var(--line);align-items:baseline}
.pasos b{text-align:right;font:700 28px/1 "Space Grotesk",sans-serif;font-variant-numeric:tabular-nums}.pasos small{color:var(--mut);font-size:13px}.pasos small:last-child{text-align:right}
.pasos .venta b{color:var(--cian)}.tabla{overflow-x:auto}table{width:100%;border-collapse:collapse;font-size:14px;font-variant-numeric:tabular-nums}
th,td{text-align:right;padding:9px 10px;border-bottom:1px solid var(--line);white-space:nowrap}th{color:var(--mut);font-weight:500}th:first-child,td:first-child{text-align:left}
:focus-visible{outline:2px solid var(--cian);outline-offset:2px}.embed #eu-barra{display:none!important}
</style></head><body><main>
<h1>Tracker</h1><p class="nota" id="cuando">Cargando…</p>
<div class="filtros"><label>Curso<select id="curso"></select></label><label>De dónde vino<select id="origen"></select></label>
<label>Período<select id="rango"><option value="0">Hoy</option><option value="6" selected>Últimos 7 días</option><option value="29">Últimos 30 días</option><option value="">Elegir fechas</option></select></label>
<label>Desde<input type="date" id="desde"></label><label>Hasta<input type="date" id="hasta"></label></div>
<ol class="pasos" id="pasos"></ol>
<h2>Por curso</h2><div class="tabla"><table id="tcurso"></table></div>
<h2>Por origen</h2><div class="tabla"><table id="torigen"></table></div>
<p class="nota">Las vistas se cuentan en el día en que salió el reel y tardan uno o dos días en leerse. Los mensajes mandados y las visitas sin robots se miden desde el 31/12: antes, los posts traían visitas de robots. Hotmart no dice de dónde vino un carrito: figura "Sin dato".</p>
<p class="nota" id="robots"></p>
</main>${barra}<script>
if(new URLSearchParams(location.search).has("embed"))document.documentElement.classList.add("embed");
const $=(i)=>document.getElementById(i),e=(s)=>String(s??"").replace(/[&<>"]/g,(c)=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c])),num=(n)=>(n||0).toLocaleString("es-AR");
let D;
const corre=(d,n)=>{const t=new Date(d+"T12:00:00Z");t.setUTCDate(t.getUTCDate()-n);return t.toISOString().slice(0,10)};
function pintar(){
  const c=$("curso").value,o=$("origen").value,a=$("desde").value,z=$("hasta").value;
  const f=D.filas.filter((x)=>x[0]>=a&&x[0]<=z&&(!c||x[1]===c)&&(!o||x[2]===o)),T={},C={},O={};
  for(const [,cu,or,p,n] of f){T[p]=(T[p]||0)+n;(C[cu]??={})[p]=(C[cu]?.[p]||0)+n;(O[or]??={})[p]=(O[or]?.[p]||0)+n}
  const cada=(n,b,txt)=>b?(n/b*100).toLocaleString("es-AR",{maximumFractionDigits:n/b<.01?2:1})+"% "+txt:"";
  const rel={visitas:()=>cada(T.visitas||0,T.vistas,"de las vistas"),pago:()=>cada(T.pago||0,T.visitas,"de las visitas"),wa:()=>cada(T.wa||0,T.visitas,"de las visitas"),mensajes:()=>a<"2026-12-31"?"se mide desde el 31/12":cada(T.mensajes||0,T.wa,"de los que tocaron WhatsApp"),mails:()=>cada(T.mails||0,T.carritos,"de los carritos"),ventas:()=>cada(T.ventas||0,T.pago,"de los que tocaron pagar")};
  $("pasos").innerHTML=D.pasos.map(([k,n])=>'<li class="'+(k==="ventas"?"venta":"")+'"><span>'+e(n)+'</span><b>'+num(T[k])+'</b>'+(rel[k]&&rel[k]()?'<small></small><small>'+rel[k]()+'</small>':'')+'</li>').join("");
  const tabla=(X,nom)=>'<thead><tr><th>'+nom+'</th>'+D.pasos.map(([,n])=>'<th>'+e(n)+'</th>').join("")+'</tr></thead><tbody>'+(Object.entries(X).sort((p,q)=>(q[1].ventas||0)-(p[1].ventas||0)||(q[1].visitas||0)-(p[1].visitas||0)).map(([k,t])=>'<tr><td>'+e(D.cursos[k]||k)+'</td>'+D.pasos.map(([p])=>'<td>'+(t[p]?num(t[p]):"·")+'</td>').join("")+'</tr>').join("")||'<tr><td>Sin datos en estas fechas</td></tr>')+'</tbody>';
  $("tcurso").innerHTML=tabla(C,"Curso");$("torigen").innerHTML=tabla(O,"Origen");
  const r=Object.entries(D.robots).filter(([d])=>d>=a&&d<=z).reduce((s,[,n])=>s+n,0);$("robots").textContent=r?num(r)+" visitas de robots quedaron afuera de la cuenta.":"";
}
function rango(){const n=$("rango").value;if(n!==""){$("hasta").value=D.hoy;$("desde").value=corre(D.hoy,+n)}pintar()}
async function cargar(){
  const r=await fetch("/api/tracker");if(r.status===401){top.location.href="/login";return}
  if(!r.ok)throw new Error("error "+r.status);const nuevo=!D;D=await r.json();
  $("cuando").textContent="Actualizado "+D.cuando+", hora de Argentina.";
  if(nuevo){$("curso").innerHTML='<option value="">Todos</option>'+Object.entries(D.cursos).map(([k,n])=>'<option value="'+k+'">'+e(n)+'</option>').join("");
    $("origen").innerHTML='<option value="">Todos</option>'+[...new Set(D.filas.map((x)=>x[2]))].sort().map((n)=>'<option>'+e(n)+'</option>').join("");
    $("rango").onchange=rango;for(const i of ["curso","origen"])$(i).onchange=pintar;for(const i of ["desde","hasta"])$(i).onchange=()=>{$("rango").value="";pintar()};}
  rango();
}
cargar().catch((x)=>{$("cuando").textContent="No pude cargar los datos: "+x.message+". Probá recargar."});
setInterval(()=>cargar().catch(()=>{}),120000);
</script></body></html>`;
