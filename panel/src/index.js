/**
 * eugenia-panel — el panel de Eugenia en la web, sin la PC (Tomix, 01/11/2026).
 *
 * Sirve la misma interfaz que la app de escritorio (public/index.html, copiada de
 * templates/dashboard.html por armar_panel_web.py) y responde la parte de /api/* que
 * no necesita la PC, leyendo R2 y preguntándole al Worker de producción por el
 * service binding PROD. Lo que sí necesita la PC devuelve 503 con un aviso.
 *
 * Cada ruta replica la de webapp.py del mismo nombre: si algo cambia allá, revisar acá.
 * Ver analisis/PANEL_WEB.md.
 */
import { REGLAS_NICHO, PAISES_PRECIOS, FUENTES_TEXTO, PROMPTS_NICHO } from "./meta.js";
import { NOMBRE_NICHO, normalizarNicho, fuentesDetalle, aYaml, deYaml, entradaWa, pyJson } from "./nicho.js";
import { filasTracker, totales, enTexto, PASOS, CURSOS, PAGINA_TRACKER } from "./tracker.js";

const COOKIE = "eugenia_sesion";
const SESION_DIAS = 30;
const BLOQUEO_MAX = 10;               // intentos fallidos por IP...
const BLOQUEO_VENTANA_MS = 15 * 60e3; // ...en esta ventana, y bloqueo por lo mismo
const SOLO_PC = "Esto solo anda desde la app de la PC";

// ---- BÓVEDA DE CREDENCIALES (rediseño 02/11, ver boveda.py y analisis/REDISENO_0211.md)
// Todas las claves, cifradas (AES-GCM) en R2. El panel las muestra en Credenciales, las
// guarda, y además las usa él mismo (pisan a sus propios secrets). El Worker de
// producción, GitHub (la bóveda chica) y la PC leen de acá.
const BOVEDA = "panel/boveda.json";
const BOVEDA_PRODUCCION = "panel/boveda_produccion.json";
// YouTube (02/11/2026): la subida de Shorts corre en GitHub y lee de la bóveda chica.
const PRODUCCION = /^(GEMINI_API_KEY(_\d+)?|GEMINI_MODEL|ELEVENLABS_API_KEY(_\d+)?|YT_CLIENT_ID|YT_CLIENT_SECRET|YT_REFRESH_[A-Z0-9_]+)$/;
const PROPIAS_DEL_PANEL = new Set(["PANEL_PASS", "SESSION_SECRET", "BOVEDA_KEY", "BOVEDA_PRODUCCION_KEY"]);
const b64a = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
const ab64 = (u8) => btoa(String.fromCharCode(...new Uint8Array(u8)));
let bovedaCache = { ts: 0, vals: null };

async function llaveAes(b64) {
  return crypto.subtle.importKey("raw", b64a(b64), "AES-GCM", false, ["encrypt", "decrypt"]);
}

async function leerBoveda(env, fresca = false) {
  if (!env.BOVEDA_KEY) return {};
  if (!fresca && bovedaCache.vals && Date.now() - bovedaCache.ts < 60e3) return bovedaCache.vals;
  const caja = await leerJson(env, BOVEDA, null);
  if (!caja) return {};
  const plano = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64a(caja.iv) }, await llaveAes(env.BOVEDA_KEY), b64a(caja.ct));
  bovedaCache = { ts: Date.now(), vals: JSON.parse(new TextDecoder().decode(plano)) };
  return bovedaCache.vals;
}

async function cifrar(datos, b64) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await llaveAes(b64), new TextEncoder().encode(JSON.stringify(datos)));
  return { v: 1, iv: ab64(iv), ct: ab64(ct) };
}

async function escribirBoveda(env, datos) {
  const limpio = Object.fromEntries(Object.entries(datos).filter(([k, v]) => !PROPIAS_DEL_PANEL.has(k) && String(v ?? "").trim()));
  const prod = Object.fromEntries(Object.entries(limpio).filter(([k]) => PRODUCCION.test(k)));
  await escribirJson(env, BOVEDA, await cifrar(limpio, env.BOVEDA_KEY));
  await escribirJson(env, BOVEDA_PRODUCCION, await cifrar(prod, env.BOVEDA_PRODUCCION_KEY));
  bovedaCache = { ts: Date.now(), vals: limpio };
  return limpio;
}

// El env del panel con las claves de la bóveda encima (hereda los bindings).
async function conBoveda(env) {
  let b = {};
  try { b = await leerBoveda(env); } catch (e) { console.warn("[boveda]", String(e).slice(0, 120)); }
  const extra = Object.fromEntries(Object.entries(b).filter(([k, v]) => !PROPIAS_DEL_PANEL.has(k) && String(v ?? "").trim()));
  return Object.keys(extra).length ? Object.assign(Object.create(env), extra) : env;
}

export default {
  async fetch(req, env, ctx) {
    env = await conBoveda(env);
    const url = new URL(req.url);
    try {
      if (url.pathname === "/favicon.webp" || url.pathname === "/favicon.ico") {
        return env.ASSETS.fetch(new Request(new URL("/tower/logo.webp", url)));   // el ícono de Eugenia (la daga de Agent Tower)
      }
      // (30/12) Resumen de la mañana de Sylvana (Apps Script "Resumen Sylvana"): solo cantidades de las
      // últimas 24 h, sin mails, nombres ni teléfonos. Entra con su clave (secreto RESUMEN_DIA_KEY).
      if (url.pathname === "/api/resumen-dia") {
        const enc = new TextEncoder();
        if (!env.RESUMEN_DIA_KEY || !igualesSeguro(enc.encode(req.headers.get("x-resumen-clave") || ""), enc.encode(env.RESUMEN_DIA_KEY)))
          return json({ error: "No" }, 401);
        return json(await resumenDia(env));
      }
      if (url.pathname === "/login") return await login(req, env);
      if (url.pathname === "/salir") {
        return new Response(null, { status: 302, headers: {
          Location: "/login", "Set-Cookie": `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax` } });
      }
      // Agent Tower (analisis/AGENT_TOWER.md): el Castillo entra con su clave, sin sesión.
      if (["/api/torre", "/api/torre/metricas", "/api/produccion"].includes(url.pathname) && env.TORRE_KEY) {
        const enc = new TextEncoder();
        if (igualesSeguro(enc.encode(req.headers.get("x-torre-key") || ""), enc.encode(env.TORRE_KEY))) {
          return json(url.pathname === "/api/torre" ? await torreCacheada(env, ctx)
            : url.pathname === "/api/produccion" ? await produccion(env) : await torreMetricas(env));
        }
      }
      // Los botones de Agent Tower: clave aparte de la de mirar (TORRE_CONTROL_KEY).
      if (url.pathname === "/api/torre/accion" && req.method === "POST" && env.TORRE_CONTROL_KEY) {
        const enc = new TextEncoder();
        if (igualesSeguro(enc.encode(req.headers.get("x-torre-control") || ""), enc.encode(env.TORRE_CONTROL_KEY))) {
          return json(await torreAccion(env, await req.json().catch(() => ({}))));
        }
      }
      if (!(await sesionValida(req, env))) {
        if (url.pathname.startsWith("/api/")) return json({ ok: false, error: "sesión vencida, volvé a entrar" }, 401);
        return new Response(null, { status: 302, headers: { Location: "/login" } });
      }
      if (url.pathname.startsWith("/api/")) return await api(req, env, url, ctx);
      // Cualquier otra ruta es la interfaz (no tiene otras páginas).
      // El tablero de producción (09/12): una página aparte, con la misma sesión del panel.
      // Todo en una sola página (09/12, Tomix: "que estas 2 páginas sean 1"): el panel, el
      // tablero de producción y la oficina de Agent Tower comparten sesión y la misma barra.
      const html = (cuerpo) => new Response(cuerpo, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
      if (url.pathname === "/produccion") return html(PAGINA_PRODUCCION);
      if (url.pathname === "/tracker") return html(PAGINA_TRACKER(ICONO, barra(ABAJO, "/tracker")));
      if (url.pathname === "/oficina") return html(PAGINA_OFICINA);
      if (url.pathname.startsWith("/tower/")) return env.ASSETS.fetch(req);   // Agent Tower compilado (public/tower)
      // Las pantallas de Vértice (Roles y la sala de mensajes del Castillo), adentro de esta página.
      if (url.pathname.startsWith("/vertice/") || url.pathname.startsWith("/img/")) return await vertice(req, env, url);
      const panel = await env.ASSETS.fetch(new Request(new URL("/", url), req));
      return new HTMLRewriter().on("head", { element(e) { e.append(ICONO, { html: true }); } })
        .on("body", { element(e) { e.append(barra(ABAJO, "/"), { html: true }); } }).transform(panel);
    } catch (e) {
      console.error("[panel]", url.pathname, e && e.stack || e);
      return json({ ok: false, error: String(e && e.message || e).slice(0, 160) }, 500);
    }
  },
};

// ---------------------------------------------------------------- utilidades

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), { status, headers: {
    "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra } });
}

async function resumenDia(env) {
  const desde = Date.now() - 24 * 3600e3;
  const [carritos, ventas, pend] = await Promise.all([
    leerJson(env, "mail/lista.json", []), leerJson(env, "ventas/ventas.json", []),
    leerJson(env, "hotmart/pagos_pendientes.json", []),
  ]);
  const lista = (a) => (Array.isArray(a) ? a : []);
  const porProducto = (arr) => arr.reduce((o, x) => {
    const p = String(x.producto || "sin dato").slice(0, 80); o[p] = (o[p] || 0) + 1; return o; }, {});
  const carts = lista(carritos).filter((x) => ["carrito", "webhook"].includes(x.seg) && Number(x.ts) >= desde);
  const vent = lista(ventas).filter((x) => ["APPROVED", "COMPLETE"].includes(x.estado) && Number(x.ts) >= desde);
  const pends = lista(pend).filter((x) => Number(x.ts) >= desde);
  return {
    ventana: "últimas 24 horas",
    carritos_abandonados: { total: carts.length, por_curso: porProducto(carts) },
    ventas: { total: vent.length, por_curso: porProducto(vent) },
    pagos_pendientes: { total: pends.length, avisados_por_whatsapp: pends.filter((x) => x.avisado).length },
  };
}

async function leerJson(env, key, def) {
  const o = await env.REELS.get(key);
  if (!o) return def;
  try { return await o.json(); } catch { return def; }
}

async function escribirJson(env, key, data) {
  await env.REELS.put(key, JSON.stringify(data, null, 1),
    { httpMetadata: { contentType: "application/json; charset=utf-8" } });
}

// Pregunta al Worker de producción con la clave del panel (igual que _worker_get de webapp.py).
async function prod(env, path, params = {}) {
  const u = new URL("https://prod" + path);
  for (const [k, v] of Object.entries(params)) if (v != null) u.searchParams.set(k, String(v));
  if (env.PANEL_KEY) u.searchParams.set("k", env.PANEL_KEY);
  const r = await env.PROD.fetch(new Request(u, { headers: { "User-Agent": "eugenia-panel" } }));
  const d = await r.json().catch(() => null);
  if (!r.ok && !(d && typeof d === "object")) throw new Error(`Worker HTTP ${r.status}`);
  return d;
}

function errorWorker(d) {
  if (d && typeof d === "object") {
    if (d.error === "clave-invalida") return "el Worker rechazó la clave del panel (PANEL_KEY)";
    return String(d.motivo || d.error || "respuesta inválida").slice(0, 140);
  }
  return "respuesta inválida del Worker";
}

// Cache en R2 para lo lento o caro (Hotmart, Graph, ElevenLabs). En workers.dev la Cache
// API no guarda nada, por eso va a R2. Si refrescar falla, devuelve lo último que había.
async function cacheado(env, nombre, segundos, fn) {
  const key = `panel/cache/${nombre}.json`;
  const c = await leerJson(env, key, null);
  if (c && Date.now() - c.ts < segundos * 1000) return { data: c.data, ok: true };
  try {
    const data = await fn();
    await escribirJson(env, key, { ts: Date.now(), data });
    return { data, ok: true };
  } catch (e) {
    console.warn("[cache]", nombre, String(e).slice(0, 160));
    return { data: c ? c.data : null, ok: false };
  }
}

// Como cacheado(), pero NUNCA hace esperar si ya hay algo guardado: devuelve lo que hay
// al instante y, si está viejo, lo refresca de fondo (ctx.waitUntil). Solo la primera
// vez de todas se espera. Para lo que pinta Hoy (02/11/2026).
async function cacheadoAlToque(env, ctx, nombre, segundos, fn) {
  const key = `panel/cache/${nombre}.json`;
  const c = await leerJson(env, key, null);
  const refrescar = async () => {
    try { await escribirJson(env, key, { ts: Date.now(), data: await fn() }); }
    catch (e) { console.warn("[cache]", nombre, String(e).slice(0, 160)); }
  };
  if (c) {
    if (Date.now() - c.ts >= segundos * 1000) ctx.waitUntil(refrescar());
    return c.data;
  }
  await refrescar();
  return ((await leerJson(env, key, null)) || {}).data || null;
}

const graph = (env) => `https://graph.facebook.com/${env.META_GRAPH_VERSION || "v21.0"}`;

async function g(url, params) {
  const u = new URL(url);
  for (const [k, v] of Object.entries(params || {})) u.searchParams.set(k, String(v));
  try { return await (await fetch(u)).json(); } catch (e) { return { error: { message: String(e) } }; }
}

// Crear un Intl.DateTimeFormat es carísimo: /api/torre armaba 1.377 por pedido y Cloudflare lo
// cortaba (06/12, error 1102, el plan gratis da 10 ms). Se crea uno por formato y se reusa.
const formatos = new Map();
function formato(env, idioma, opts) {
  const o = { timeZone: env.EMBUDO_TZ || "America/Argentina/Buenos_Aires", ...opts };
  const k = idioma + JSON.stringify(o);
  if (!formatos.has(k)) formatos.set(k, new Intl.DateTimeFormat(idioma, o));
  return formatos.get(k);
}

// 'YYYY-MM-DD' en la zona del negocio (EMBUDO_TZ). en-CA da justo ese formato.
function diaTz(env, d) {
  return formato(env, "en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

function fechaTz(env, d, opts) {
  return formato(env, "es-AR", { hour12: false, ...opts }).format(d);
}

// "2026-10-04T10:11:34+0000" -> Date (JS no acepta el offset sin ':').
function parseFecha(s) {
  if (!s) return null;
  const t = Date.parse(String(s).replace(/([+-]\d\d)(\d\d)$/, "$1:$2"));
  return Number.isNaN(t) ? null : new Date(t);
}

// dd/mm/YYYY HH:MM (lo que muestra la app)
function cuandoTxt(env, d) {
  if (!d) return null;
  const p = Object.fromEntries(formato(env, "en-GB", { hour12: false,
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
}

// ---------------------------------------------------------------- login

async function hmac(env, texto) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.SESSION_SECRET || ""),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(texto)));
}

const b64url = (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

function igualesSeguro(a, b) {
  return a.length === b.length && crypto.subtle.timingSafeEqual(a, b);
}

async function sesionValida(req, env) {
  if (!env.SESSION_SECRET || !env.PANEL_PASS) return false;
  const m = (req.headers.get("Cookie") || "").match(new RegExp(`${COOKIE}=(\\d+)\\.([\\w-]+)`));
  if (!m || Number(m[1]) < Date.now()) return false;
  const esperado = new TextEncoder().encode(b64url(await hmac(env, `sesion|${m[1]}`)));
  return igualesSeguro(esperado, new TextEncoder().encode(m[2]));
}

// La contraseña se compara con y sin el punto final: Tomix la escribió en una frase
// ("<contraseña>. va a ser la contraseña") y el punto puede ser de la oración.
const normPass = (s) => String(s || "").trim().replace(/\.$/, "");

async function login(req, env) {
  if (req.method !== "POST") return paginaLogin("");
  const ip = req.headers.get("CF-Connecting-IP") || "?";
  const kb = `panel/bloqueo/${ip}.json`;
  const b = await leerJson(env, kb, null);
  const vigente = b && Date.now() - b.desde < BLOQUEO_VENTANA_MS;
  if (vigente && b.n >= BLOQUEO_MAX) return paginaLogin("Demasiados intentos. Probá de nuevo en 15 minutos.", 429);

  const form = await req.formData();
  const a = await hmac(env, "pass|" + normPass(form.get("pass")));
  const e = await hmac(env, "pass|" + normPass(env.PANEL_PASS));
  if (!env.PANEL_PASS || !igualesSeguro(a, e)) {
    await escribirJson(env, kb, { n: (vigente ? b.n : 0) + 1, desde: vigente ? b.desde : Date.now() });
    await new Promise((r) => setTimeout(r, 1200));
    return paginaLogin("Contraseña incorrecta.", 401);
  }
  if (b) await env.REELS.delete(kb);
  const exp = Date.now() + SESION_DIAS * 86400e3;
  const firma = b64url(await hmac(env, `sesion|${exp}`));
  return new Response(null, { status: 302, headers: { Location: "/",
    "Set-Cookie": `${COOKIE}=${exp}.${firma}; Path=/; Max-Age=${SESION_DIAS * 86400}; HttpOnly; Secure; SameSite=Lax` } });
}

function paginaLogin(error, status = 200) {
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Eugenia</title>${ICONO}
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;
background:#130d1f;color:#e9defc;font-family:system-ui,sans-serif;padding:16px}
form{background:#1d1530;border:1px solid #7c3aed;border-radius:14px;padding:28px;width:100%;max-width:320px}
h1{margin:0 0 18px;font-size:22px}input,button{width:100%;box-sizing:border-box;padding:11px;border-radius:8px;font-size:15px}
input{background:#130d1f;border:1px solid #4b3a6e;color:#e9defc;margin-bottom:12px}
button{background:#7c3aed;border:0;color:#fff;font-weight:700;cursor:pointer}.err{color:#ff9db0;margin:0 0 12px;font-size:14px}</style>
</head><body><form method="post" action="/login"><h1>🌱 Eugenia</h1>
${error ? `<p class="err">${error}</p>` : ""}
<input type="password" name="pass" placeholder="Contraseña" autofocus autocomplete="current-password" required>
<button type="submit">Entrar</button></form></body></html>`;
  return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

// ---------------------------------------------------------------- API

async function api(req, env, url, ctx) {
  const p = url.pathname;
  const post = req.method === "POST";
  const subida = (req.headers.get("content-type") || "").startsWith("multipart/");   // las imágenes no traen JSON
  const body = (post && !subida && await req.json().catch(() => null)) || {};
  let m;

  if (p === "/api/bootstrap") return json(await bootstrap(env, url));
  if (p === "/api/env" && post) {
    if (!env.BOVEDA_KEY || !env.BOVEDA_PRODUCCION_KEY) return json({ ok: false, error: "falta la llave de la bóveda" }, 500);
    const actual = await leerBoveda(env, true);
    for (const [k, v] of Object.entries(body || {})) {
      if (/^[A-Z0-9_]+$/.test(k) && String(v ?? "").trim()) actual[k] = String(v).trim();
    }
    const quedo = await escribirBoveda(env, actual);
    return json({ ok: true, guardadas: Object.keys(quedo).length });
  }
  if (p === "/api/ui/niche" && post) {
    const ui = await leerJson(env, "panel/ui.json", {});
    ui.niche = String(body.niche || "");
    await escribirJson(env, "panel/ui.json", ui);
    return json({ ok: true });
  }
  // La app de la PC informa acá si está corriendo un dry-run; en la web nunca.
  if (p === "/api/status") return json({ running: false, done: false, error: null, kind: null, niche: null, logs: [] });

  if (p === "/api/toggles") return post ? togglesSet(env, body) : json(await leerJson(env, "state/toggles.json", {}));
  if (p === "/api/youtube/canal") return json(await youtubeCanal(env, url.searchParams.get("nicho") || ""));
  if (p === "/api/youtube/conectar") {
    return json({ ok: false, error: "Conectar un canal nuevo se hace una vez desde la app de la PC (abre la ventana de Google). Desde acá podés pegar el permiso a mano." });
  }

  // Tardaba ~3 s (salud del Worker, publicados, cuotas de voz): guardado 30 s (02/11/2026).
  if (p === "/api/pipeline/estado") return json((await cacheadoAlToque(env, ctx, "pipeline_estado", 30, () => pipelineEstado(env))) || {});
  if (p === "/api/calendario-stock") return json(await calendarioStock(env));
  if (p === "/api/ventas") return json(await ventasResumen(env));
  if (p === "/api/subidos") return json(await subidosLista(env, url));
  if (p === "/api/publicados-hoy") return json(await publicadosHoy(env));
  if (p === "/api/voz/cuotas") return json(await vozCuotas(env));
  if ((m = p.match(/^\/api\/generados\/([^/]+)$/))) return json(await generados(env, decodeURIComponent(m[1])));
  if ((m = p.match(/^\/api\/stock\/([^/]+)\/video$/))) return stockVideo(req, env, decodeURIComponent(m[1]));
  if ((m = p.match(/^\/api\/stock\/([^/]+)\/copy$/)) && !post) return stockCopyLeer(env, decodeURIComponent(m[1]));
  if (p === "/api/stock/copy" && post) return stockCopyGuardar(env, body);
  if (p === "/api/stock/cancelar" && post) return stockCancelar(env, body);
  if (p === "/api/stock/eliminar" && post) return stockEliminar(env, body);

  if (p === "/api/wa/estado") return json(await waEstado(env));
  // Hoy solo necesita cuántos chats hubo hoy: antes bajaba /api/wa/estado entero (113 KB,
  // 1,4 s). Guardado 2 min (02/11/2026).
  if (p === "/api/wa/hoy") {
    const data = await cacheadoAlToque(env, ctx, "wa_hoy", 120, async () => {
      const d = await waEstado(env);
      const hoy = diaTz(env, new Date());
      return { chats_hoy: (d.chats || []).filter((c) => c.ultimo && diaTz(env, new Date(c.ultimo * 1000)) === hoy).length };
    });
    return json(data || { chats_hoy: 0 });
  }
  if (p === "/api/wa/global" && post) return json(await prod(env, "/wa-pausa", { set: body.set || "off" }));
  if (p === "/api/wa/chat" && post) return json(await prod(env, "/wa-chat", { num: body.num, set: body.set || "on" }));
  if (p === "/api/ia-actividad") {
    let groq = [], ok = true;
    try { groq = ((await prod(env, "/ia-actividad")) || {}).items || []; } catch { ok = false; }
    return json({ gemini: [], groq, groq_ok: ok });
  }
  // Tablero de uso de la IA en WhatsApp (13/12 (4)): quién contestó, tokens y cupo por cuenta de
  // Groq, frenos de la guardia y del tono. Lee R2 directo (3 archivos); guardado 1 min.
  if (p === "/api/ia-uso") {
    return json((await cacheadoAlToque(env, ctx, "ia_uso", 60, () => iaUso(env))) || { error: "no pude leer el uso" });
  }

  if ((m = p.match(/^\/api\/reglas-nicho\/([^/]+)$/))) {
    return post ? reglasSet(env, decodeURIComponent(m[1]), body) : reglasGet(env, decodeURIComponent(m[1]));
  }

  if (p === "/api/torre") return json(await torreCacheada(env, ctx));
  if (p === "/api/produccion") return json(await produccion(env));
  if (p === "/api/tracker") return json((await cacheadoAlToque(env, ctx, "tracker", 300, () => tracker(env))) || { error: "no pude sumar los datos" });
  if (p === "/api/castillo") {
    // Los agentes de Vértice para la oficina unificada: se le piden al Castillo con su clave de mirar.
    if (!env.CASTILLO_KEY) return json({ estado: [] });
    const r = await fetch("https://castillo.agencia-mkt.workers.dev/api/estado", { headers: { "x-torre-key": env.CASTILLO_KEY } });
    return new Response(r.body, { status: r.status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  }
  if (p === "/api/torre/accion" && post) return json(await torreAccion(env, body));
  if (p === "/api/embudo/salud") return json(await embudoSalud(env));
  if (p === "/api/embudo/precios") return json(await embudoPrecios(env));
  // ---- Portado de la app de la PC (09/12/2026, "todo en la nube"; analisis/PANEL_WEB.md)
  if (p === "/api/fuentes-texto") return json(await fuentesTexto(env));
  if (p === "/api/niche/verificar" && post) return json(await nichoVerificar(env, body));
  if ((m = p.match(/^\/api\/fuentes\/([^/]+)$/))) {
    const n = await nichoLeer(env, decodeURIComponent(m[1]));
    if (!n) return json({ error: SIN_AJUSTES }, 404);
    const slots = fuentesDetalle(n.raw);
    return json({ slots, activos: slots.filter((x) => x.activo).length });
  }
  if ((m = p.match(/^\/api\/niche\/([^/]+)$/)) && ["GET", "POST"].includes(req.method)) {
    if (post) return nichoGuardar(env, decodeURIComponent(m[1]), body);
    const n = await nichoLeer(env, decodeURIComponent(m[1]));
    // Los dos prompts viajan por el repo de producción, no por R2: acá no se editan.
    return n ? json({ config: n.raw, gemini_prompt: "", gpt_prompt: "" }) : json({ error: SIN_AJUSTES }, 404);
  }
  if ((m = p.match(/^\/api\/(mockup|logo-video)\/([^/]+)$/))) return imagenCurso(req, env, m[1] === "mockup" ? "mockup" : "logo", decodeURIComponent(m[2]));
  if ((m = p.match(/^\/api\/prompts-nicho\/([^/]+)$/))) return promptsCurso(env, decodeURIComponent(m[1]), post ? body : null);
  if (p === "/api/parametros-ia") return parametrosIa(env, post ? body : null);
  if (p === "/api/save-copy" && post) return stockCopyGuardar(env, body);   // en la web todo reel es del stock
  if (p === "/api/calendario") return json(await calendarioAlmanaque(env));
  if (p === "/api/meta/paginas") return json(await metaPaginas(env));
  if (p === "/api/whatsapp/status") return json(await waApiEstado(env));
  if (p === "/api/whatsapp/token" && post) {
    const tok = String(body.token || "").trim();
    if (!tok) return json({ error: "Pegá el token." }, 400);
    if (!env.BOVEDA_KEY || !env.BOVEDA_PRODUCCION_KEY) return json({ error: "falta la llave de la bóveda" }, 500);
    await escribirBoveda(env, { ...(await leerBoveda(env, true)), WHATSAPP_TOKEN: tok });
    return json({ ok: true, worker_ok: true, worker_motivo: null });
  }
  if (p === "/api/whatsapp/create-template" && post) return waApiPlantilla(env, body);
  if (p === "/api/whatsapp/send" && post) return waApiEnviar(env, body);
  for (const [ruta, error] of NO_EN_NUBE) if (ruta.test(p)) return json({ ok: false, error }, 400);
  // Google no informa el saldo de Gemini: en la web no se muestra (el botón verifica ElevenLabs).
  if (p === "/api/gemini/cuotas") return json({ cuentas: [] });
  // Abrir carpeta, acceso directo, desplegar el Worker, verificar Cloudflare y accesos son de
  // la PC: sus tarjetas y botones no se muestran en la web (armar_panel_web.py).
  return json({ ok: false, error: SOLO_PC, motivo: SOLO_PC }, 503);
}

// ---------------------------------------------------------------- nichos y toggles

async function listaNichos(env) {
  const [wa, tg] = await Promise.all([leerJson(env, "wa/nichos.json", {}), leerJson(env, "state/toggles.json", {})]);
  return [...new Set([...Object.keys((wa && wa.nichos) || {}), ...Object.keys(tg || {})])].sort();
}

async function bootstrap(env, url) {
  const niches = await listaNichos(env);
  const ui = await leerJson(env, "panel/ui.json", {});
  const sel = url.searchParams.get("niche") || (niches.includes(ui.niche) ? ui.niche : "") || niches[0] || "";
  // Las credenciales salen de la bóveda (después del login): la pestaña Credenciales las
  // muestra y las guarda desde la web, sin la PC (Tomix, 02/11).
  let cred = {};
  try { cred = await leerBoveda(env); } catch { /* sin bóveda: la pestaña sale vacía */ }
  return { env: cred, niches, selected: sel };
}

function horasValidas(v) {
  if (!Array.isArray(v)) return null;
  const hs = [...new Set(v.map(Number))].sort((a, b) => a - b);
  return hs.length && hs.every((h) => Number.isInteger(h) && h >= 0 && h <= 23) ? hs : null;
}

// ¿Qué canal de YouTube tiene conectado este nicho? Con la app de Google de la bóveda
// (YT_CLIENT_ID/SECRET) y el permiso del nicho (YT_REFRESH_<NICHO>) se pide un acceso y
// se pregunta el canal. Así se ve en Credenciales que el permiso anda (02/11/2026).
async function youtubeCanal(env, nicho) {
  const clave = "YT_REFRESH_" + String(nicho).toUpperCase().replace(/[^A-Z0-9]/g, "_");
  if (!env.YT_CLIENT_ID || !env.YT_CLIENT_SECRET) return { ok: false, error: "falta la app de Google (YT_CLIENT_ID / YT_CLIENT_SECRET)" };
  if (!env[clave]) return { ok: false, error: `este nicho no tiene canal conectado (${clave})` };
  const tok = await (await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env.YT_CLIENT_ID, client_secret: env.YT_CLIENT_SECRET,
                                refresh_token: env[clave], grant_type: "refresh_token" }),
  })).json().catch(() => ({}));
  if (!tok.access_token) return { ok: false, error: "Google rechazó el permiso: " + (tok.error_description || tok.error || "sin respuesta") };
  const ch = await (await fetch("https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true", {
    headers: { Authorization: "Bearer " + tok.access_token } })).json().catch(() => ({}));
  const it = (ch.items || [])[0];
  if (!it) return { ok: false, error: "el permiso anda pero no tiene canal" };
  return { ok: true, canal: it.snippet.title, id: it.id, videos: Number((it.statistics || {}).videoCount || 0) };
}

// Mismo formato que src/toggles.py: {nicho: {produccion, encolado, horas, fb, ig, yt}}.
async function togglesSet(env, body) {
  const { nicho, clave, valor } = body || {};
  if (!nicho || !["produccion", "encolado", "horas", "fb", "ig", "yt", "ig_prueba"].includes(clave)) {
    return json({ ok: false, error: "faltan nicho/clave válidos" }, 400);
  }
  const d = await leerJson(env, "state/toggles.json", {});
  d[nicho] = d[nicho] || {};
  if (clave === "horas") {
    const hs = horasValidas(valor);
    if (!hs) return json({ ok: false, error: `horarios inválidos: ${JSON.stringify(valor)}` }, 400);
    d[nicho].horas = hs;
  } else {
    d[nicho][clave] = !!valor;
  }
  await escribirJson(env, "state/toggles.json", d);
  return json({ ok: true });
}

// ---------------------------------------------------------------- ajustes del curso (portado de la PC)

const SIN_AJUSTES = "Este curso no tiene sus ajustes en la nube.";
// Lo que NO se portó y por qué (qué haría falta: analisis/PANEL_WEB.md).
const NO_EN_NUBE = [
  [/^\/api\/niche(\/[^/]+(\/rename)?)?$/, "Crear, renombrar o borrar un curso también toca sus prompts y el repositorio de producción: por ahora se hace desde la app de la PC."],
  [/^\/api\/meta\/connect$/, "Conectar con Meta pisa el permiso con el que hoy se publica: por ahora solo desde la app de la PC."],
];

// {raw, texto} de state/nichos/<nicho>.yaml, o null si no existe. El nombre se valida: va a la clave de R2.
async function nichoLeer(env, name) {
  if (!NOMBRE_NICHO.test(name)) return null;
  const o = await env.REELS.get(`state/nichos/${name}.yaml`);
  if (!o) return null;
  const texto = await o.text();
  const raw = deYaml(texto);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error(`los ajustes de ${name} en la nube no se pueden leer`);
  return { raw, texto };
}

// Guarda igual que config.write_niche_raw. No crea cursos: solo pisa uno que ya está en la nube,
// y antes deja el anterior con fecha en panel/respaldo/nichos/ (área sensible).
async function nichoGuardar(env, name, body) {
  const viejo = await nichoLeer(env, name);
  if (!viejo) return json({ error: SIN_AJUSTES }, 404);
  const cfg = body.config;
  if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) return json({ ok: true });   // sin config la PC tampoco toca el archivo
  const yml = { httpMetadata: { contentType: "text/yaml; charset=utf-8" } };
  await env.REELS.put(`panel/respaldo/nichos/${name}-${new Date().toISOString().replace(/[:.]/g, "-")}.yaml`, viejo.texto, yml);
  const nuevo = normalizarNicho(name, cfg);
  await env.REELS.put(`state/nichos/${name}.yaml`, aYaml(nuevo), yml);
  // Manda la web (Tomix, 09/12): lo que Eugenia usa en WhatsApp se actualiza acá mismo. Si falla,
  // el curso igual quedó guardado y se avisa.
  let eugenia = "";
  try { eugenia = await waNichoSync(env, name, nuevo); } catch (e) { eugenia = "no pude actualizar a Eugenia: " + String(e && e.message || e).slice(0, 100); }
  return json({ ok: true, eugenia });
}

// ---- Mockup, logo, prompts y parámetros de IA desde la web (09/12). Se guardan en R2 y la
// producción los baja al arrancar (r2io.bajar_ajustes); mientras no haya nada en R2 vale el repo
// público, que es de donde se muestran. Siempre queda el anterior en panel/respaldo/.
const REPO_PROD = "https://raw.githubusercontent.com/tomixrecoil/eugenia-produccion/main/";
const sello = () => new Date().toISOString().replace(/[:.]/g, "-");
const IMAGEN_MAX = 5 * 1024 * 1024;

// El tipo sale de los primeros bytes, no del nombre ni de lo que diga el navegador.
function tipoImagen(b) {
  const es = (pos, ...firma) => firma.every((x, i) => b[pos + i] === x);
  if (es(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (es(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (es(0, 0x52, 0x49, 0x46, 0x46) && es(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  return "";
}

async function imagenCurso(req, env, tipo, name) {
  const n = await nichoLeer(env, name);
  if (!n) return json({ error: SIN_AJUSTES }, 404);
  const key = `state/assets/${name}_${tipo}`;
  const vieja = await env.REELS.get(key);
  if (req.method !== "POST") {
    const img = (cuerpo, ct) => new Response(cuerpo, { headers: { "Content-Type": ct, "Cache-Control": "no-store" } });
    if (vieja) return img(vieja.body, (vieja.httpMetadata || {}).contentType || "image/png");
    const r = await fetch(`${REPO_PROD}assets/${name}_${tipo}.png`);
    return r.ok ? img(r.body, "image/png") : new Response("", { status: 404 });
  }
  const form = await req.formData().catch(() => null);
  const f = form && form.get("file");
  if (!f || typeof f === "string") return json({ error: "No llegó ningún archivo." }, 400);
  if (f.size > IMAGEN_MAX) return json({ error: "La imagen pesa más de 5 MB: achicala y probá de nuevo." }, 400);
  const bytes = new Uint8Array(await f.arrayBuffer());
  const mime = tipoImagen(bytes);
  if (!mime) return json({ error: "Formato no soportado (usá PNG, JPG o WEBP)." }, 400);
  if (vieja) await env.REELS.put(`panel/respaldo/assets/${name}_${tipo}-${sello()}`, await vieja.arrayBuffer(), { httpMetadata: vieja.httpMetadata });
  await env.REELS.put(key, bytes, { httpMetadata: { contentType: mime } });
  // Igual que la PC: el curso queda apuntando a la imagen y con el interruptor prendido.
  const campos = tipo === "mockup" ? { mockup_file: `assets/${name}_mockup.png`, add_mockup: true }
    : { logo_file: `assets/${name}_logo.png`, add_logo: true };
  await nichoGuardar(env, name, { config: { ...n.raw, ...campos } });
  return json({ ok: true, ...campos });
}

// Los prompts que lee la producción (los de exportar_produccion.py). Los que solo usa Eugenia en
// WhatsApp (apertura, transferencia...) viven en wa/ y los publica sync_nichos.py; el de venta sí
// se edita acá (PROMPTS_WA, abajo).
const PROMPTS_PRODUCCION = ["analisis", "voz_comun", "voz_describe", "voz_traducir", "estructuras", "copy", "producto", "incluye_ar"];
// (12/12) El prompt de ventas se edita acá también: es el que Eugenia lee en vivo de R2
// (wa/prompt_<curso>.txt, ver promptDeNicho del Worker de producción). Se lee y se escribe
// directo ahí, sin pasar por la PC ni por sync_nichos.py.
const PROMPTS_WA = { venta: (n) => `wa/prompt_${n}.txt` };
// Igual que PROMPT_MIN_CHARS del Worker: por debajo, Eugenia lo ignora y cae al núcleo viejo.
const PROMPT_WA_MIN = 500;

async function promptActual(env, archivo) {
  const o = await env.REELS.get(`state/prompts/${archivo}`);
  if (o) return await o.text();
  const r = await fetch(`${REPO_PROD}prompts/${archivo}`);
  return r.ok ? await r.text() : null;
}

async function promptWa(env, clave) {
  const o = await env.REELS.get(clave);
  return o ? await o.text() : null;
}

async function promptsCurso(env, name, body) {
  if (!(await nichoLeer(env, name))) return json({ error: "nicho inexistente" }, 404);
  const archivo = (k) => PROMPTS_NICHO[k].archivo.replace("{n}", name);
  if (!body) {
    const prompts = {};
    await Promise.all(PROMPTS_PRODUCCION.map(async (k) => {
      const texto = await promptActual(env, archivo(k));
      if (texto != null) prompts[k] = { titulo: PROMPTS_NICHO[k].titulo, ayuda: PROMPTS_NICHO[k].ayuda, archivo: archivo(k), texto, heredado: false, existe: true };
    }));
    await Promise.all(Object.entries(PROMPTS_WA).map(async ([k, clave]) => {
      const texto = await promptWa(env, clave(name));
      if (texto != null) prompts[k] = { titulo: PROMPTS_NICHO[k].titulo, ayuda: PROMPTS_NICHO[k].ayuda, archivo: archivo(k), texto, heredado: false, existe: true };
    }));
    return json({ nicho: name, prompts });
  }
  // Primero se valida todo; recién después se escribe. El texto va TAL CUAL (es lo que vende).
  const plan = [];
  for (const [k, texto] of Object.entries(body.prompts || {})) {
    if (!PROMPTS_PRODUCCION.includes(k) && !PROMPTS_WA[k]) return json({ error: `«${k}» todavía no se edita desde la web.` }, 400);
    if (typeof texto !== "string" || !texto.trim()) return json({ error: "El prompt quedó vacío: no lo guardo." }, 400);
    if (texto.length > 200000) return json({ error: "El prompt es demasiado largo." }, 400);
    if (PROMPTS_WA[k]) {
      if (texto.trim().length < PROMPT_WA_MIN) return json({ error: `El prompt de ventas tiene menos de ${PROMPT_WA_MIN} letras: Eugenia lo ignoraría. No lo guardo.` }, 400);
      const clave = PROMPTS_WA[k](name);
      const anterior = await promptWa(env, clave);
      if (anterior == null) return json({ error: `Este curso no tiene ${clave}: desde la web no se crean prompts nuevos.` }, 400);
      plan.push([clave, texto, anterior, true]);
      continue;
    }
    const anterior = await promptActual(env, archivo(k));
    if (anterior == null) return json({ error: `Este curso no tiene ${archivo(k)}: desde la web no se crean prompts nuevos.` }, 400);
    plan.push([archivo(k), texto, anterior, false]);
  }
  if (!plan.length) return json({ error: "No llegó ningún prompt para guardar." }, 400);
  const txt = { httpMetadata: { contentType: "text/plain; charset=utf-8" } };
  for (const [a, texto, anterior, wa] of plan) {
    await env.REELS.put(`panel/respaldo/prompts/${a.replace(/\//g, "_")}-${sello()}`, anterior, txt);
    await env.REELS.put(wa ? a : `state/prompts/${a}`, texto, txt);
  }
  return json({ ok: true, guardados: plan.map((x) => x[0]) });
}

// Igual que PARAMS_IA_DEFAULT de webapp.py. Groq lo lee el Worker de producción de este mismo
// archivo (parametrosGroq); Gemini lo baja la producción de GitHub.
const PARAMS_IA_DEFECTO = { gemini: { temperatura: 0.85 },
  groq: { modelos: ["openai/gpt-oss-20b", "qwen/qwen3.6-27b", "groq/compound-mini"], temperatura: 0.7, max_tokens: 700 } };

async function parametrosIa(env, body) {
  const o = await env.REELS.get("state/parametros_ia.json");
  const texto = o ? await o.text() : "";
  let d = {};
  try { d = JSON.parse(texto) || {}; } catch { /* vacío o roto: se arma de nuevo */ }
  if (!body) {
    let gemini = d.gemini;
    if (!gemini) {
      const r = await fetch(`${REPO_PROD}parametros_ia.json`);
      gemini = r.ok ? ((await r.json().catch(() => null)) || {}).gemini : null;
    }
    return json({ gemini: gemini || PARAMS_IA_DEFECTO.gemini, groq: d.groq || PARAMS_IA_DEFECTO.groq, groq_ok: true });
  }
  const entre = (v, a, b) => typeof v === "number" && v >= a && v <= b;
  const { gemini, groq } = body;
  if (gemini === undefined && groq === undefined) return json({ error: "No llegó nada para guardar." }, 400);
  if (gemini !== undefined && !(gemini && entre(gemini.temperatura, 0, 2))) return json({ error: "La temperatura de Gemini va de 0 a 2." }, 400);
  if (groq !== undefined && !(groq && Array.isArray(groq.modelos) && groq.modelos.length >= 1 && groq.modelos.length <= 10
      && groq.modelos.every((x) => typeof x === "string" && /^[\w./:-]{1,80}$/.test(x))
      && entre(groq.temperatura, 0, 2) && Number.isInteger(groq.max_tokens) && entre(groq.max_tokens, 1, 8000))) {
    return json({ error: "Groq: de 1 a 10 modelos, temperatura de 0 a 2 y hasta 8000 de largo." }, 400);
  }
  const tipo = { httpMetadata: { contentType: "application/json; charset=utf-8" } };
  if (texto) await env.REELS.put(`panel/respaldo/parametros_ia-${sello()}.json`, texto, tipo);
  if (gemini) d.gemini = { temperatura: gemini.temperatura };
  if (groq) d.groq = { modelos: groq.modelos, temperatura: groq.temperatura, max_tokens: groq.max_tokens };
  await env.REELS.put("state/parametros_ia.json", JSON.stringify(d), tipo);
  return json({ ok: true, groq_ok: true });
}

// Reescribe SOLO la entrada de este curso en wa/nichos.json (lo que hace sync_nichos.py en la PC),
// con copia con fecha antes. Qué campo sale de dónde: analisis/LINKS_DE_VENTA.md.
async function waNichoSync(env, name, raw) {
  const o = await env.REELS.get("wa/nichos.json");
  if (!o) return "no existe wa/nichos.json";
  const texto = await o.text();
  const d = JSON.parse(texto);
  if (!d || typeof d.nichos !== "object" || !d.nichos) throw new Error("wa/nichos.json no tiene la forma esperada");
  const previa = d.nichos[name];
  const e = entradaWa(name, raw, previa);
  if (!e) return "sin página o sin link real: Eugenia sigue con lo anterior";
  if (!previa || previa.page_id !== e.page_id) {   // página nueva: su Instagram se le pregunta a Meta
    const r = await g(`${graph(env)}/${e.page_id}`, { access_token: await tokenDePagina(env, e.page_id), fields: "instagram_business_account" });
    e.ig_user_id = String((r.instagram_business_account || {}).id || "");
  }
  if (previa && pyJson(previa) === pyJson(e)) return "sin cambios";
  const tipo = { httpMetadata: { contentType: "application/json; charset=utf-8" } };
  await env.REELS.put(`panel/respaldo/wa-nichos-${new Date().toISOString().replace(/[:.]/g, "-")}.json`, texto, tipo);
  d.nichos[name] = e;
  await env.REELS.put("wa/nichos.json", pyJson(d), tipo);
  return "actualizada";
}

async function nichosNube(env) {
  const l = await env.REELS.list({ prefix: "state/nichos/", delimiter: "/" });
  const out = [];
  for (const o of l.objects || []) {
    const name = o.key.slice("state/nichos/".length).replace(/\.yaml$/, "");
    const n = await nichoLeer(env, name).catch(() => null);
    if (n) out.push({ name, raw: n.raw });
  }
  return out;
}

// Las tipografías que tiene la producción (assets/fonts) más las que ya usa algún curso: si
// la del curso no está en la lista, guardar la cambiaría sin avisar.
async function fuentesTexto(env) {
  const nombres = new Set(FUENTES_TEXTO);
  for (const n of await nichosNube(env)) if (n.raw.subtitle_font) nombres.add(String(n.raw.subtitle_font));
  return { fonts: [...nombres].sort().map((name) => ({ name, url: null })) };
}

// Como config.token_de_pagina: el de la página sale del token de sistema; si no, el guardado.
async function tokenDePagina(env, pageId) {
  if (env.WHATSAPP_TOKEN) {
    const r = await g(`${graph(env)}/me/accounts`, { access_token: env.WHATSAPP_TOKEN, fields: "id,access_token", limit: 100 });
    const pg = (r.data || []).find((x) => String(x.id) === String(pageId));
    if (pg && pg.access_token) return pg.access_token;
  }
  return env.META_PAGE_ACCESS_TOKEN || "";
}

async function nichoVerificar(env, body) {
  const tipo = body.tipo || "", valor = String(body.valor || "").trim();
  if (!valor) return { ok: false, mensaje: "Está vacío." };
  if (tipo === "checkout") {
    let u = null;
    try { u = new URL(valor); } catch { /* no es una dirección */ }
    if (!u || u.protocol !== "https:" || u.hostname !== "pay.hotmart.com") return { ok: false, mensaje: "Ese no parece un link de compra de Hotmart." };
    try {
      const r = await fetch(u, { headers: { "User-Agent": "Mozilla/5.0" } });
      if (r.status >= 400) return { ok: false, mensaje: `El link contesta ${r.status}: revisá que el producto esté publicado.` };
      // Un producto inexistente no da 404: Hotmart contesta 200 y redirige a /error?errorMessage=008.
      if (r.url.includes("/error")) {
        const cod = r.url.match(/errorMessage=(\w+)/);
        return { ok: false, mensaje: "Hotmart rechaza ese link: no existe el producto o no está publicado" + (cod ? ` (error ${cod[1]})` : "") + "." };
      }
      return { ok: true, mensaje: "El link abre el checkout correcto." };
    } catch (e) { return { ok: false, mensaje: `No pude abrirlo: ${String(e).slice(0, 90)}` }; }
  }
  if (tipo === "pagina") {
    if (!/^\d{5,25}$/.test(valor)) return { ok: false, mensaje: "El id de la página son solo números." };
    const r = await g(`${graph(env)}/${valor}`, { access_token: await tokenDePagina(env, valor), fields: "name,instagram_business_account{id,username}" });
    if (r.error) return { ok: false, mensaje: String(r.error.message || "").slice(0, 130) };
    const ig = r.instagram_business_account || {};
    if (!ig.id) return { ok: false, mensaje: `La página «${r.name || ""}» existe pero NO tiene Instagram vinculado. Sin eso no se puede publicar en Instagram.` };
    return { ok: true, mensaje: `«${r.name || ""}» → Instagram @${ig.username || ""}`, datos: { ig_id: ig.id } };
  }
  if (tipo === "tiktok") return { ok: false, mensaje: "Desde la web no puedo leer TikTok para comprobarlo: se ve en la próxima catalogación de fuentes (01:00)." };
  return { ok: false, mensaje: "No sé verificar eso." };
}

async function metaPaginas(env) {
  const tok = env.WHATSAPP_TOKEN || env.META_PAGE_ACCESS_TOKEN;
  if (!tok) return { paginas: [], error: "No hay credencial de Meta cargada." };
  const r = await g(`${graph(env)}/me/accounts`, { access_token: tok, limit: 100, fields: "id,name,instagram_business_account{id,username,followers_count}" });
  if (r.error) return { paginas: [], error: String(r.error.message || "").slice(0, 140) };
  const usadas = Object.fromEntries((await nichosNube(env)).map((n) => [String(n.raw.meta_page_id), n.name]));
  return { paginas: (r.data || []).map((pg) => {
    const ig = pg.instagram_business_account || {};
    return { id: pg.id, nombre: pg.name || "", ig_id: ig.id || "", ig_usuario: ig.username || "",
             ig_seguidores: ig.followers_count ?? null, usada_por: usadas[String(pg.id)] || "" };
  }) };
}

// El almanaque viejo (/api/calendario) con lo que hay de verdad en la nube: la cola del stock.
async function calendarioAlmanaque(env) {
  const hoy = diaTz(env, new Date()), dias = {};
  for (const it of (await calendarioStock(env)).items) {
    const d = parseFecha(it.cuando);
    if (!d) continue;
    const fecha = diaTz(env, d);
    const dia = dias[fecha] || (dias[fecha] = { fecha, instagram: 0, reels: [] });
    dia.instagram++;
    dia.reels.push({ id: it.id, nicho: it.nicho, hora: fechaTz(env, d, { hour: "2-digit", minute: "2-digit" }), titulo: String(it.titulo).slice(0, 50),
                     estado: "programado", etiqueta: "PROGRAMADO", facebook: true, instagram: true, youtube: false });
  }
  return { desde: hoy, hasta: hoy, hoy, dias: Object.values(dias).sort((a, b) => a.fecha.localeCompare(b.fecha)),
           cola_r2: [], cola_leida: true, max_por_cuenta: 2 };
}

// ---- WhatsApp API: plantillas y envío de prueba (sales/whatsapp.py). El envío es de a UN número.
async function waApi(env, path, payload) {
  const r = await fetch(`${graph(env)}/${path}`, { method: payload ? "POST" : "GET",
    headers: { Authorization: `Bearer ${env.WHATSAPP_TOKEN}`, "Content-Type": "application/json" },
    body: payload ? JSON.stringify(payload) : undefined });
  const body = await r.json().catch(() => ({ raw: "respuesta ilegible" }));
  return { ok: r.status < 400, status: r.status, body };
}

async function waApiEstado(env) {
  const out = { phone_id: env.WHATSAPP_PHONE_ID || "", waba_id: env.WHATSAPP_WABA_ID || "", has_token: !!env.WHATSAPP_TOKEN, templates: [] };
  if (env.WHATSAPP_TOKEN && env.WHATSAPP_WABA_ID) {
    const r = await waApi(env, `${env.WHATSAPP_WABA_ID}/message_templates?fields=name,status,category,language`);
    if (r.ok) out.templates = (r.body.data || []).map((t) => ({ name: t.name, status: t.status }));
    else out.error = JSON.stringify(r.body).slice(0, 250);
  }
  return out;
}

async function waApiPlantilla(env, body) {
  const texto = String(body.body || "").trim();
  if (!texto) return json({ error: "Falta el texto de la plantilla." }, 400);
  if (!env.WHATSAPP_TOKEN || !env.WHATSAPP_WABA_ID) return json({ error: "Falta token o WABA ID." }, 400);
  const comp = { type: "BODY", text: texto };
  const nvars = new Set([...texto.matchAll(/\{\{(\d+)\}\}/g)].map((x) => x[1])).size;
  if (nvars) comp.example = { body_text: [["Juan", "tu huerta", "hoy"].slice(0, nvars)] };
  return json(await waApi(env, `${env.WHATSAPP_WABA_ID}/message_templates`,
    { name: String(body.name || "reenganche_hidroponia").trim(), category: "MARKETING", language: "es", components: [comp] }));
}

async function waApiEnviar(env, body) {
  const to = typeof body.to === "string" ? body.to.trim().replace(/^\+/, "") : "";
  // Regla de oro: nunca envíos masivos. Un solo número, solo dígitos.
  if (!/^\d{8,15}$/.test(to)) return json({ error: "Poné UN solo número, con código de país y sin espacios." }, 400);
  if (!env.WHATSAPP_TOKEN || !env.WHATSAPP_PHONE_ID) return json({ error: "Falta token o phone ID." }, 400);
  const msg = { messaging_product: "whatsapp", to };
  if (body.template_name) {
    msg.type = "template";
    msg.template = { name: String(body.template_name), language: { code: body.lang || "es" } };
    if (Array.isArray(body.params) && body.params.length) {
      msg.template.components = [{ type: "body", parameters: body.params.map((t) => ({ type: "text", text: String(t) })) }];
    }
  } else {
    msg.type = "text";
    msg.text = { preview_url: true, body: String(body.text || "") };
  }
  return json(await waApi(env, `${env.WHATSAPP_PHONE_ID}/messages`, msg));
}

// ---------------------------------------------------------------- producción y cola

const leerIndex = async (env) => {
  const d = await leerJson(env, "stock/index.json", []);
  return Array.isArray(d) ? d : [];
};

function resumenStock(idx) {
  const nichos = {};
  for (const r of idx) {
    const n = nichos[r.nicho] || (nichos[r.nicho] = { total: 0, listos: 0, bloqueados: 0, reels: [] });
    n.total++;
    if (r.arreglado) n.listos++; else n.bloqueados++;
    n.reels.push({ id: r.id, arreglado: !!r.arreglado, encolado_para: r.programado || null,
                   voz: r.voz || "", titulo: r.titulo || r.id });
  }
  return nichos;
}

async function calendarioStock(env) {
  const items = [], listos_sin_encolar = {};
  for (const [nicho, d] of Object.entries(resumenStock(await leerIndex(env)))) {
    let listos = 0;
    for (const r of d.reels) {
      if (!r.arreglado) continue;
      if (r.encolado_para) items.push({ cuando: r.encolado_para, nicho, titulo: r.titulo || r.id, id: r.id });
      else listos++;
    }
    if (listos) listos_sin_encolar[nicho] = listos;
  }
  items.sort((a, b) => a.cuando.localeCompare(b.cuando));
  return { ok: true, items, listos_sin_encolar };
}

async function publicadosLista(env) {
  const l = await leerJson(env, "stock/publicados.json", []);
  return Array.isArray(l) ? l.filter((x) => x && x.id) : [];
}

// Lo que salió HOY. En la PC también suma el pipeline local (state/*_processed.json);
// desde que produce GitHub todo sale del stock, que el Worker anota en publicados.json.
async function publicadosHoy(env) {
  const hoy = diaTz(env, new Date());
  const items = [];
  for (const x of await publicadosLista(env)) {
    const d = parseFecha(x.ts);
    if (d && diaTz(env, d) === hoy) {
      items.push({ hora: fechaTz(env, d, { hour: "2-digit", minute: "2-digit" }), nicho: x.nicho || "",
                   reel: x.id, fb: !!x.fb, ig: true, origen: "stock" });
    }
  }
  let salud = null;
  try { salud = await prod(env, "/health"); } catch { /* sin latido no hay extra */ }
  const up = (salud && salud.ultimo_publish) || {};
  const dup = parseFecha(up.ts);
  if (dup && diaTz(env, dup) === hoy && !items.some((x) => x.reel === up.reel)) {
    items.push({ hora: fechaTz(env, dup, { hour: "2-digit", minute: "2-digit" }), nicho: up.nicho || "",
                 reel: up.reel || "", fb: !!up.fb, ig: true, origen: "stock" });
  }
  items.sort((a, b) => a.hora.localeCompare(b.hora));
  return { fecha: hoy, items };
}

async function vozCuotas(env) {
  const { data } = await cacheado(env, "voz_cuotas", 300, async () => {
    const keys = ["ELEVENLABS_API_KEY", "ELEVENLABS_API_KEY_2", "ELEVENLABS_API_KEY_3",
                  "ELEVENLABS_API_KEY_4", "ELEVENLABS_API_KEY_5"].map((k) => (env[k] || "").trim()).filter(Boolean);
    const cuentas = await Promise.all(keys.map(async (k, i) => {
      const id = `eleven_${i + 1}`, nombre = `ElevenLabs cuenta ${i + 1}`;
      try {
        const d = await (await fetch("https://api.elevenlabs.io/v1/user/subscription", { headers: { "xi-api-key": k } })).json();
        const usado = d.character_count || 0, tope = d.character_limit || 0;
        return { id, nombre, usado, limite: tope, reset_ts: d.next_character_count_reset_unix,
                 estado: tope - usado > 700 ? "ok" : "agotada" };
      } catch (e) {
        return { id, nombre, estado: "sin_datos", error: String(e).slice(0, 60) };
      }
    }));
    // Charon no expone su cuota por API; en la PC se infería del latido del re-doblaje.
    cuentas.unshift({ id: "google_charon", nombre: "Google (Charon) × 3 cuentas",
                      estado: "se_resetea_4am", nota: "cuota diaria, se renueva ~4am ART" });
    return { cascada: ["google_charon", "antonio", "antoni"], cuentas };
  });
  return data || { cuentas: [], error: "sin datos" };
}

// El agregador de la cinta de 🎞️ Hoy (api_pipeline_estado de webapp.py). Los latidos de
// producción y re-doblaje eran archivos de la PC: la producción corre en GitHub y acá
// quedan quietos, sin alarma.
async function pipelineEstado(env) {
  const fuentes_estado = {};
  const [rIdx, rSalud, rPubs, rVoz, ui] = await Promise.allSettled([
    leerIndex(env), prod(env, "/health"), publicadosHoy(env), vozCuotas(env),
    leerJson(env, "panel/ui.json", {}),
  ]);
  const val = (r, def) => (r.status === "fulfilled" ? r.value : def);
  const idx = val(rIdx, []);
  const salud_w = val(rSalud, null);
  const pubs = val(rPubs, null), voz = val(rVoz, null);
  fuentes_estado.stock = { ok: rIdx.status === "fulfilled" };
  fuentes_estado.worker = { ok: rSalud.status === "fulfilled" };
  fuentes_estado.publicados = { ok: rPubs.status === "fulfilled" };
  fuentes_estado.voz = { ok: rVoz.status === "fulfilled" };

  let vivo = false, edad_cron = null;
  const uc = Date.parse((salud_w || {}).ultimo_cron_ts || "");
  if (!Number.isNaN(uc)) { edad_cron = Math.round((Date.now() - uc) / 1000); vivo = edad_cron < 1200; }

  const nichos = resumenStock(idx);
  const cola = [];
  for (const [nicho, d] of Object.entries(nichos)) {
    for (const r of d.reels) {
      if (r.encolado_para && r.arreglado) cola.push({ cuando: r.encolado_para, nicho, reel: r.titulo || r.id, origen: "stock" });
    }
  }
  cola.sort((a, b) => a.cuando.localeCompare(b.cuando));
  const por_nicho = Object.fromEntries(Object.entries(nichos).map(([n, d]) => [n, { listos: d.listos, bloqueados: d.bloqueados }]));
  const pendientes_redob = Object.values(por_nicho).reduce((a, d) => a + d.bloqueados, 0);
  const quieto = { corriendo: false, stale: false, muerto: false, edad_seg: null, nube: true };

  const items_salud = [];
  if (!vivo) {
    items_salud.push({ clave: "worker", estado: "rojo", detalle: `Worker sin latido hace ${edad_cron ?? "?"} seg`,
                       que_hacer: "revisar wrangler deployments / cron", etapa_afectada: "publicado" });
  }
  const cuentasVoz = (voz || {}).cuentas || [];
  if (cuentasVoz.length && !cuentasVoz.some((x) => x.estado === "ok")) {
    items_salud.push({ clave: "voz", estado: "amarillo", detalle: "Ninguna cuenta de voz con cuota ahora",
                       que_hacer: "esperar el reset (~4am Charon / recargas Eleven)", etapa_afectada: "re_doblaje" });
  }
  const semaforo = items_salud.some((i) => i.estado === "rojo") ? "rojo" : items_salud.length ? "amarillo" : "verde";

  return {
    ts: new Date().toISOString(),
    nicho_activo: val(ui, {}).niche || "",
    etapas: {
      produccion: { ...quieto },
      re_doblaje: { ...quieto, pendientes: pendientes_redob },
      voz: voz || {},
      stock: { por_nicho, stale: !fuentes_estado.stock.ok },
      cola: cola.slice(0, 10),
      publicado: { hoy: (pubs || {}).items || [],
                   worker: { vivo, edad_cron_seg: edad_cron, ultimo_publish: (salud_w || {}).ultimo_publish,
                             ultimo_error: (salud_w || {}).ultimo_error } },
    },
    salud: { semaforo, items: items_salud },
    bandeja: { total: 0 },
    fuentes_estado,
  };
}

// «Videos listos» de la Fábrica: en la web solo existe el stock (no hay output/ local).
const PUBLICADOS_EN_LISTA = 30;
// Misma regla que tagDeId() del Worker de producción: etiqueta legible de cada video.
// El id del stock es stk-<5 primeras letras del nicho>-<n> (producir_stock.py).
const PREFIJO_NICHO = { bonsa: "bonsai", hidro: "hidroponia", terra: "terrarios", herbo: "herbologia" };
const PREFIJO_DE_NICHO = Object.fromEntries(Object.entries(PREFIJO_NICHO).map(([p, n]) => [n, p]));
const tagDeId = (id) => String(id || "").replace(/^stk-([a-z]{5})-/, (m, p) => `${PREFIJO_NICHO[p] || p}-`)
  .replace(/^stk-/, "").replace(/[^A-Za-z0-9_-]/g, "");
const fichaDe = (x) => ({ guion: x.guion || "", descripcion: x.descripcion || "", voz: x.voz || "",
                          sck_fb: `fb-${tagDeId(x.id)}`, sck_ig: `ig-${tagDeId(x.id)}` });
async function generados(env, niche) {
  const [idx, pubs] = await Promise.all([leerIndex(env), publicadosLista(env)]);
  const base = { origen: "stock", mb: null, descripcion: "", media: "", cancelado: false, publish_state: "",
                 instagram_queued: null, instagram_id: null, youtube_id: null };
  const out = [];
  // De lo publicado, solo los últimos PUBLICADOS_EN_LISTA: eran ~300 con su copy entero
  // (170-235 KB por nicho) y cada uno dibujaba su video (02/11/2026).
  const pubsNicho = pubs.filter((x) => x.nicho === niche).slice(-PUBLICADOS_EN_LISTA);
  for (const x of pubsNicho) {
    const d = parseFecha(x.ts);
    out.push({ ...base, id: x.id, mtime: d ? Math.floor(d / 1000) : 0, copy: x.copy || "", titulo: "",
               publicado: true, estado: "publicado", etiqueta: "PUBLICADO", cuando: cuandoTxt(env, d), iso: null,
               facebook_id: x.fb || null, ...fichaDe(x) });
  }
  for (const x of idx) {
    if (x.nicho !== niche || !x.arreglado) continue;
    const creado = Date.parse(String(x.creado || "").replace(" ", "T") + ":00-03:00");
    const comun = { ...base, id: x.id, copy: x.copy || "", titulo: x.titulo || "", publicado: false, facebook_id: null,
                    ...fichaDe(x), mtime: Number.isNaN(creado) ? 0 : Math.floor(creado / 1000) };
    if (!x.programado) {
      out.push({ ...comun, estado: "sin_publicar", etiqueta: "EN STOCK, SIN HORARIO", cuando: null, iso: null });
    } else {
      const d = parseFecha(x.programado);
      out.push({ ...comun, estado: "programado", etiqueta: "PROGRAMADO", cuando: cuandoTxt(env, d),
                 iso: d ? d.toISOString() : null });
    }
  }
  const prog = out.filter((v) => v.estado === "programado" && v.iso).sort((a, b) => a.iso.localeCompare(b.iso));
  const resto = out.filter((v) => !(v.estado === "programado" && v.iso)).sort((a, b) => b.mtime - a.mtime);
  const todos = [...prog, ...resto];
  return { videos: todos, sin_publicar: todos.filter((v) => ["sin_publicar", "programado"].includes(v.estado)),
           estado: { corriendo: false, id: null, resultado: null, error: null } };
}

// El video directo de R2 (con Range, para poder adelantar), sin abrir el bucket al público.
async function stockVideo(req, env, vid) {
  let item = (await leerIndex(env)).find((x) => x.id === vid);
  if (!item) item = (await publicadosLista(env)).find((x) => x.id === vid);   // ya publicado: sale del registro
  let key = item && item.video_key;
  if (!key && item && item.r2_url) key = decodeURIComponent(String(item.r2_url).split("/v/")[1] || "");
  if (!key) return json({ error: `No encontré el video de ${vid} en el stock.` }, 404);
  const rango = req.headers.get("Range");
  const obj = await env.REELS.get(key, rango ? { range: req.headers } : undefined);
  if (!obj) return json({ error: `El video de ${vid} no está en R2.` }, 404);
  const h = new Headers({ "Content-Type": (obj.httpMetadata && obj.httpMetadata.contentType) || "video/mp4",
                          "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=3600" });
  if (rango && obj.range) {
    const off = obj.range.offset ?? (obj.size - obj.range.suffix);
    const len = obj.range.length ?? (obj.range.suffix ?? obj.size - off);
    h.set("Content-Range", `bytes ${off}-${off + len - 1}/${obj.size}`);
    h.set("Content-Length", String(len));
    return new Response(obj.body, { status: 206, headers: h });
  }
  h.set("Content-Length", String(obj.size));
  return new Response(obj.body, { headers: h });
}

// ---- Reparto de horarios: copia de encolarStockAutomatico() de cloudflare-worker/src/index.js
// (que a su vez sigue a encolar_stock.py). Si cambia allá, cambiar acá.
const ART_MS = 3 * 3600 * 1000;
const HORAS_ART = [6, 18];
const HORAS_POR_NICHO = { hidroponia: [6, 18], bonsai: [6, 18], terrarios: [6, 18], herbologia: [6, 18] };
const PRIMERO_ENCOLADO = "hidroponia";

function proximosSlotsArt(desde, horas, n) {
  const ref = new Date(desde.getTime() - ART_MS);
  let anio = ref.getUTCFullYear(), mes = ref.getUTCMonth(), dia = ref.getUTCDate();
  const out = [];
  let guard = 0;
  while (out.length < n && guard < 400) {
    for (const h of horas) {
      const slot = new Date(Date.UTC(anio, mes, dia, h) + ART_MS);
      if (slot.getTime() > desde.getTime()) out.push(slot);
    }
    const sig = new Date(Date.UTC(anio, mes, dia) + 86400000);
    anio = sig.getUTCFullYear(); mes = sig.getUTCMonth(); dia = sig.getUTCDate();
    guard++;
  }
  return out.slice(0, n);
}

function repartirHorarios(st, toggles) {
  const encoladoOn = (n) => (toggles[n] ? toggles[n].encolado !== false : true);
  let nichos = [...new Set(st.filter((r) => r.arreglado).map((r) => r.nicho))].filter(encoladoOn);
  if (nichos.includes(PRIMERO_ENCOLADO)) nichos = [PRIMERO_ENCOLADO, ...nichos.filter((n) => n !== PRIMERO_ENCOLADO)];
  const grupos = new Map();
  for (const n of nichos) {
    const hs = (toggles[n] && horasValidas(toggles[n].horas)) || [];
    const horas = hs.length ? hs : (HORAS_POR_NICHO[n] || HORAS_ART);
    const clave = (hs.length || HORAS_POR_NICHO[n]) ? n : horas.join(",");
    if (!grupos.has(clave)) grupos.set(clave, { horas, nichos: [] });
    grupos.get(clave).nichos.push(n);
  }
  const ahora = new Date();
  let total = 0;
  for (const { horas, nichos: ng } of grupos.values()) {
    // Los fijados a mano (`fijo`) no se mueven, igual que en el Worker de Eugenia (02/01).
    const delGrupo = st.filter((r) => ng.includes(r.nicho) && r.arreglado);
    const fijos = delGrupo.filter((r) => r.fijo && r.programado);
    const idxGrupo = delGrupo.filter((r) => !fijos.includes(r));
    const ya = idxGrupo.filter((r) => r.programado).sort((a, b) => Date.parse(a.programado) - Date.parse(b.programado));
    const pend = idxGrupo.filter((r) => !r.programado);
    const colas = Object.fromEntries(ng.map((n) => [n, pend.filter((r) => r.nicho === n)]));
    const nuevos = [];
    let ronda = 0;
    while (ng.some((n) => colas[n].length)) {
      for (const n of (ronda % 2 === 0 ? ng : [...ng].reverse())) if (colas[n].length) nuevos.push(colas[n].shift());
      ronda++;
    }
    const orden = [...ya, ...nuevos];
    const ocupados = new Set(fijos.map((r) => Date.parse(r.programado)));
    const slots = proximosSlotsArt(ahora, horas, orden.length + fijos.length)
      .filter((s) => !ocupados.has(s.getTime())).slice(0, orden.length);
    orden.forEach((it, i) => { delete it.fijo; it.programado = slots[i].toISOString().replace(/\.\d+Z$/, "Z"); });
    total += orden.length;
  }
  return total;
}

async function stockCancelar(env, body) {
  const vid = String((body || {}).id || "").trim();
  if (!vid) return json({ error: "falta el id del reel" }, 400);
  const idx = await leerIndex(env);
  const item = idx.find((x) => x.id === vid);
  if (!item) return json({ error: `No encontré el reel ${vid} en el stock.` }, 404);
  if (!item.programado) return json({ ok: true, ya_estaba: true, id: vid });
  const era = item.programado;
  item.programado = "";
  const recompactados = repartirHorarios(idx, await leerJson(env, "state/toggles.json", {}));
  await env.REELS.put("stock/index.json", JSON.stringify(idx, null, 1), { httpMetadata: { contentType: "application/json" } });
  return json({ ok: true, id: vid, era, nuevo: item.programado || "", recompactados });
}

// ---- Videos YA SUBIDOS con su ficha completa (09/11/2026): video, copy, guion, descripción y etiquetas.
async function subidosLista(env, url) {
  const nicho = url.searchParams.get("nicho") || "";
  const pagina = Math.max(0, parseInt(url.searchParams.get("pagina") || "0", 10) || 0);
  const todos = (await publicadosLista(env)).filter((x) => !nicho || x.nicho === nicho)
    .sort((a, b) => String(b.ts || "").localeCompare(String(a.ts || "")));
  const items = todos.slice(pagina * 12, (pagina + 1) * 12).map((x) => ({
    id: x.id, nicho: x.nicho, ts: x.ts, cuando: x.ts ? new Date(x.ts).toISOString() : null, copy: x.copy || "",
    facebook_id: x.fb || null, instagram: x.ig !== false, portada_ms: x.portada_ms || 0, portada_fb: x.portada_fb || "",
    portada_palabra: x.portada_palabra || "", descripcion_origen: x.descripcion_origen || "", ...fichaDe(x),
    imagen: "https://marketing-ig-scheduler.goldentimeshift.workers.dev/v/reels/" + x.id + (x.portada_ms ? "_portada" : "_miniatura") + ".jpg",
    link_fb: x.fb ? `https://www.facebook.com/reel/${x.fb}` : "", link_ig: x.ig_permalink || "" }));
  return { ok: true, pagina, hay_mas: (pagina + 1) * 12 < todos.length,
           cuenta: { total: todos.length, con_guion: todos.filter((x) => x.guion).length, con_descripcion: todos.filter((x) => x.descripcion).length },
           items };
}

// ---- Ventas por origen y por video (08/11/2026): sale de ventas/ventas.json (webhook de Hotmart + historial).
function categoriaVenta(sck) {
  const s = String(sck || "").trim();
  let m;
  const NICHOS_RE = Object.values(PREFIJO_NICHO).join("|");
  if ((m = s.match(new RegExp(`^(fb|ig)-priv-(${NICHOS_RE})-([A-Za-z0-9_-]+)$`)))) {
    const pre = `stk-${PREFIJO_DE_NICHO[m[2]]}-`;
    return { origen: `Respuesta automática a comentarios (${m[1] === "fb" ? "FB" : "IG"}) · este reel`, video: pre + m[3], nicho: m[2], red: "priv-" + m[1] };
  }
  if ((m = s.match(new RegExp(`^(fb|ig)-(${NICHOS_RE})-([A-Za-z0-9_-]+)$`)))) {
    const pre = `stk-${PREFIJO_DE_NICHO[m[2]]}-`;
    return { origen: `Reel de ${m[1] === "fb" ? "Facebook" : "Instagram"}`, video: pre + m[3], nicho: m[2], red: m[1] };
  }
  const tabla = { whapp: "WhatsApp (Eugenia)", "wa-reeng": "WhatsApp (re-enganche)", "ig-priv": "Respuesta automática a comentarios (IG)",
                  "fb-priv": "Respuesta automática a comentarios (FB)", "fb-com": "Respuesta automática a comentarios (FB)",
                  "meta-ads": "Anuncios de Meta", historia: "Historias", "ig-bio": "Bio de Instagram", "fb-bio": "Web de la página de Facebook" };
  if (!s) return { origen: "Sin etiqueta (link sin marcar)" };
  return { origen: tabla[s] || `Otra etiqueta: ${s}` };
}

async function ventasResumen(env) {
  const todas = await leerJson(env, "ventas/ventas.json", []);
  const lista = Array.isArray(todas) ? todas : [];
  const desde = Date.now() - 90 * 86400e3;
  const ok = lista.filter((x) => ["APPROVED", "COMPLETE"].includes(x.estado) && Number(x.ts) >= desde);
  const porOrigen = new Map(), porVideo = new Map();
  for (const v of ok) {
    const c = categoriaVenta(v.sck);
    const o = porOrigen.get(c.origen) || { origen: c.origen, ventas: 0 };
    o.ventas++; porOrigen.set(c.origen, o);
    if (c.video) {
      const e = porVideo.get(c.video) || { id: c.video, nicho: c.nicho, ventas: 0, redes: {} };
      e.ventas++; e.redes[c.red] = (e.redes[c.red] || 0) + 1; porVideo.set(c.video, e);
    }
  }
  const ultimas = ok.sort((a, b) => b.ts - a.ts).slice(0, 12).map((v) => ({
    ts: v.ts, producto: v.producto, origen: categoriaVenta(v.sck).origen, sck: v.sck || "", video: categoriaVenta(v.sck).video || "" }));
  return { ok: true, dias: 90, total: ok.length,
           por_origen: [...porOrigen.values()].sort((a, b) => b.ventas - a.ventas),
           por_video: [...porVideo.values()].sort((a, b) => b.ventas - a.ventas),
           ultimas, webhook_activo: lista.some((x) => x.fuente === "webhook") };
}

// Copy de un reel ENCOLADO: leerlo y editarlo (Tomix, 08/11/2026: no se podía). El Worker de
// producción lo toma de acá al publicar, y además le pone el link de venta vigente del nicho.
async function stockCopyLeer(env, vid) {
  const item = (await leerIndex(env)).find((x) => x.id === vid);
  if (!item) return json({ error: `No encontré el reel ${vid} en el stock.` }, 404);
  return json({ ok: true, id: vid, copy: item.copy || "" });
}

async function stockCopyGuardar(env, body) {
  const vid = String((body || {}).id || "").trim();
  const copy = String((body || {}).copy == null ? "" : body.copy).replace(/\r\n/g, "\n").trim();
  if (!vid) return json({ error: "falta el id del reel" }, 400);
  if (copy.length < 20) return json({ error: "El copy quedó casi vacío: no lo guardo." }, 400);
  if (copy.length > 4000) return json({ error: "El copy es demasiado largo (máximo 4000 letras)." }, 400);
  const idx = await leerIndex(env);
  const item = idx.find((x) => x.id === vid);
  if (!item) return json({ error: `No encontré el reel ${vid}: puede que ya haya salido.` }, 404);
  item.copy = copy;
  await env.REELS.put("stock/index.json", JSON.stringify(idx, null, 1), { httpMetadata: { contentType: "application/json" } });
  return json({ ok: true, id: vid });
}

async function stockEliminar(env, body) {
  const vid = String((body || {}).id || "").trim();
  if (!vid) return json({ error: "falta el id del reel" }, 400);
  const idx = await leerIndex(env);
  const item = idx.find((x) => x.id === vid);
  if (!item) return json({ error: `No encontré el reel ${vid} en el stock.` }, 404);
  await env.REELS.put("stock/index.json", JSON.stringify(idx.filter((x) => x.id !== vid), null, 1),
    { httpMetadata: { contentType: "application/json" } });
  let aviso = "";
  if (item.video_key) {
    try { await env.REELS.delete(item.video_key); }
    catch { aviso = "el video quedó huérfano en R2 (no se pudo borrar el archivo, pero ya no aparece en el panel)."; }
  }
  return json({ ok: true, id: vid, aviso });
}

// ---------------------------------------------------------------- charlas

async function waEstado(env) {
  let lista;
  try { lista = await prod(env, "/wa-chats"); } catch (e) {
    return { error: String(e).slice(0, 80), chats: [], global_pausada: false, chat_off: [] };
  }
  if (!Array.isArray(lista)) return { error: errorWorker(lista), chats: [], global_pausada: false, chat_off: [] };
  const otro = async (path, campo, def) => {
    try { const d = await prod(env, path); return d ? d[campo] : def; } catch { return def; }
  };
  const [gp, off0] = await Promise.all([otro("/wa-pausa", "pausada", false), otro("/wa-chat", "chat_off", [])]);
  const off = Array.isArray(off0) ? off0 : [];
  const now = Math.floor(Date.now() / 1000);
  const por = {};
  for (const c of lista) {
    const n = c && c.de;
    if (!n) continue;
    const ts = parseInt(c.ts || 0, 10) || 0;
    const e = por[n] || (por[n] = { num: n, ultimo: 0, texto: "", resp: "", msgs: [] });
    e.msgs.push({ lead: c.texto || "", bot: c.respuesta || "", ts });
    if (ts > e.ultimo) { e.ultimo = ts; e.texto = c.texto || ""; e.resp = c.respuesta || ""; }
  }
  const salida = Object.values(por).map((e) => {
    const h = (now - e.ultimo) / 3600;
    e.msgs.sort((a, b) => a.ts - b.ts);
    return { ...e, horas: Math.round(h * 10) / 10, dentro24: h < 24, off: off.includes(e.num) };
  }).sort((a, b) => b.ultimo - a.ultimo);
  return { chats: salida, global_pausada: !!gp, chat_off: off };
}

// ---------------------------------------------------------------- Agent Tower

// El estado de Eugenia como agentes de la oficina 3D (analisis/AGENT_TOWER.md). Solo lee.
// Un agente sin dato en vivo queda "libre" y sin texto: acá no se inventa actividad.
const TORRE_CACHE_S = 20;        // la oficina sondea cada 10 s; R2 se lee cada 20
const TORRE_FRESCO_MS = 180e3;   // un aviso de producción más viejo ya no cuenta
const TORRE_CHATS = 24;
const CURSO = { hidroponia: "Hidroponía", bonsai: "Bonsái", terrarios: "Terrarios", herbologia: "Plantas" };

// Contesta con la última lista guardada y la renueva DESPUÉS de contestar: si armar la nueva
// falla, la oficina sigue con la última buena. Si quedó vieja, el CEO lo dice (no pasa por actual).
async function torreCacheada(env, ctx) {
  const key = "panel/cache/torre.json";
  let c = await leerJson(env, key, null);
  const armar = async () => {
    const n = { ts: Date.now(), data: await torre(env, (c && c.data && c.data.nichos) || {}) };
    await escribirJson(env, key, n);
    return n;
  };
  if (!c) c = await armar();
  else if (Date.now() - c.ts >= TORRE_CACHE_S * 1000) ctx.waitUntil(armar().catch((e) => console.error("[torre]", e && e.stack || e)));
  const { nichos, ...resto } = c.data;   // el mapa número -> curso no sale de acá
  if (Date.now() - c.ts > TORRE_FRESCO_MS) {
    resto.agentes = resto.agentes.map((a) => (a.id === "eu-ceo"
      ? { ...a, estado: "esperando", tarea: `Datos del ${cuandoTxt(env, new Date(c.ts))}: actualizando` } : a));
  }
  return resto;
}

// Los números de cada reel para el Researcher del Castillo (06/12, analisis/AGENT_TOWER.md). Son
// estadísticas de Instagram: nada de clientes. Solo reels ya medidos y con 3 días o más publicados
// (antes, los números todavía están subiendo y compararlos engaña).
async function torreMetricas(env) {
  const M = await leerJson(env, "stock/metricas_ig.json", {});
  const reels = Object.entries((M && M.reels) || {})
    .filter(([, r]) => r.leido && !r.borrado && r.reach != null && Date.parse(r.leido) - parseFecha(r.pub) > 3 * 86400e3)
    .map(([id, r]) => ({ id, nicho: r.nicho, pub: new Date(parseFecha(r.pub)).toISOString(), gancho: String(r.gancho || "").replace(/\d+,\d+,\d+,,/g, "").replace(/\s+/g, " ").trim(), views: r.views, reach: r.reach,
      shares: r.shares, saved: r.saved, likes: r.likes, skip: r.reels_skip_rate }));
  return { ok: true, actualizado: (M && M.actualizado) || null, reels };
}

// Cuándo se publicaron los últimos videos. stock/publicados.json pesa más de 1 MB (guiones y
// descripciones) y crece: se lee solo el final, que alcanza de sobra para los de hoy.
// shortcut: 400 KB son unos 60 videos; si un día se publican más, subir el número.
async function ultimasPublicaciones(env) {
  const o = await env.REELS.get("stock/publicados.json", { range: { suffix: 400e3 } });
  return o ? [...(await o.text()).matchAll(/"ts"\s*:\s*"([^"]+)"/g)].map((m) => +parseFecha(m[1])) : [];
}

// Un botón de Agent Tower. `agente` y `accion` vienen de la lista que mandó torre(); acá se
// vuelven a validar: nada de lo que llega se usa sin pasar por un caso conocido.
async function torreAccion(env, body) {
  const agente = String((body || {}).agente || ""), accion = String((body || {}).accion || "");
  const listo = async (mensaje, extra = {}) => {
    await env.REELS.delete("panel/cache/torre.json");   // que la oficina vea el cambio en el próximo sondeo
    return { ok: true, mensaje, ...extra };
  };
  const de = async (r) => { const d = await r.json(); return d.ok ? null : { ok: false, mensaje: d.error || d.motivo || "no se pudo" }; };
  let m;
  if ((m = agente.match(/^eu-chat-(\d{6})$/))) {
    // La oficina solo conoce las últimas 6 cifras: el número entero se resuelve acá.
    const convs = await leerJson(env, "wa/conversaciones.json", []);
    const nums = [...new Set((Array.isArray(convs) ? convs : []).map((c) => String((c && c.de) || "")).filter((n) => n.endsWith(m[1])))];
    if (nums.length !== 1) return { ok: false, mensaje: "No pude ubicar ese chat." };
    const num = nums[0];
    if (accion === "chat:on" || accion === "chat:off") {
      await prod(env, "/wa-chat", { num, set: accion.slice(5) });
      return listo(accion === "chat:on" ? "Eugenia vuelve a contestar este chat." : "Eugenia no contesta más este chat hasta que lo prendas.");
    }
    if (accion === "escribir") {
      // El texto va en el cuerpo de un POST al Worker (nunca en la URL).
      const r = await env.PROD.fetch(new Request("https://prod/wa-escribir", { method: "POST",
        headers: { "Content-Type": "application/json", "X-Panel-Key": env.PANEL_KEY || "", "User-Agent": "eugenia-panel" },
        body: JSON.stringify({ num, texto: String((body || {}).valor || "") }) }));
      const d = await r.json().catch(() => null);
      if (!d || !d.ok) return { ok: false, mensaje: (d && d.motivo) || errorWorker(d) };
      return listo("Mensaje enviado.");
    }
    if (accion === "forzar:ver" || accion === "forzar:mandar") {
      const d = await prod(env, "/wa-forzar", { num, dry: accion === "forzar:ver" ? "1" : null });
      if (!d || !d.ok) return { ok: false, mensaje: (d && d.motivo) || errorWorker(d) };
      if (d.dry) return { ok: true, mensaje: "Esto es lo que le mandaría:\n\n" + d.mandaria.join("\n\n"),
                          sigue: { id: "forzar:mandar", texto: "Mandar esta respuesta ahora",
                                   confirmar: "Le llega un mensaje real a esta persona. Si pasaron más de 24 h desde su último mensaje, WhatsApp no lo entrega." } };
      return listo(`Mandado (${d.mando.length} mensaje${d.mando.length > 1 ? "s" : ""}).`);
    }
    return { ok: false, mensaje: "Ese botón no existe." };
  }
  if (agente === "eu-ceo" && accion === "produccion") {
    // El mismo tablero de /produccion, en texto, para leerlo sin salir de la oficina.
    const d = await produccion(env);
    const cta = (o) => Object.entries(o).map(([k, n]) => `${n} ${k}`).join(", ") || "nada";
    return { ok: true, mensaje: [
      ...d.cursos.map((c) => `${c.semaforo === "verde" ? "🟢" : c.semaforo === "amarillo" ? "🟡" : "🔴"} ${c.curso}: ${c.en_cola} en cola (hasta el ${c.hasta || "—"}). Ayer salieron ${c.por_dia.at(-2).n}. En cola: ${cta(c.tipos_cola)}; voz: ${cta(c.voces_cola)}.`),
      "", "ElevenLabs: " + (d.eleven.map((e) => `cuenta ${e.n}: ${e.quedan ?? "?"} letras`).join(" · ") || "sin datos"),
      `Última producción: ${d.ultima_produccion.cuando || "sin aviso"}${d.ultima_produccion.corriendo ? " (corriendo ahora)" : ""}`,
      "", "QUÉ MIRAR:", ...(d.riesgos.length ? d.riesgos.map((r) => `${r.nivel === "rojo" ? "🔴" : r.nivel === "amarillo" ? "🟡" : "ℹ️"} ${r.texto}`) : ["Nada trabado."]),
    ].join("\n") };
  }
  if (agente === "eu-publisher" && (m = accion.match(/^subidos:(\d{1,3})$/))) {
    // La pestaña "Subidos" del panel: cada video con su copy, guion, descripción y enlaces.
    const d = await subidosLista(env, new URL(`https://x/?pagina=${m[1]}`));
    return { ok: true, mensaje: `${d.cuenta.total} videos subidos · ${d.cuenta.con_guion} con guion guardado · ${d.cuenta.con_descripcion} con descripción guardada.`,
      fichas: d.items.map((x) => ({
        titulo: `${CURSO[x.nicho] || x.nicho} · ${x.ts ? cuandoTxt(env, parseFecha(x.ts) || new Date(x.ts)) : ""}`,
        sub: [[x.facebook_id && "Facebook", x.instagram && "Instagram"].filter(Boolean).join(" · "), x.voz,
              x.portada_palabra && `portada: «${x.portada_palabra}»`, `etiquetas: ${x.sck_fb} · ${x.sck_ig}`].filter(Boolean).join(" · "),
        imagen: x.imagen,
        enlaces: [x.link_ig && { texto: "Ver en Instagram", url: x.link_ig }, x.link_fb && { texto: "Ver el post en Facebook", url: x.link_fb }].filter(Boolean),
        bloques: [["Copy (el texto del post)", x.copy], ["Guion (lo que dice la voz)", x.guion], ["Descripción (lo que se ve)", String(x.descripcion || "").slice(0, 3000)]]
          .filter(([, t]) => t).map(([titulo, texto]) => ({ titulo, texto })),
      })),
      sigue: d.hay_mas ? { id: `subidos:${Number(m[1]) + 1}`, texto: "Ver más viejos" } : undefined };
  }
  if (agente === "eu-messenger" && accion === "anteriores") {
    const viejos = torreChats(await leerJson(env, "wa/conversaciones.json", [])).filter((ch) => !enVentana(ch, Date.now()));
    const n = Math.min(viejos.length, 30);
    return { ok: true, mensaje: viejos.length ? `Los ${n} más nuevos de ${viejos.length}. Solo para leer: pasaron las 24 h y WhatsApp ya no les entrega un mensaje común.` : "No hay chats anteriores.",
      fichas: viejos.slice(0, n).map((ch) => ({
        titulo: `Chat ···${ch.num.slice(-4)} · ${cuandoTxt(env, new Date(ch.ultimo))}`,
        sub: `${ch.msgs.at(-1).bot ? "Contestado" : "SIN CONTESTAR"} · ${(ch.msgs.at(-1).lead || ch.msgs.at(-1).bot).slice(0, 80)}`,
        bloques: ch.msgs.slice(-20).flatMap((m) => [m.lead && { titulo: `Cliente · ${cuandoTxt(env, new Date(m.ts))}`, texto: m.lead }, m.bot && { titulo: "Eugenia", texto: m.bot }].filter(Boolean)),
      })) };
  }
  if (agente === "eu-messenger" && (accion === "wa-pausa:on" || accion === "wa-pausa:off")) {
    await prod(env, "/wa-pausa", { set: accion.slice(9) });
    return listo(accion === "wa-pausa:on" ? "Eugenia quedó pausada en todo WhatsApp." : "Eugenia volvió a contestar WhatsApp.");
  }
  if ((m = accion.match(/^tg:([a-z]+):(fb|ig|yt|ig_prueba|produccion|encolado):([01])$/))) {
    const duenio = { produccion: "eu-dispatcher", encolado: "eu-scheduler" }[m[2]] || "eu-publisher";
    if (!CURSO[m[1]] || agente !== duenio) return { ok: false, mensaje: "Ese botón no existe." };
    return (await de(await togglesSet(env, { nicho: m[1], clave: m[2], valor: m[3] === "1" }))) || listo(`${m[2]} de ${CURSO[m[1]]}: ${m[3] === "1" ? "prendido" : "apagado"}.`);
  }
  if (agente === "eu-scheduler" && (m = accion.match(/^horas:([a-z]+)$/)) && CURSO[m[1]]) {
    const horas = String((body || {}).valor || "").split(/[^0-9]+/).filter(Boolean).map(Number);
    return (await de(await togglesSet(env, { nicho: m[1], clave: "horas", valor: horas }))) || listo(`${CURSO[m[1]]} publica a las ${horas.join(" y ")} h.`);
  }
  if (agente === "eu-arquitecto" && (m = accion.match(/^regla:([a-z]+):([a-z_0-9]+):([01])$/)) && CURSO[m[1]] && REGLAS_NICHO[m[2]]) {
    // reglasSet pisa el texto de la regla: se le pasa el que ya estaba guardado.
    const g = ((await leerJson(env, `wa/reglas_${m[1]}.json`, {})) || {})[m[2]] || {};
    return (await de(await reglasSet(env, m[1], { reglas: { [m[2]]: { activa: m[3] === "1", texto: g.texto || "" } } })))
      || listo(`${REGLAS_NICHO[m[2]].titulo} (${CURSO[m[1]]}): ${m[3] === "1" ? "activa" : "apagada"}.`);
  }
  if (agente === "eu-scheduler" && (m = accion.match(/^cancelar:([\w-]+)$/))) {
    return (await de(await stockCancelar(env, { id: m[1] }))) || listo(`${m[1]} salió de la cola.`);
  }
  if (agente === "eu-librarian" && (m = accion.match(/^eliminar:([\w-]+)$/))) {
    return (await de(await stockEliminar(env, { id: m[1] }))) || listo(`${m[1]} eliminado del stock.`);
  }
  return { ok: false, mensaje: "Ese botón no existe." };
}

// wa/conversaciones.json agrupado por número, del chat más nuevo al más viejo.
function torreChats(convs) {
  const por = {};
  for (const m of Array.isArray(convs) ? convs : []) {
    if (!m || !m.de) continue;
    const ts = (parseInt(m.ts || 0, 10) || 0) * 1000;
    const ch = por[m.de] || (por[m.de] = { num: String(m.de), ultimo: 0, escribio: 0, msgs: [] });
    ch.msgs.push({ lead: String(m.texto || "").slice(0, 2000), bot: String(m.respuesta || "").slice(0, 2000), ts });
    if (ts > ch.ultimo) ch.ultimo = ts;
    if (m.texto && ts > ch.escribio) ch.escribio = ts;
  }
  const l = Object.values(por).sort((a, b) => b.ultimo - a.ultimo);
  for (const ch of l) ch.msgs.sort((a, b) => a.ts - b.ts);
  return l;
}
// La ventana de WhatsApp: 24 h desde el último mensaje del CLIENTE (lo que mande Eugenia no la alarga).
const enVentana = (ch, ahora) => ahora - ch.escribio < 24 * 3600e3;

// El contador del embudo (31/12): lo miran la pestaña Tracker y el personaje de la oficina.
async function tracker(env) {
  const [visitas, ig, fb, mensajes, lista, enviados, ventas] = await Promise.all([leerJson(env, "web/visitas.json", {}), leerJson(env, "stock/metricas_ig.json", {}),
    leerJson(env, "stock/metricas_fb.json", {}), leerJson(env, "web/mensajes.json", {}), leerJson(env, "mail/lista.json", []), leerJson(env, "mail/enviados.json", []), leerJson(env, "ventas/ventas.json", [])]);
  const ahora = new Date(), t = filasTracker({ visitas, ig, fb, mensajes, lista, enviados, ventas });
  return { ok: true, hoy: diaTz(env, ahora), cuando: cuandoTxt(env, ahora), pasos: PASOS, cursos: CURSOS, ...t,
    semana: totales(t.filas, diaTz(env, new Date(ahora - 6 * 86400e3))), dia: totales(t.filas, diaTz(env, ahora)) };
}

async function torre(env, nichosPrevios) {
  const ahora = Date.now(), hoy = diaTz(env, new Date());
  const [idx, pubs, salud, convs, pr, ca, igc, fbc, seg, ventas, bov, chatOff, pausa, tg, fallidas, yt, dms, precios, carritos, mails] = await Promise.all([
    leerIndex(env), ultimasPublicaciones(env), leerJson(env, "state/worker_health.json", {}),
    leerJson(env, "wa/conversaciones.json", []), leerJson(env, "torre/productor.json", null),
    leerJson(env, "torre/catalogo.json", null), leerJson(env, "wa/ig_comentarios.json", []),
    leerJson(env, "wa/fb_comentarios.json", []), leerJson(env, "wa/seguimientos_dia.json", {}),
    leerJson(env, "ventas/ventas.json", []), leerBoveda(env).catch(() => ({})),
    leerJson(env, "wa/chat_off.json", []), leerJson(env, "wa/eugenia_pausada.json", {}), leerJson(env, "state/toggles.json", {}),
    leerJson(env, "fuentes/fallidas.json", {}), leerJson(env, "stock/youtube.json", {}),
    leerJson(env, "wa/dm_pagina_log.json", []), leerJson(env, "wa/precios_pais.json", {}),
    leerJson(env, "mail/lista.json", []), leerJson(env, "mail/enviados.json", []),
  ]);
  const vivo = (l) => (l && l.corriendo && ahora - Date.parse(l.ts || "") < TORRE_FRESCO_MS ? l : null);
  const p = vivo(pr), c = vivo(ca);
  const curso = (n) => CURSO[n] || n || "";
  const corto = (s, n = 240) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);
  const hora = (d) => fechaTz(env, d, { hour: "2-digit", minute: "2-digit" });
  const esHoy = (ms) => ms && ahora - ms < 25 * 3600e3 && diaTz(env, new Date(ms)) === hoy;

  const A = [];
  const ag = (id, nombre, rol, equipo, estado = "libre", tarea = "", extra = {}) =>
    A.push({ id: "eu-" + id, nombre, rol, equipo, estado, tarea: corto(tarea, 280), ...extra });
  const si = (cond, tarea) => (cond ? ["trabajando", tarea] : ["libre", ""]);
  const DIR = "Eugenia · Dirección", PRO = "Eugenia · Producción", PUB = "Eugenia · Publicación", VEN = "Eugenia · Ventas";

  // Sin nada en curso, cada agente muestra su último trabajo real: el reel más nuevo del stock
  // (producir_stock.py anota `creado` en UTC).
  const ult = [...idx].sort((a, b) => String(b.creado || "").localeCompare(String(a.creado || "")))[0] || {};
  const ultD = ult.creado && parseFecha(String(ult.creado).replace(" ", "T") + "Z");
  const ultCuando = ultD ? cuandoTxt(env, ultD) : "";
  // --- Producción: un agente por paso (04/12, Tomix: "de cada cosa, hacé un agente"). Los avisos
  // de GitHub (torre/productor.json y torre/catalogo.json) dicen en cuál está; `de` es quién le
  // pasó el trabajo, para que la paloma vuele de un paso al siguiente.
  const e = p && p.etapa, v = (p && p.video_actual) || "", ec = c && c.etapa;
  const paso = (id, nombre, rol, etapas, haciendo, ultimo, de) =>
    ag(id, nombre, rol, PRO, etapas.includes(e) ? "trabajando" : "libre", etapas.includes(e) ? haciendo : ultimo || "",
      etapas.includes(e) && de ? { de: "eu-" + de } : {});
  ag("researcher", "Buscador", "researcher", PRO, ...si(ec === "buscando" || ec === "bajando",
    ec === "bajando" ? `Bajando ${c.video || "un video"} de TikTok y mandándolo a GitHub (${curso(c.nicho)})`
                     : `Buscando videos nuevos en TikTok: ${curso(c && c.nicho)}`));
  // Sin catálogo en curso: cuándo fue el último (el aviso queda guardado aunque ya terminó).
  const ultCat = ca && parseFecha(ca.ts);
  if (!c && ultCat && ca.nicho) A.at(-1).tarea = `Último catálogo: ${curso(ca.nicho)}, ${cuandoTxt(env, ultCat)}`;
  paso("dispatcher", "Selector", "dispatcher", ["eligiendo", "seleccion"],
    e === "seleccion" ? `Eligió el video ${v} (${curso(p.nicho)}, ${p.clase || ""})` : `Eligiendo los videos de ${curso(p && p.nicho)}`,
    ult.id ? `Último video elegido: ${ult.fuente || ult.id} para ${curso(ult.nicho)}` : "", "researcher");
  ag("worker", "Analista", "worker", PRO, e === "analisis" || ec === "escuchando" ? "trabajando" : "libre",
    e === "analisis" ? `Gemini mira el video ${v} y lo describe` : ec === "escuchando" ? `Gemini escucha ${(c && c.video) || "un video"} (${curso(c && c.nicho)})`
      : ult.descripcion ? `Última descripción (${ult.id}): ${corto(ult.descripcion, 200)}` : "",
    e === "analisis" ? { de: "eu-dispatcher" } : {});
  paso("guionista", "Guionista", "guionista", ["guion"], `Escribe el guion de ${v} con la descripción: ${(p && p.descripcion) || ""}`,
    ult.guion ? `Último guion (${ult.id}, ${ultCuando}): ${ult.guion}` : "", "worker");
  paso("copywriter", "Copywriter", "copywriter", ["copy"], `Escribe el copy de ${v} con la descripción y el guion: ${(p && p.guion) || ""}`,
    ult.copy ? `Último copy (${ult.id}): ${ult.copy}` : "", "guionista");
  paso("locutor", "Locutor", "locutor", ["voz"], `Manda el guion de ${v} a ElevenLabs / Google`,
    ult.voz ? `Última voz: ${ult.voz}, en ${ult.id}` : "", "guionista");
  paso("animator", "Montaje", "animator", ["montaje"], `Pone la voz (${(p && p.voz) || "?"}) sobre el video ${v}`,
    ult.id ? `Último video armado: ${ult.id} de ${curso(ult.nicho)}, ${ultCuando}` : "", "locutor");
  paso("subtitulos", "Subtítulos", "subtitulos", ["subtitulos"], `Quema los subtítulos de ${v}`, "", "animator");
  paso("designer", "Mockup", "designer", ["mockup"], `Pone el mockup del curso en ${v}`, "", "subtitulos");
  paso("logo", "Logo", "logo", ["logo"], `Pone el logo en ${v}`, "", "designer");
  paso("portada", "Portada", "portada", ["portada"], `Elige la portada de ${v}`,
    ult.portada_palabra ? `Última portada: en la palabra "${ult.portada_palabra}" de ${ult.id}` : "", "logo");
  ag("reviewer", "Reviewer", "reviewer", PRO);
  ag("arbiter", "Arbiter", "arbiter", PRO, e === "stock" ? "trabajando" : "libre",
    e === "stock" ? `${v} aprobado: entra al stock` : `${Object.keys(fallidas || {}).length} fuentes con fallos anotados`,
    e === "stock" ? { de: "eu-portada" } : {});
  const listos = {};
  for (const r of idx) if (r.arreglado) listos[r.nicho] = (listos[r.nicho] || 0) + 1;
  ag("librarian", "Librarian", "librarian", PRO, e === "stock" ? "trabajando" : "libre",
    e === "stock" ? `Guardando ${v} en el stock`
      : "Stock: " + (Object.entries(listos).map(([n, k]) => `${curso(n)} ${k}`).join(" · ") || "vacío"),
    e === "stock" ? { de: "eu-arbiter" } : {});

  // --- Publicación (state/worker_health.json lo escribe el Worker de producción)
  const cola = idx.filter((r) => r.arreglado && r.programado).sort((a, b) => String(a.programado).localeCompare(String(b.programado)));
  const prox = cola[0] && parseFecha(cola[0].programado);
  ag("scheduler", "Scheduler", "scheduler", DIR, "libre",
    cola.length ? `Próximo: ${curso(cola[0].nicho)} ${prox ? cuandoTxt(env, prox) : cola[0].programado} (${cola.length} en cola)` : "Cola vacía");
  const up = salud.ultimo_publish || {}, dup = parseFecha(up.ts);
  const cronMin = Math.round((ahora - Date.parse(salud.ultimo_cron_ts || "")) / 60e3);
  const atrasado = !(cronMin < 20);   // también si nunca corrió (NaN)
  ag("publisher", "Publisher", "publisher", PUB,
    atrasado ? "esperando" : dup && ahora - dup < 15 * 60e3 ? "trabajando" : "libre",
    atrasado ? `Esperando el reloj de Cloudflare (${Number.isNaN(cronMin) ? "sin señal" : `hace ${cronMin} min`})`
      : dup ? `${ahora - dup < 15 * 60e3 ? "Publicó" : "Último"}: ${up.reel || ""} de ${curso(up.nicho)}, ${hora(dup)}` : "");
  const pubHoy = pubs.filter(esHoy);
  const ultPub = pubHoy.length ? new Date(Math.max(...pubHoy)) : null;
  ag("validator", "Validator", "validator", PUB, "libre", `Publicados hoy: ${pubHoy.length}${ultPub ? ` (el último a las ${hora(ultPub)})` : ""}`);
  ag("fixer", "Fixer", "fixer", PUB, ...si(atrasado, "Revisando por qué el reloj de Cloudflare no corre"));
  ag("watchman", "Watchman", "watchman", DIR, atrasado ? "fallo" : "libre",
    atrasado ? "El reloj de Cloudflare está atrasado" : `Reloj de Cloudflare al día (hace ${cronMin} min)`);
  ag("reflector", "Reflector", "reflector", PUB);
  const subidos = Object.entries((yt && yt.subidos) || {}).map(([id, x]) => ({ id, nicho: x.nicho, d: parseFecha(x.ts) })).filter((x) => x.d).sort((a, b) => b.d - a.d);
  ag("youtube", "YouTube", "youtube", PUB, subidos[0] && ahora - subidos[0].d < 15 * 60e3 ? "trabajando" : "libre",
    subidos.length ? `${subidos.filter((x) => esHoy(+x.d)).length} subidos hoy · último: ${subidos[0].id} de ${curso(subidos[0].nicho)}, ${cuandoTxt(env, subidos[0].d)}` : "");
  ag("arquitecto", "Arquitecto", "arquitecto", DIR);
  ag("gatekeeper", "Gatekeeper", "gatekeeper", DIR, "libre", `${Object.keys(bov || {}).length} llaves en la bóveda`);

  // --- Ventas: WhatsApp, comentarios, seguimientos y Hotmart
  // En la sala, solo los que todavía se pueden contestar (06/12, Tomix: los de hace días parecían
  // atendidos, y WhatsApp no les entrega mensajes). Los demás, en el botón del Messenger.
  const todos = torreChats(convs);
  const chats = todos.filter((ch) => enVentana(ch, ahora));
  const chatsHoy = chats.filter((ch) => esHoy(ch.ultimo)).length;
  const nichos = {};
  await Promise.all(chats.slice(0, TORRE_CHATS).map(async (ch) => {
    nichos[ch.num] = nichosPrevios[ch.num] || ((await leerJson(env, `wa/nicho/${ch.num}.json`, null)) || {}).nicho || "";
  }));
  const comHoy = [...(Array.isArray(igc) ? igc : []), ...(Array.isArray(fbc) ? fbc : [])].filter((x) => x && esHoy(x.ts));
  const reciente = (ms) => ahora - ms < 10 * 60e3;
  const apagado = (num) => Array.isArray(chatOff) && chatOff.includes(num);
  ag("messenger", "Messenger", "messenger", "WhatsApp",
    chats.some((ch) => reciente(ch.ultimo)) ? "trabajando" : "libre",
    `${chats.length} chats que se pueden contestar (escribieron en las últimas 24 h) · ${todos.length - chats.length} anteriores`);
  // Comentarios y privados de Instagram y Facebook (los contesta el mismo Worker).
  const ultCom = comHoy.length ? Math.max(...comHoy.map((x) => x.ts)) : 0;
  ag("comentarios", "Comentarios", "comentarios", VEN, ultCom && reciente(ultCom) ? "trabajando" : "libre",
    `${comHoy.length} comentarios contestados hoy` + (ultCom ? ` (último a las ${hora(new Date(ultCom))})` : ""));
  const dmHoy = (Array.isArray(dms) ? dms : []).filter((x) => x && esHoy(x.ts));
  const ultDm = dmHoy.length ? Math.max(...dmHoy.map((x) => x.ts)) : 0;
  ag("privados", "Privados", "privados", VEN, ultDm && reciente(ultDm) ? "trabajando" : "libre",
    `${dmHoy.length} privados hoy (${dmHoy.filter((x) => x.ok === false).length} con error)` + (ultDm ? ` · último a las ${hora(new Date(ultDm))}` : ""));
  ag("precios", "Precios", "precios", VEN, "libre", `${Object.keys(precios || {}).length} países con precio cargado`);
  ag("remarketing", "Remarketing WhatsApp", "remarketing", VEN, "libre",
    seg && seg.fecha ? (seg.fecha === hoy ? `${seg.n || 0} seguimientos por WhatsApp hoy` : `Últimos seguimientos por WhatsApp: ${seg.n || 0} el ${seg.fecha}`) : "");
  // Carritos abandonados y sus mails (06/12): desde el 30/11, cuando Hotmart empezó a avisarlos. Solo
  // cantidades. Los envíos de antes se guardaban sin "|curso", por eso no entran en la cuenta.
  const carts = carritos.filter((x) => x.ts >= Date.parse("2026-11-30T03:00:00Z"));
  const ultCart = Math.max(0, ...carts.map((x) => x.ts));
  ag("carritos", "Carritos", "carritos", VEN, ultCart && reciente(ultCart) ? "trabajando" : "libre",
    `${carts.length} carritos abandonados sin comprar desde el 30/11` + (ultCart ? ` (último: ${cuandoTxt(env, new Date(ultCart))})` : "")
      + ` · ${mails.filter((x) => x.includes("|")).length} mails de recuperación enviados`);
  const ventasHoy = (Array.isArray(ventas) ? ventas : []).filter((x) => ["APPROVED", "COMPLETE"].includes(x.estado) && esHoy(Number(x.ts)));
  ag("cajero", "Cajero", "cajero", VEN, ventasHoy.some((x) => ahora - Number(x.ts) < 15 * 60e3) ? "trabajando" : "libre",
    `Ventas hoy: ${ventasHoy.length}` + (() => {
      const u = Math.max(0, ...(Array.isArray(ventas) ? ventas : []).filter((x) => ["APPROVED", "COMPLETE"].includes(x.estado)).map((x) => Number(x.ts) || 0));
      return u ? ` · última venta: ${cuandoTxt(env, new Date(u))}` : "";
    })());
  for (const ch of chats.slice(0, TORRE_CHATS)) {
    const ult = ch.msgs.at(-1);
    ag("chat-" + ch.num.slice(-6), "Chat ···" + ch.num.slice(-4), "chat", "WhatsApp",
      !ult.bot && ahora - ult.ts < 3600e3 ? "esperando" : reciente(ch.ultimo) ? "trabajando" : "libre",
      // Que se vea de un vistazo si quedó contestado y de cuándo es (04/12: uno del 25/11 parecía pendiente).
      (nichos[ch.num] ? `Consultó por ${curso(nichos[ch.num])} · ` : "Todavía no nombró un curso · ")
        + (apagado(ch.num) ? "Eugenia APAGADA en este chat · " : "")
        + (ult.bot ? "Contestado" : "SIN CONTESTAR") + ` el ${cuandoTxt(env, new Date(ult.ts)).slice(0, 5)} ${hora(new Date(ult.ts))} · ` + (ult.lead || ult.bot),
      // El chat va entero (todo lo que hay de ese número en wa/conversaciones.json) y con casilla para escribirle.
      { jefe: "eu-messenger", chat: ch.msgs, acciones: [
        { id: "escribir", texto: "Enviar", pide: "Escribile a este chat…" },
        apagado(ch.num) ? { id: "chat:on", texto: "Prender a Eugenia en este chat" } : { id: "chat:off", texto: "Apagar a Eugenia en este chat" },
        { id: "forzar:ver", texto: "Forzar respuesta (primero te la muestro)" },
      ] });
  }

  // --- Botones (analisis/AGENT_TOWER.md): lo mismo que maneja el panel, en el agente que corresponde.
  const botones = (id, lista) => { const a = A.find((x) => x.id === "eu-" + id); if (a) a.acciones = lista; };
  const prendido = (n, k) => !tg[n] || tg[n][k] !== false;
  const reglasG = await Promise.all(Object.keys(CURSO).map((n) => leerJson(env, `wa/reglas_${n}.json`, {})));
  const interruptor = (n, k, nombre) => ({ id: `tg:${n}:${k}:${prendido(n, k) ? 0 : 1}`,
    texto: `${nombre} ${curso(n)}: ${prendido(n, k) ? "prendido · apagar" : "APAGADO · prender"}` });
  const cursos = Object.keys(CURSO);
  const pausada = pausa === true;   // wa/eugenia_pausada.json guarda true o false a secas
  botones("messenger", [{ id: "anteriores", texto: "Ver los chats anteriores" }, pausada
    ? { id: "wa-pausa:off", texto: "Eugenia está PAUSADA en todo WhatsApp · reactivar" }
    : { id: "wa-pausa:on", texto: "Pausar a Eugenia en todo WhatsApp", confirmar: "Eugenia deja de contestar TODOS los chats hasta que la reactives." }]);
  botones("publisher", [{ id: "subidos:0", texto: "Ver los videos ya subidos" },
    ...cursos.flatMap((n) => [interruptor(n, "fb", "Facebook"), interruptor(n, "ig", "Instagram"),
      interruptor(n, "yt", "YouTube"), interruptor(n, "ig_prueba", "IG prueba (tarde)")])]);
  botones("dispatcher", cursos.map((n) => interruptor(n, "produccion", "Producción")));
  const horasDe = (n) => (tg[n] && Array.isArray(tg[n].horas) && tg[n].horas.length ? tg[n].horas : [6, 18]);
  botones("scheduler", [
    ...cursos.map((n) => ({ id: `horas:${n}`, texto: `Guardar horarios de ${curso(n)}`,
      pide: `${curso(n)} publica a las ${horasDe(n).join(" y ")} h (Argentina). Escribí las horas nuevas, ej: 6, 18` })),
    ...cursos.map((n) => interruptor(n, "encolado", "Encolado")),
    ...cola.slice(0, 6).map((r) => ({ id: `cancelar:${r.id}`,
      texto: `Sacar de la cola: ${curso(r.nicho)} ${parseFecha(r.programado) ? cuandoTxt(env, parseFecha(r.programado)) : r.programado}`,
      confirmar: `El reel ${r.id} vuelve al stock sin horario y los demás se reacomodan.` })),
  ]);
  // El calendario real de contenido (el mismo del panel): cada reel con día y hora de Argentina.
  // La oficina lo dibuja en la ficha del Scheduler; sacar uno de la cola usa `cancelar:<id>`.
  A.find((x) => x.id === "eu-scheduler").calendario = cola.map((r) => {
    const d = parseFecha(r.programado);
    return d ? { dia: diaTz(env, d), hora: hora(d), nicho: r.nicho, titulo: corto(r.titulo || r.id, 60), id: r.id } : null;
  }).filter(Boolean);
  // Las 18 reglas de cada curso (la pestaña Reglas del panel). El texto de las de contexto se
  // edita en el panel; acá solo se prenden y apagan.
  const arq = A.find((x) => x.id === "eu-arquitecto");
  const reglaOn = (n, k) => { const g = (reglasG[cursos.indexOf(n)] || {})[k]; return g && "activa" in g ? !!g.activa : REGLAS_NICHO[k].activa_def; };
  const todasR = cursos.flatMap((n) => Object.keys(REGLAS_NICHO).map((k) => [n, k]));
  arq.tarea = `${todasR.filter(([n, k]) => reglaOn(n, k)).length} de ${todasR.length} reglas activas`;
  arq.acciones = todasR.map(([n, k]) => ({ id: `regla:${n}:${k}:${reglaOn(n, k) ? 0 : 1}`,
    texto: `${curso(n)} · ${REGLAS_NICHO[k].titulo}: ${reglaOn(n, k) ? "activa · apagar" : "APAGADA · prender"}`,
    confirmar: `Cambia cómo contesta Eugenia en ${curso(n)}.` }));
  botones("librarian", [...idx].sort((a, b) => String(b.creado || "").localeCompare(String(a.creado || ""))).slice(0, 6).map((r) => ({
    id: `eliminar:${r.id}`, texto: `Eliminar ${r.id} (${curso(r.nicho)})`,
    confirmar: `Se borra el reel ${r.id} del stock y su video. No se puede deshacer.` })));

  // El Tracker, en la sala de Dirección: lee la suma ya hecha (se renueva acá si tiene más de 15 minutos).
  let trk = await leerJson(env, "panel/cache/tracker.json", null);
  if (!trk || ahora - trk.ts > 15 * 60e3) {
    try { trk = { ts: ahora, data: await tracker(env) }; await escribirJson(env, "panel/cache/tracker.json", trk); } catch (e) { console.warn("[tracker]", String(e).slice(0, 120)); }
  }
  if (trk && trk.data) A.unshift({ id: "eu-tracker", nombre: "Tracker", rol: "tracker", equipo: DIR, estado: "trabajando",
    tarea: `Últimos 7 días: ${enTexto(trk.data.semana)}. Hoy: ${trk.data.dia.visitas || 0} visitas, ${trk.data.dia.ventas || 0} ventas`,
    acciones: [{ id: "tracker", texto: "Ver el embudo", abre: "/tracker?embed=1" }] });

  const ocupados = A.filter((a) => a.estado === "trabajando" && a.rol !== "chat" && a.rol !== "tracker").map((a) => a.nombre);
  A.unshift({ id: "eu-ceo", nombre: "Eugenia", rol: "Lead", equipo: DIR,
    estado: ocupados.length ? "trabajando" : "libre", tarea: ocupados.length ? `Coordinando a ${ocupados.join(", ")}` : "",
    acciones: [{ id: "produccion", texto: "Ver el estado de la producción" }] });
  const pizarras = {
    [PRO]: p ? `Produciendo ${v} de ${curso(p.nicho)} (${p.hechos || 0} listos)` : c ? `Catalogando ${curso(c.nicho)}` : "Sin producción ahora",
    [PUB]: `Publicados hoy: ${pubHoy.length} · en cola: ${cola.length}`,
    WhatsApp: chats.length ? `${chats.length} chats para contestar` : "Nadie escribió en las últimas 24 h",
    [VEN]: `${chatsHoy} chats hoy · ventas hoy: ${ventasHoy.length}`,
  };
  return { ok: true, ts: ahora, agentes: A, pizarras, nichos };
}

// ---------------------------------------------------------------- reglas

// La copia de R2 (wa/reglas_<nicho>.json) es la que lee Eugenia y la fuente de verdad.
async function reglasGet(env, nicho) {
  if (!(await listaNichos(env)).includes(nicho)) return json({ error: "nicho inexistente" }, 404);
  const guardado = (await leerJson(env, `wa/reglas_${nicho}.json`, {})) || {};
  const reglas = {};
  for (const [k, r] of Object.entries(REGLAS_NICHO)) {
    const gd = guardado[k] || {};
    reglas[k] = { titulo: r.titulo, categoria: r.categoria, ayuda: r.ayuda, placeholders: r.placeholders,
                  activa: "activa" in gd ? !!gd.activa : r.activa_def,
                  texto: r.categoria === "contexto" ? (gd.texto || "") : "" };
  }
  return json({ nicho, reglas });
}

// Fusiona: cada tarjeta se guarda sola y no tiene que borrar las demás (bug del 29/08).
async function reglasSet(env, nicho, body) {
  if (!(await listaNichos(env)).includes(nicho)) return json({ error: "nicho inexistente" }, 404);
  const key = `wa/reglas_${nicho}.json`;
  const out = (await leerJson(env, key, {})) || {};
  for (const [k, v] of Object.entries((body && body.reglas) || {})) {
    const r = REGLAS_NICHO[k];
    if (!r) continue;
    out[k] = { activa: "activa" in (v || {}) ? !!v.activa : true,
               texto: r.categoria === "contexto" ? String((v || {}).texto || "") : "" };
  }
  await escribirJson(env, key, out);
  return json({ ok: true, guardadas: Object.keys(out).length, publicado: true });
}

// ---------------------------------------------------------------- uso de la IA (13/12 (4))
// Lo que anota el Worker de producción (cloudflare-worker/src/index.js, solo lectura):
//  - wa/conversaciones.json (últimas 200): { de, via, modelo, ts (segundos), respuesta, uso?, tono? }
//    via = groq | workers-ai | gemini | openai | fallback | sin-motor | tono:baja | tono:enojo | otros fijos.
//    uso = { motor, modelo, cuenta, entrada, cache, salida, razonamiento, total, quedan_tokens_min,
//            quedan_pedidos_dia } (solo Groq, desde 13/12 (2)).
//  - wa/ia_actividad.json (últimas 80 llamadas a Groq/OpenAI, ts en ms, mismo `uso`): solo para el
//    último cupo conocido de cada cuenta.
//  - wa/para_tomix.json: los avisos "🤖 Eugenia dejó de contestar" de la guardia.
// Nada se inventa: lo que no está anotado sale como null y el panel dice "sin dato".

const USO_MOTOR = { "workers-ai": "Workers AI", gemini: "Gemini", openai: "OpenAI" };
const AVISO_GUARDIA = "Eugenia dejó de contestar en este chat";
const PEDIDOS_POCOS = 100;

function usoMs(ts) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n > 1e12 ? n : n * 1000;
}
function usoNum(v) {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function usoEtiqueta(c) {
  const via = String((c && c.via) || "");
  if (via === "groq") {
    const m = String(c.modelo || "").replace(/^groq:/, "").replace(/^[^/]+\//, "");
    return { grupo: "groq", nombre: "Groq · " + (m || "modelo sin dato") };
  }
  if (USO_MOTOR[via]) return { grupo: "otro", nombre: USO_MOTOR[via] };
  if (via === "sin-motor") return { grupo: "ninguno", nombre: "Ninguno: quedó sin respuesta" };
  if (via === "fallback") return { grupo: "ninguno", nombre: "Ninguno: texto de respaldo" };
  if (via.startsWith("tono:")) return { grupo: "tono", nombre: "Frenada por el tono (" + via.slice(5) + ")" };
  if (!via) return { grupo: "fijo", nombre: "Sin dato de quién contestó" };
  return { grupo: "fijo", nombre: "Texto fijo o a mano (" + via + ")" };
}

function usoVentana(convs, avisos) {
  const r = { mensajes: convs.length, respuestas_ia: 0, motores: {}, otro_motor: 0, ninguno: 0,
              groq_sin_uso: 0, cuentas: {}, tono: {}, frenos_tono: 0, frenos_guardia: avisos.length };
  for (const c of convs) {
    const e = usoEtiqueta(c);
    r.motores[e.nombre] = (r.motores[e.nombre] || 0) + 1;
    if (e.grupo === "groq" || e.grupo === "otro") r.respuestas_ia++;
    if (e.grupo === "otro") r.otro_motor++;
    if (e.grupo === "ninguno") r.ninguno++;
    if (e.grupo === "tono") r.frenos_tono++;
    if (c && Object.prototype.hasOwnProperty.call(c, "tono")) {
      const t = c.tono || "sin clasificar";
      r.tono[t] = (r.tono[t] || 0) + 1;
    }
    if (e.grupo !== "groq") continue;
    const u = c.uso;
    if (!u || u.cuenta == null) { r.groq_sin_uso++; continue; }
    const a = r.cuentas[u.cuenta] || (r.cuentas[u.cuenta] = { respuestas: 0, entrada: 0, cache: 0, salida: 0, total: 0, con_tokens: 0 });
    a.respuestas++;
    const tot = usoNum(u.total);
    if (tot != null) {
      a.con_tokens++;
      a.total += tot;
      a.entrada += usoNum(u.entrada) || 0;
      a.cache += usoNum(u.cache) || 0;
      a.salida += usoNum(u.salida) || 0;
    }
  }
  for (const a of Object.values(r.cuentas)) {
    a.pct_cache = a.con_tokens && a.entrada > 0 ? Math.round((a.cache / a.entrada) * 100) : null;
    if (!a.con_tokens) a.total = a.entrada = a.cache = a.salida = null;
  }
  return r;
}

/* Pura (se prueba sin R2). `dia(ms)` = el día "AAAA-MM-DD" en la hora de Argentina. */
export function resumirUsoIa({ convs = [], actividad = [], avisos = [], cuentas = [], ahora = Date.now(), dia }) {
  convs = Array.isArray(convs) ? convs : [];
  actividad = Array.isArray(actividad) ? actividad : [];
  avisos = Array.isArray(avisos) ? avisos : [];
  const hoy = dia(ahora), desde24 = ahora - 24 * 3600e3;
  const conMs = convs.map((c) => ({ c, ms: usoMs(c && c.ts) })).filter((x) => x.ms != null);
  const guardia = avisos.map((a) => ({ a, ms: usoMs(a && a.ts) }))
    .filter((x) => x.ms != null && String((x.a && x.a.motivo) || "").includes(AVISO_GUARDIA));
  const filtro = (lista, f) => lista.filter((x) => f(x.ms));
  const esHoy = (ms) => dia(ms) === hoy, es24 = (ms) => ms >= desde24 && ms <= ahora + 60e3;
  const ventana = (f) => usoVentana(filtro(conMs, f).map((x) => x.c), filtro(guardia, f).map((x) => x.a));

  // Último cupo conocido de cada cuenta (lo más nuevo entre las dos fuentes).
  const ultimo = {};
  const anotar = (u, ms) => {
    if (!u || u.cuenta == null || ms == null) return;
    const pd = usoNum(u.quedan_pedidos_dia), tm = usoNum(u.quedan_tokens_min);
    if (pd == null && tm == null) return;
    const prev = ultimo[u.cuenta];
    if (!prev || ms > prev.ts) ultimo[u.cuenta] = { ts: ms, quedan_pedidos_dia: pd, quedan_tokens_min: tm, modelo: u.modelo || null };
  };
  for (const x of conMs) anotar(x.c.uso, x.ms);
  for (const it of actividad) anotar(it && it.uso, usoMs(it && it.ts));

  const h = ventana(esHoy), d24 = ventana(es24);
  const nums = new Set([...cuentas.map(String), ...Object.keys(ultimo), ...Object.keys(h.cuentas), ...Object.keys(d24.cuentas)]);
  const lista = [...nums].map(Number).filter((n) => Number.isFinite(n)).sort((a, b) => a - b).map((n) => ({
    cuenta: n, cargada: cuentas.includes(n),
    hoy: h.cuentas[n] || null, h24: d24.cuentas[n] || null, ultimo: ultimo[n] || null }));

  const alertas = [];
  for (const c of lista) {
    const pd = c.ultimo && c.ultimo.quedan_pedidos_dia;
    // Solo si el dato es de las últimas 24 h: el cupo del día se renueva y uno viejo ya no dice nada.
    if (pd != null && pd < PEDIDOS_POCOS && c.ultimo.ts >= desde24) {
      alertas.push(`A la cuenta ${c.cuenta} de Groq le quedan ${pd} pedidos en el día.`);
    }
  }
  if (d24.otro_motor) alertas.push(`En las últimas 24 h, ${d24.otro_motor} respuesta${d24.otro_motor === 1 ? "" : "s"} salió de otro motor que no es Groq (Workers AI, Gemini u OpenAI).`);
  if (d24.ninguno) alertas.push(`En las últimas 24 h, ${d24.ninguno} mensaje${d24.ninguno === 1 ? "" : "s"} no tuvo respuesta de ninguna IA.`);

  const masVieja = conMs.length ? Math.min(...conMs.map((x) => x.ms)) : null;
  const ultGuardia = guardia.length ? guardia.reduce((a, b) => (b.ms > a.ms ? b : a)) : null;
  return {
    ts: ahora, hoy: h, h24: d24, cuentas: lista, alertas,
    guardia_ultima: ultGuardia ? { ts: ultGuardia.ms,
      motivo: String(ultGuardia.a.motivo).split(AVISO_GUARDIA + ": ")[1]?.split(". Vuelve")[0] || null } : null,
    // Se guardan las últimas 200 charlas: si la más vieja es de hace menos de 24 h, la cuenta es parcial.
    cobertura: { guardadas: convs.length, desde: masVieja, parcial_24h: masVieja != null && convs.length >= 200 && masVieja > desde24 },
  };
}

async function iaUso(env) {
  const [convs, actividad, avisos, bov] = await Promise.all([
    leerJson(env, "wa/conversaciones.json", []), leerJson(env, "wa/ia_actividad.json", []),
    leerJson(env, "wa/para_tomix.json", []), leerBoveda(env).catch(() => ({}))]);
  // Cuentas de Groq cargadas en la bóveda: GROQ_API_KEY = 1, GROQ_API_KEY_2 = 2... (como cuentasGroq del Worker).
  const cuentas = Object.entries(bov || {}).filter(([, v]) => String(v || "").trim())
    .map(([k]) => (k === "GROQ_API_KEY" ? 1 : Number((k.match(/^GROQ_API_KEY_(\d+)$/) || [])[1])))
    .filter((n) => n >= 1 && n <= 20).sort((a, b) => a - b);
  return resumirUsoIa({ convs, actividad, avisos, cuentas, ahora: Date.now(), dia: (ms) => diaTz(env, new Date(ms)) });
}

// ---------------------------------------------------------------- reporte

const WA_WABAS = [{ waba_id: "411779735356614", rol: "actual" }, { waba_id: "677725121412585", rol: "nuevo" }];

async function embudoSalud(env) {
  let emb;
  try { emb = await prod(env, "/wa-embudo"); } catch (e) { return { ok: false, motivo: `worker no responde: ${String(e).slice(0, 80)}` }; }
  if (!emb || !emb.ok) return { ok: false, motivo: `worker no responde: ${(emb || {}).motivo || "respuesta inválida"}` };
  const cascada = { ...(emb.cascada || {}) };
  cascada.alerta_fallback = cascada.fallback_pct != null && cascada.fallback_pct >= 5;
  const ultimo_error = emb.ultimo_error_envio;
  let keys = {};
  try {
    const k = await prod(env, "/wa-keys");
    if (k && typeof k === "object") {
      keys = { groq: !!k.groq, gemini: !!k.gemini, openai: !!k.openai, ai_binding: !!k.ai_binding, whatsapp: !!k.whatsapp };
    }
  } catch { /* sin keys */ }
  const numeros = [], errores_waba = {};
  const activo = env.WHATSAPP_PHONE_ID || null;
  const facturacion_problema = !!(ultimo_error && typeof ultimo_error === "object" && ultimo_error.code === 131042);
  if (env.WHATSAPP_TOKEN) {
    await Promise.all(WA_WABAS.map(async (w) => {
      const q = await g(`${graph(env)}/${w.waba_id}/phone_numbers`, { access_token: env.WHATSAPP_TOKEN,
        fields: "id,display_phone_number,verified_name,quality_rating,status,name_status,code_verification_status,platform_type,throughput,messaging_limit_tier" });
      for (const p of q.data || []) {
        const st = String(p.status || "").toUpperCase();
        const es_activo = p.id === activo;
        numeros.push({ display: p.display_phone_number, verified_name: p.verified_name, quality_rating: p.quality_rating || "UNKNOWN",
          status: p.status, name_status: p.name_status, code_verification_status: p.code_verification_status,
          platform_type: p.platform_type, messaging_limit_tier: p.messaging_limit_tier, phone_id_match: p.id,
          estado: st || (String(p.name_status).toUpperCase() === "APPROVED" ? "CONNECTED" : "PENDING"),
          waba_id: w.waba_id, rol: w.rol, activo: es_activo, facturacion_problema: es_activo && facturacion_problema });
      }
      if (q.error) errores_waba[w.waba_id] = String(q.error.message).slice(0, 120);
    }));
  } else {
    errores_waba._ = "faltan credenciales Meta";
  }
  const out = { ok: true, cascada, keys, numeros, activo_phone_id: activo, ultimo_error_envio: ultimo_error, facturacion_problema };
  if (Object.keys(errores_waba).length) { out.errores_waba = errores_waba; out.motivo_numeros = Object.values(errores_waba)[0]; }
  return out;
}

async function embudoPrecios(env) {
  let data;
  try { data = await prod(env, "/wa-precios"); } catch { return { ok: false, motivo: "worker no responde" }; }
  if (!data || typeof data !== "object") return { ok: false, motivo: "worker no responde" };
  const mapa = data.paises || {};
  const total = data.total ?? Object.keys(mapa).length;
  // En la PC era la fecha del archivo local; acá, cuándo se subió la tabla a R2.
  let actualizado_ts = null, actualizado_iso = null;
  const head = await env.REELS.head("wa/precios_pais.json");
  if (head) {
    actualizado_ts = Math.floor(head.uploaded / 1000);
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: env.EMBUDO_TZ || "America/Argentina/Buenos_Aires",
      hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(head.uploaded).map((x) => [x.type, x.value]));
    actualizado_iso = `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
  }
  const arr = Object.entries(mapa).map(([prefijo, info]) => ({ prefijo, pais: (info || {}).pais, precio: (info || {}).precio,
    moneda: (info || {}).moneda, falta: false, cae_usd: false }));
  let faltan = 0;
  for (const [pref, meta] of Object.entries(PAISES_PRECIOS)) {
    if (pref in mapa) continue;
    const es_usd = String(meta.moneda || "").toUpperCase() === "USD", sin_hm = !!meta.sin_hotmart;
    arr.push({ prefijo: pref, pais: meta.pais, precio: null, moneda: meta.moneda, falta: true, sin_hotmart: sin_hm,
               cae_usd: !es_usd && !sin_hm });
    if (!es_usd && !sin_hm) faltan++;
  }
  arr.sort((a, b) => (a.falta - b.falta) || String(a.pais || "").localeCompare(String(b.pais || "")));
  const out = { ok: true, total, esperados: Object.keys(PAISES_PRECIOS).length, faltan, actualizado_ts, actualizado_iso, paises: arr };
  if (total === 0) out.motivo = "tabla vacía — correr sync_precios.py";
  return out;
}

// ---------------------------------------------------------------- tablero de producción

// Todo lo que Tomix quiere saber de un vistazo (09/12): cuánto hay en cola por curso, si salen
// 2 por día, con qué voz y de qué tipo, qué créditos quedan y qué se puede trabar. Solo lee.
const TIPO_REEL = { TRADUCIR: "traducidos", MUTEADO: "guion inventado", ASMR: "guion inventado", REPETIR: "repetidos" };
const tipoDe = (x) => TIPO_REEL[x.clase] || "sin dato";
const vozCorta = (v) => (/Antonio/.test(v) ? "Antonio" : /Antoni/.test(v) ? "Antoni" : /Charon/.test(v) ? "Charon"
  : /Dalia/.test(v) ? "Dalia" : /Jorge/.test(v) ? "Jorge" : v || "sin dato");
const contar = (lista, f) => lista.reduce((o, x) => { const k = f(x); o[k] = (o[k] || 0) + 1; return o; }, {});

async function produccion(env) {
  const ahora = Date.now();
  const [idx, pubs, salud, pr, voz, tg] = await Promise.all([
    leerIndex(env), publicadosLista(env), leerJson(env, "state/worker_health.json", {}),
    leerJson(env, "torre/productor.json", null), vozCuotas(env), leerJson(env, "state/toggles.json", {}),
  ]);
  const dias = [6, 5, 4, 3, 2, 1, 0].map((i) => diaTz(env, new Date(ahora - i * 86400e3)));
  const riesgos = [];
  const cursos = Object.keys(CURSO).map((n) => {
    const cola = idx.filter((r) => r.nicho === n && r.arreglado && r.programado).sort((a, b) => String(a.programado).localeCompare(String(b.programado)));
    const sem = pubs.filter((x) => x.nicho === n && parseFecha(x.ts) && dias.includes(diaTz(env, parseFecha(x.ts))));
    const porDia = dias.map((d) => ({ dia: d.slice(8) + "/" + d.slice(5, 7), n: sem.filter((x) => diaTz(env, parseFecha(x.ts)) === d).length }));
    const horas = tg[n] && Array.isArray(tg[n].horas) && tg[n].horas.length ? tg[n].horas : [6, 18];
    const alcanza = cola.length / horas.length;
    const flojos = porDia.slice(0, -1).filter((d) => d.n < horas.length).map((d) => d.dia);   // hoy todavía no terminó
    const trabados = idx.filter((r) => r.nicho === n && !r.arreglado).length;
    const ult = cola.length && parseFecha(cola.at(-1).programado);
    const semaforo = alcanza < 2 || flojos.includes(porDia.at(-2).dia) ? "rojo" : alcanza < 5 || flojos.length ? "amarillo" : "verde";
    const tiposCola = contar(cola, tipoDe);
    if (alcanza < 5) riesgos.push({ nivel: alcanza < 2 ? "rojo" : "amarillo", texto: `${CURSO[n]}: la cola alcanza para ${alcanza.toFixed(1).replace(".", ",")} días (${cola.length} videos).` });
    if (flojos.length) riesgos.push({ nivel: "amarillo", texto: `${CURSO[n]}: salieron menos de ${horas.length} el ${flojos.join(", ")}.` });
    if (trabados) riesgos.push({ nivel: "amarillo", texto: `${CURSO[n]}: ${trabados} videos trabados en el stock (sin voz en español).` });
    if (cola.length && !tiposCola.traducidos) riesgos.push({ nivel: "info", texto: `${CURSO[n]}: en cola no hay ningún traducido, son todos de guion inventado.` });
    return { nicho: n, curso: CURSO[n], horas, en_cola: cola.length, alcanza_dias: Math.round(alcanza * 10) / 10,
      hasta: ult ? cuandoTxt(env, ult).slice(0, 5) : "", semaforo, por_dia: porDia, trabados,
      // La pista: lo que ya salió (7 días) y lo que viene, reel por reel.
      salidos: sem.map((x) => ({ dia: diaTz(env, parseFecha(x.ts)), tipo: tipoDe(x), voz: vozCorta(x.voz) })),
      pista: cola.map((r) => ({ dia: diaTz(env, parseFecha(r.programado) || new Date(r.programado)), hora: fechaTz(env, parseFecha(r.programado) || new Date(r.programado), { hour: "2-digit", minute: "2-digit" }), tipo: tipoDe(r), voz: vozCorta(r.voz) })),
      tipos_cola: tiposCola, voces_cola: contar(cola, (x) => vozCorta(x.voz)),
      tipos_7: contar(sem, tipoDe), voces_7: contar(sem, (x) => vozCorta(x.voz)) };
  });
  const eleven = ((voz && voz.cuentas) || []).filter((c) => String(c.id).startsWith("eleven_")).map((c) => ({
    n: String(c.id).slice(7), quedan: c.limite != null ? c.limite - c.usado : null, limite: c.limite ?? null,
    renueva: c.reset_ts ? cuandoTxt(env, new Date(c.reset_ts * 1000)).slice(0, 5) : "" }));
  if (eleven.length && eleven.every((e) => e.quedan != null && e.quedan < 700)) {
    riesgos.unshift({ nivel: "amarillo", texto: `Las ${eleven.length} cuentas de ElevenLabs están sin créditos: Antonio no sale; hidroponía y bonsái usan Charon hasta que se renueven.` });
  }
  const up = pr && parseFecha(pr.ts), horasSin = up ? (ahora - up) / 3600e3 : null;
  if (horasSin == null || horasSin > 30) riesgos.unshift({ nivel: "rojo", texto: horasSin == null ? "No hay ningún aviso de la producción." : `La producción no avisa hace ${Math.round(horasSin)} horas (corre todas las noches).` });
  const cronMin = Math.round((ahora - Date.parse(salud.ultimo_cron_ts || "")) / 60e3);
  if (!(cronMin < 20)) riesgos.unshift({ nivel: "rojo", texto: "El reloj de Cloudflare que publica está atrasado: los reels no salen hasta que vuelva." });
  riesgos.push({ nivel: "info", texto: "Gemini (y Charon) no informan cuánto crédito queda: solo se sabe cuando una clave se queda sin cuota y la tanda se corta." });
  return { ts: ahora, cuando: cuandoTxt(env, new Date(ahora)), hoy: diaTz(env, new Date(ahora)), cursos, eleven, riesgos,
    ultima_produccion: { cuando: up ? cuandoTxt(env, up) : "", corriendo: !!(pr && pr.corriendo && horasSin < 0.05), ultimo_video: (pr && pr.video_actual) || "" },
    ultimos: [...pubs].sort((a, b) => String(b.ts || "").localeCompare(String(a.ts || ""))).slice(0, 24).map((x) => ({
      cuando: parseFecha(x.ts) ? cuandoTxt(env, parseFecha(x.ts)) : "", curso: CURSO[x.nicho] || x.nicho, tipo: tipoDe(x), voz: x.voz || "sin dato", id: x.id })),
    // Las reglas, tal como están en el código (produccion_nube.py y producir_stock.py). Si cambian allá, se cambian acá.
    reglas: [
      "Cada cuenta publica 2 reels por día, a las 6:00 y a las 18:00 (hora de Argentina), salvo que cambies los horarios.",
      "Todas las noches se producen 3 por curso: uno más de los 2 que salen, para que la cola crezca.",
      "Si un curso tiene menos de 6 en stock, esa noche se le hacen hasta 5. Nunca se pasa de 20 por curso.",
      "Hidroponía y bonsái: se alternan un video mudo y uno hablado, empezando por un mudo.",
      "Terrarios y plantas (desde el 09/12): los creadores hablan, así que primero se traduce. Se alterna con mudos de verdad, y solo si faltan videos se mutea un hablado y se le inventa el guion.",
      "Traducido: el video original hablaba en otro idioma y se dobla al español. Guion inventado: el video era mudo (o se le quitó el audio) y Gemini escribe el guion mirándolo.",
      "Voz en hidroponía y bonsái: primero Antonio (ElevenLabs); si no hay créditos, Charon (Google); y recién después Antoni.",
      "Voz en terrarios y plantas: siempre Charon.",
      "Si no se consigue voz en español, ese reel no sale: nunca se publica en inglés.",
    ] };
}

// Las pantallas del Castillo servidas desde acá (09/12): se le piden al Castillo con la clave
// UNIDO_KEY, que allá vale como una sesión. Sus páginas piden todo con rutas que empiezan en "/",
// y acá esas rutas son del panel: a fetch y a los enlaces se les antepone /vertice. Las fotos de
// los agentes (/img/) las arma su JavaScript, por eso /img/ también pasa de largo.
async function vertice(req, env, url) {
  if (!env.UNIDO_KEY) return new Response("Falta conectar el Castillo (UNIDO_KEY).", { status: 503 });
  const ruta = url.pathname.startsWith("/vertice/") ? url.pathname.slice(8) : url.pathname;
  const r = await fetch("https://castillo.agencia-mkt.workers.dev" + ruta + url.search, {
    method: req.method, redirect: "manual",
    headers: { "x-unido-key": env.UNIDO_KEY, "content-type": req.headers.get("content-type") || "text/plain" },
    body: ["GET", "HEAD"].includes(req.method) ? undefined : await req.arrayBuffer() });
  const tipo = r.headers.get("content-type") || "application/octet-stream";
  if (!tipo.includes("text/html")) return new Response(r.body, { status: r.status, headers: { "Content-Type": tipo, "Cache-Control": "no-store" } });
  const parche = '<script>(()=>{const f=window.fetch;window.fetch=(u,o)=>f(typeof u==="string"&&u.startsWith("/")&&!u.startsWith("/vertice/")?"/vertice"+u:u,o)})()</script>';
  return new HTMLRewriter()
    .on("head", { element(e) { e.prepend(parche, { html: true }); e.append(ICONO, { html: true }); } })
    .on('a[href^="/"]', { element(e) { const h = e.getAttribute("href"); e.setAttribute("href", h === "/" ? "/vertice/torre" : "/vertice" + h); } })
    .on("body", { element(e) { e.append(barra(ABAJO, "/vertice/torre"), { html: true }); } })
    .transform(new Response(r.body, { status: r.status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } }));
}

// La barra que une las tres pantallas. En el panel se agrega al final del <body>; en las otras va arriba.
const ICONO = '<link rel="icon" type="image/webp" href="/favicon.webp">';
// `activa` resalta la sección en la que estás. "Salir" va adentro: el botón suelto que agrega
// armar_panel_web.py (#eugeniaSalir) quedaba debajo de la barra y al tocarla cerraba la sesión.
const barra = (lugar, activa) => {
  const a = (href, texto) => `<a href="${href}" ${href === activa ? 'aria-current="page" ' : ""}style="padding:7px 13px;border-radius:999px;color:#fff;text-decoration:none${href === activa ? ";background:linear-gradient(120deg,#8b5cf6,#d946ef)" : ""}">${texto}</a>`;
  return `<style>#eugeniaSalir{display:none!important}</style><nav id="eu-barra" aria-label="Secciones de Eugenia" style="position:fixed;z-index:9999;${lugar};display:flex;gap:4px;padding:6px;border-radius:999px;background:rgba(18,14,34,.94);border:1px solid rgba(255,255,255,.12);font:600 13px Inter,system-ui,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.45)">`
    + a("/", "Panel") + a("/tracker", "Tracker") + a("/produccion", "Producción") + a("/oficina", "Oficina") + a("/vertice/torre", "Vértice")
    + `<a href="/salir" style="padding:7px 13px;border-radius:999px;color:#a7a1c4;text-decoration:none">Salir</a></nav>`;
};
const ABAJO = "right:14px;bottom:14px";
// En la oficina va arriba al centro: abajo a la derecha tapaba los botones propios de Agent Tower (09/12).
const BARRA_ARRIBA = barra("top:12px;left:50%;transform:translateX(-50%)", "/oficina");

// Agent Tower adentro de Eugenia: la oficina 3D con los agentes de Eugenia y los de Vértice.
// ?tablero= hace que el Orchestrator del trono abra el tablero de producción.
const PAGINA_OFICINA = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Oficina · Eugenia</title>${ICONO}<style>html,body{margin:0;height:100%;background:#07050f}iframe{display:block;width:100%;height:100%;border:0}</style></head>
<body><iframe title="Agent Tower: la oficina de Eugenia y Vértice" src="/tower/index.html?castillo=/api/castillo&eugenia=/api/torre&tablero=/produccion%3Fembed%3D1&theme=dark" allow="fullscreen"></iframe>${BARRA_ARRIBA}</body></html>`;

const PAGINA_PRODUCCION = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Producción · Eugenia</title>` + ICONO + `
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;700&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
<style>
:root{--bg:#07050f;--panel:rgba(255,255,255,.04);--line:rgba(255,255,255,.1);--txt:#f4f1ff;--mut:#a7a1c4;--dim:#6f6992;
--violeta:#8b5cf6;--magenta:#d946ef;--cian:#22d3ee;--ok:#34d399;--warn:#fbbf24;--err:#fb7185}
*{box-sizing:border-box}
body{margin:0;color:var(--txt);font:15px/1.5 Inter,system-ui,sans-serif;min-height:100vh;
background:radial-gradient(1100px 600px at 12% -10%,rgba(139,92,246,.18),transparent 60%),radial-gradient(900px 520px at 100% 0%,rgba(34,211,238,.1),transparent 60%),var(--bg) fixed}
main{max-width:1180px;margin:0 auto;padding:28px 20px 96px}
h1,h2,h3{font-family:"Space Grotesk",Inter,sans-serif;margin:0;letter-spacing:-.01em}
.titulo{font-size:clamp(28px,4vw,42px);line-height:1.05;font-weight:700}
.cuando{color:var(--mut);margin:10px 0 0}
.mirar{list-style:none;margin:22px 0 0;padding:0;display:grid;gap:8px;max-width:76ch}
.mirar li{display:grid;grid-template-columns:14px 1fr;gap:10px;align-items:baseline}
.punto{width:10px;height:10px;border-radius:50%;display:inline-block}
.rojo{background:var(--err)}.amarillo{background:var(--warn)}.verde{background:var(--ok)}.info{background:var(--dim)}
h2{font-size:20px;margin:44px 0 6px}.nota{color:var(--mut);margin:0 0 14px;max-width:70ch}
.leyenda{display:flex;flex-wrap:wrap;gap:6px 18px;color:var(--mut);font-size:13px;margin:0 0 12px}
.leyenda span{display:inline-flex;align-items:center;gap:6px}
.ficha{width:14px;height:14px;border-radius:4px;display:inline-block;flex:none}
.traducidos{background:var(--cian)}.inventado{background:var(--magenta)}.repetidos{background:var(--violeta)}.sindato{background:var(--dim)}
.falto{background:transparent;border:2px dashed var(--err)}
.curso{display:grid;grid-template-columns:210px 1fr;gap:18px;padding:18px 0;border-top:1px solid var(--line);align-items:start}
.curso h3{font-size:22px;display:flex;align-items:center;gap:10px}
.curso .n{font-family:"Space Grotesk",sans-serif;font-size:44px;font-weight:700;line-height:1;margin-top:8px}
.curso .n small{font:500 14px Inter,sans-serif;color:var(--mut);margin-left:6px}
.curso p{margin:6px 0 0;color:var(--mut);font-size:13.5px}.curso p b{color:var(--txt);font-weight:600}
.pista{overflow-x:auto;padding-bottom:6px}
.dias{display:flex;gap:5px;min-width:max-content}
.dia{width:34px;display:grid;gap:4px;justify-items:center}
.dia time{font-size:11px;color:var(--dim)}.dia.hoy time{color:var(--txt);font-weight:600}
.dia .ficha{width:26px;height:26px;border-radius:7px}
.dia.pasado .ficha{opacity:.55}.dia.hoy{position:relative;margin:0 6px}
.dia.hoy::before{content:"";position:absolute;inset:-6px -5px;border:1px solid var(--line);border-radius:10px;background:var(--panel)}
.dia.hoy>*{position:relative}
.voces{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:14px}
.pila{border:1px solid var(--line);border-radius:12px;padding:12px;background:var(--panel)}
.pila b{font-family:"Space Grotesk",sans-serif;font-size:24px}.pila span{color:var(--mut);font-size:13px;display:block}
.barra{height:8px;border-radius:99px;background:rgba(255,255,255,.08);margin-top:8px;overflow:hidden}
.barra i{display:block;height:100%;border-radius:99px;background:linear-gradient(90deg,var(--violeta),var(--cian))}
.tabla{overflow-x:auto}table{width:100%;border-collapse:collapse;font-size:14px}
th,td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--line);white-space:nowrap}th{color:var(--mut);font-weight:500}
td .ficha{vertical-align:-2px;margin-right:6px}
ol.reglas{margin:0;padding-left:22px;max-width:76ch;display:grid;gap:6px}
a{color:#c4b5fd}:focus-visible{outline:2px solid var(--cian);outline-offset:3px}
.embed #eu-barra{display:none!important}.embed main{padding-bottom:28px}
@media (max-width:760px){.curso{grid-template-columns:1fr}}
</style></head><body>
<main>
<h1 class="titulo">Producción</h1>
<p class="cuando" id="cuando"></p>
<ul class="mirar" id="mirar"></ul>
<h2>Lo que salió y lo que viene</h2>
<p class="nota">Cada cuadrito es un reel. A la izquierda, los últimos 7 días; en el recuadro, hoy; a la derecha, la cola con su día.</p>
<p class="leyenda"><span><i class="ficha traducidos"></i>Traducido (el creador hablaba y se dobló)</span><span><i class="ficha inventado"></i>Guion inventado (video mudo o muteado)</span><span><i class="ficha falto"></i>Ese día faltó uno</span></p>
<div id="cursos"></div>
<h2>Créditos de voz</h2>
<p class="nota">Letras que quedan en cada cuenta de ElevenLabs (Antonio). Un reel gasta entre 500 y 1.500. Sin créditos, hidroponía y bonsái salen con Charon.</p>
<div class="voces" id="voz"></div>
<h2>Últimos reels publicados</h2>
<div class="tabla"><table><thead><tr><th>Cuándo</th><th>Curso</th><th>Tipo</th><th>Voz</th><th>Reel</th></tr></thead><tbody id="ultimos"></tbody></table></div>
<h2>Cómo decide Eugenia</h2>
<ol class="reglas" id="reglas"></ol>
</main>` + barra(ABAJO, "/produccion") + `<script>
if(new URLSearchParams(location.search).has("embed"))document.documentElement.classList.add("embed");
const e=(s)=>String(s??"").replace(/[&<>"]/g,(c)=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const clase=(t)=>t==="traducidos"?"traducidos":t==="guion inventado"?"inventado":t==="repetidos"?"repetidos":"sindato";
const cta=(o)=>Object.entries(o).map(([k,n])=>"<b>"+n+"</b> "+e(k)).join(", ")||"nada";
const corto=(d)=>d.slice(8)+"/"+d.slice(5,7);
function pista(c,hoy){
  const dias=[...new Set([...c.por_dia.map((_,i)=>{const t=new Date(hoy+"T12:00:00");t.setDate(t.getDate()-(c.por_dia.length-1-i));return t.toISOString().slice(0,10)}),...c.pista.map((x)=>x.dia)])].sort();
  return '<div class="dias">'+dias.map((d)=>{
    const sal=c.salidos.filter((x)=>x.dia===d),ven=c.pista.filter((x)=>x.dia===d),pasado=d<hoy;
    let f=sal.map((x)=>'<i class="ficha '+clase(x.tipo)+'" title="Publicado · '+e(x.tipo)+' · voz '+e(x.voz)+'"></i>').join("")+ven.map((x)=>'<i class="ficha '+clase(x.tipo)+'" title="En cola para las '+e(x.hora)+' · '+e(x.tipo)+' · voz '+e(x.voz)+'"></i>').join("");
    if(pasado)for(let i=sal.length;i<c.horas.length;i++)f+='<i class="ficha falto" title="Ese día faltó uno"></i>';
    return '<div class="dia'+(pasado?" pasado":d===hoy?" hoy":"")+'"><time>'+(d===hoy?"hoy":corto(d))+'</time>'+f+'</div>'}).join("")+'</div>';
}
async function cargar(){
  const r=await fetch("/api/produccion");if(r.status===401){top.location.href="/login";return}
  const d=await r.json();
  document.getElementById("cuando").textContent="Actualizado "+d.cuando+", hora de Argentina. La última producción terminó el "+(d.ultima_produccion.cuando||"(sin aviso)")+(d.ultima_produccion.corriendo?" y está corriendo ahora":"")+".";
  document.getElementById("mirar").innerHTML=d.riesgos.map((x)=>'<li><i class="punto '+x.nivel+'"></i><span>'+e(x.texto)+'</span></li>').join("");
  document.getElementById("cursos").innerHTML=d.cursos.map((c)=>'<section class="curso"><div><h3><i class="punto '+c.semaforo+'"></i>'+e(c.curso)+'</h3><div class="n">'+c.en_cola+'<small>en cola</small></div><p>Alcanza <b>'+String(c.alcanza_dias).replace(".",",")+' días</b>'+(c.hasta?', hasta el '+e(c.hasta):'')+'</p><p>Sale a las '+c.horas.join(" y ")+' h</p></div><div><div class="pista">'+pista(c,d.hoy)+'</div><p>En cola: '+cta(c.tipos_cola)+'. Voz: '+cta(c.voces_cola)+'.</p><p>Últimos 7 días: '+cta(c.tipos_7)+'. Voz: '+cta(c.voces_7)+'.</p></div></section>').join("");
  document.getElementById("voz").innerHTML=d.eleven.map((x)=>'<div class="pila"><span>Cuenta '+e(x.n)+'</span><b>'+(x.quedan==null?"?":x.quedan.toLocaleString("es-AR"))+'</b><span>de '+(x.limite||0).toLocaleString("es-AR")+' letras'+(x.renueva?', se renueva el '+e(x.renueva):'')+'</span><div class="barra" role="img" aria-label="'+(x.limite?Math.round(100*x.quedan/x.limite):0)+' por ciento"><i style="width:'+(x.limite?Math.max(1,Math.round(100*x.quedan/x.limite)):0)+'%"></i></div></div>').join("")||'<p class="nota">ElevenLabs no contestó.</p>';
  document.getElementById("ultimos").innerHTML=d.ultimos.map((x)=>'<tr><td>'+e(x.cuando)+'</td><td>'+e(x.curso)+'</td><td><i class="ficha '+clase(x.tipo)+'"></i>'+e(x.tipo)+'</td><td>'+e(x.voz)+'</td><td>'+e(x.id)+'</td></tr>').join("");
  document.getElementById("reglas").innerHTML=d.reglas.map((x)=>'<li>'+e(x)+'</li>').join("");
}
cargar().catch((x)=>{document.getElementById("cuando").textContent="No pude cargar los datos: "+x.message+". Probá recargar."});
setInterval(()=>cargar().catch(()=>{}),60000);
</script></body></html>`;
