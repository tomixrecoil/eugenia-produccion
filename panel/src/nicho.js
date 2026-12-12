// Ajustes del curso en la nube (09/12/2026): lo mismo que config.write_niche_raw y
// config.fuentes_detalle de la PC, pero sobre R2 (state/nichos/<nicho>.yaml), que es de
// donde los lee la producción de GitHub (r2io.bajar_nichos). Los campos y sus valores por
// defecto salen de config.py vía src/meta.js (armar_panel_web.py); las listas de tipos de
// abajo están escritas a mano en write_niche_raw: si cambian allá, cambiar acá.
import { parse, stringify } from "yaml";
import { NICHO_DEFECTO, SLOTS_FUENTE } from "./meta.js";

export const NOMBRE_NICHO = /^[a-z][a-z0-9_-]{1,31}$/;
const ENTEROS = ["scan_count", "top_k", "min_views", "mockup_seconds", "subtitle_font_size", "subtitle_outline",
  "subtitle_margin_v", "subtitle_palabras"];
const BOOLEANOS = ["voiceover_when_silent", "add_mockup", "add_logo", "publish_facebook", "publish_instagram",
  "publish_youtube", "publish_tiktok", "schedule_enabled", "subtitle_karaoke", "subtitle_popin", "subtitle_colores",
  "subtitle_emojis", "subtitle_minusculas"];

// Se ESCRIBE como YAML 1.1, el de PyYAML: "yes", "on" o "18:00" van entre comillas y Python los
// lee como texto. Se LEE como 1.2: PyYAML deja "09:00" sin comillas (para él es texto) y el
// lector 1.1 de acá lo tomaba como el número 540 (visto con el YAML real de hidroponía).
export const aYaml = (d) => stringify(d, { version: "1.1", lineWidth: 0 });
export const deYaml = (t) => parse(t);

const numero = (v, def) => (v === "" || v == null || typeof v === "boolean" || Number.isNaN(Number(v)) ? def : Number(v));

export function normalizarNicho(name, data) {
  const m = { ...NICHO_DEFECTO };
  for (const [k, v] of Object.entries(data || {})) if (k in NICHO_DEFECTO) m[k] = v;   // lo desconocido se descarta
  m.name = name;
  for (const k of ENTEROS) m[k] = Math.trunc(numero(m[k] || 0, NICHO_DEFECTO[k]));
  m.mockup_scale = numero(m.mockup_scale, NICHO_DEFECTO.mockup_scale);
  m.voice_speed = Math.max(0.5, Math.min(3, numero(m.voice_speed, NICHO_DEFECTO.voice_speed)));
  const fa = typeof m.fuentes_apagadas === "string" ? m.fuentes_apagadas.split(",") : (m.fuentes_apagadas || []);
  const validos = new Set(SLOTS_FUENTE.map(([c]) => c));
  m.fuentes_apagadas = [...new Set([...fa].map((x) => String(x).trim()).filter((x) => validos.has(x)))].sort();
  for (const k of BOOLEANOS) m[k] = typeof m[k] === "boolean" ? m[k] : ["true", "1", "yes", "on"].includes(String(m[k]).toLowerCase());
  return m;
}

export function fuentesDetalle(raw) {
  const apagadas = new Set(raw.fuentes_apagadas || []);
  const vistas = new Set();
  return SLOTS_FUENTE.map(([slot, etiqueta]) => {
    const url = String(raw[slot] || "").trim();
    const repetida = !!url && vistas.has(url);   // el mismo perfil en dos slots se escanea una sola vez
    if (url) vistas.add(url);
    return { slot, etiqueta, url, repetida, activo: !!url && !apagadas.has(slot) && !repetida && !raw.solo_carpeta_local };
  });
}

// JSON con el formato de json.dumps(ensure_ascii=False) de Python, que es como sync_nichos.py
// escribe wa/nichos.json: así lo que no cambia queda igual, espacio por espacio.
export function pyJson(v) {
  if (Array.isArray(v)) return "[" + v.map(pyJson).join(", ") + "]";
  if (v && typeof v === "object") return "{" + Object.entries(v).map(([k, x]) => JSON.stringify(k) + ": " + pyJson(x)).join(", ") + "}";
  return JSON.stringify(v);
}

// La entrada del curso en wa/nichos.json (lo que Eugenia usa en WhatsApp), igual que armar() de
// sync_nichos.py con config.load_niche. Lo que no sale del YAML (Instagram de la página, datos de
// transferencia, anuncios) se conserva de la entrada previa. null = sin página o sin link real.
// Qué campo sale de dónde: analisis/LINKS_DE_VENTA.md.
export function entradaWa(nombre, raw, previa) {
  const p = previa || {};
  const page = String(raw.meta_page_id || ""), link = String(raw.cta_link || "").trim();
  if (!page || !/^http/i.test(link)) return null;
  const hotmart = link.toLowerCase().includes("hotmart");   // cursos viejos, que solo tenían cta_link
  return {
    page_id: page,
    ig_user_id: p.page_id === page ? p.ig_user_id || "" : "",
    negocio: raw.negocio || raw.producto_nombre || nombre,
    producto: raw.producto_nombre || "",
    tema: raw.tema || nombre,
    descuento: Math.trunc(Number(raw.descuento) || 0),
    transferencia_ar: p.transferencia_ar || { alias: "", monto: "", cbu: "", banco: "" },
    modo: raw.cta_modo || (hotmart ? "checkout" : "landing"),
    link,
    checkout: String(raw.cta_checkout || (hotmart ? link : "")).trim(),
    landing: String(raw.cta_landing || (hotmart ? "" : link)).trim(),
    clave_precios: nombre === "hidroponia" ? "wa/precios_pais.json" : `wa/precios_pais_${nombre}.json`,
    ads: p.ads || [],
  };
}
