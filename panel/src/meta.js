// GENERADO por armar_panel_web.py — no editar a mano.
export const REGLAS_NICHO = {
 "ctx_precio_pais": {
  "titulo": "1 · Precio en la moneda de su país",
  "categoria": "contexto",
  "activa_def": true,
  "ayuda": "Le busca el precio en SU moneda (no dólares) según el prefijo del número. Es una llamada a una función, no un texto simple: el override reemplaza TODO el bloque. {{DEFAULT}} = lo que diría hoy.",
  "placeholders": [
   "DEFAULT"
  ]
 },
 "ctx_medios_pago": {
  "titulo": "2 · Medios de pago de su país",
  "categoria": "contexto",
  "activa_def": true,
  "ayuda": "Qué métodos ofrecerle si pregunta cómo pagar sin tarjeta (solo si NO entra en la promo de Argentina).",
  "placeholders": [
   "DEFAULT",
   "METODOS"
  ]
 },
 "ctx_ficha_lead": {
  "titulo": "3 · Ficha del lead",
  "categoria": "contexto",
  "activa_def": true,
  "ayuda": "Lo que ya se sabe de esta persona (notas guardadas de charlas anteriores). No es una instrucción, es el dato crudo.",
  "placeholders": [
   "DEFAULT",
   "FICHA"
  ]
 },
 "ctx_hora_saludo": {
  "titulo": "4 · Hora local y saludo correcto",
  "categoria": "contexto",
  "activa_def": true,
  "ayuda": "Le dice qué hora es en el país del lead para que salude bien (buen día / buenas tardes / buenas noches).",
  "placeholders": [
   "DEFAULT",
   "HORA",
   "SALUDO"
  ]
 },
 "ctx_precio_absoluto": {
  "titulo": "5 · Precio — refuerzo (vacío por defecto)",
  "categoria": "contexto",
  "activa_def": true,
  "ayuda": "Por defecto no agrega nada: el precio lo da la regla 1, con la tabla de su curso (13/12). Solo dice algo si le escribís un texto propio acá.",
  "placeholders": [
   "DEFAULT",
   "PAIS",
   "PRECIO"
  ]
 },
 "ctx_anulacion_producto": {
  "titulo": "6 · Red mínima: curso de esta persona",
  "categoria": "contexto",
  "activa_def": true,
  "ayuda": "Red de seguridad: solo sale si el guion de ventas de su curso no se pudo leer. Le dice al modelo cuál es el curso de esta persona, su precio y su enlace. Con el guion cargado no agrega nada.",
  "placeholders": [
   "DEFAULT",
   "PRODUCTO",
   "NEGOCIO",
   "TEMA",
   "PRECIO",
   "LINK"
  ]
 },
 "ctx_ya_alumna": {
  "titulo": "8 · Ya es alumna",
  "categoria": "contexto",
  "activa_def": true,
  "ayuda": "A quien ya compró el curso: no ofrecerle de nuevo, y sugerirle los complementos que le faltan (lista con precios y links, hoy hardcodeada para hidroponía).",
  "placeholders": [
   "DEFAULT",
   "FALTAN"
  ]
 },
 "ctx_situacion_objeciones": {
  "titulo": "9 · Situación / objeciones",
  "categoria": "contexto",
  "activa_def": true,
  "ayuda": "Agrupa 4 situaciones, dichas como información y sin apuro ni descuentos: dijo cuándo paga, dice que ya compró, \"lo pienso\" y \"está caro\" (con el curso de la persona). Un solo interruptor para las 4: si escribís texto propio, reemplaza a CUALQUIERA de las 4 (no hay una plantilla por cada una).",
  "placeholders": [
   "DEFAULT"
  ]
 },
 "post_sacar_link_1": {
  "titulo": "10 · Sacar link repetido",
  "categoria": "post",
  "activa_def": false,
  "ayuda": "Si el link del MISMO curso ya salió hace poco y no lo están pidiendo, lo saca. Nunca si el mensaje ofrece el enlace (quedaba la frase sin link).",
  "placeholders": []
 },
 "post_forzar_precio": {
  "titulo": "12 · Forzar precio verificado",
  "categoria": "post",
  "activa_def": false,
  "ayuda": "Reemplaza cualquier precio que haya escrito el modelo por el precio real verificado.",
  "placeholders": []
 },
 "post_completar_bloque_transfer": {
  "titulo": "13 · Completar datos de transferencia",
  "categoria": "post",
  "activa_def": false,
  "ayuda": "Completa CBU/banco si el modelo los dejó incompletos en un mensaje de transferencia AR.",
  "placeholders": []
 },
 "post_forzar_saludo": {
  "titulo": "14 · Forzar saludo correcto",
  "categoria": "post",
  "activa_def": false,
  "ayuda": "Corrige el saludo si el modelo puso la franja horaria equivocada.",
  "placeholders": []
 },
 "post_link_si_lo_pide": {
  "titulo": "16 · Link si lo pide directo",
  "categoria": "post",
  "activa_def": false,
  "ayuda": "Pone el link del curso si lo pide, si quiere comprar o si el mensaje habla del enlace sin traerlo (29/11: se borraron «Pausa del link» y «Sin link en los primeros mensajes», probadas en las 16 combinaciones: solo dejaban sin link a quien lo necesitaba).",
  "placeholders": []
 },
 "post_separar_cta_transfer": {
  "titulo": "17 · Separar CTA de transferencia",
  "categoria": "post",
  "activa_def": false,
  "ayuda": "Saca el bloque de transferencia AR de la respuesta de la IA para mandarlo como segundo mensaje aparte (el sistema armado el 29/08).",
  "placeholders": []
 },
 "post_formato_final": {
  "titulo": "18 · Formato final del link",
  "categoria": "post",
  "activa_def": false,
  "ayuda": "Reordena el link al final del mensaje con el thumbnail/CTA (enlaceAlFinal + enlaceConCta + conPrecio). Si está pausada, el mensaje sale tal cual lo dejaron las reglas anteriores, sin reformatear.",
  "placeholders": []
 },
 "seg_recontacto_24h": {
  "titulo": "20 · Recontactar antes de las 24 h",
  "categoria": "post",
  "activa_def": true,
  "ayuda": "Si la persona se calló después de un mensaje de Eugenia, le escribe una vez antes de que cierre la ventana de 24 h de WhatsApp (de día, en su hora). Máximo 2 veces por persona y 30 por día. Ver analisis/RECONTACTO_24H.md (29/11).",
  "placeholders": []
 }
};
export const PAISES_PRECIOS = {
 "54": {
  "pais": "Argentina",
  "moneda": "ARS",
  "sin_hotmart": false
 },
 "52": {
  "pais": "México",
  "moneda": "MXN",
  "sin_hotmart": false
 },
 "56": {
  "pais": "Chile",
  "moneda": "CLP",
  "sin_hotmart": false
 },
 "57": {
  "pais": "Colombia",
  "moneda": "COP",
  "sin_hotmart": false
 },
 "51": {
  "pais": "Perú",
  "moneda": "PEN",
  "sin_hotmart": false
 },
 "598": {
  "pais": "Uruguay",
  "moneda": "UYU",
  "sin_hotmart": false
 },
 "595": {
  "pais": "Paraguay",
  "moneda": "PYG",
  "sin_hotmart": false
 },
 "591": {
  "pais": "Bolivia",
  "moneda": "BOB",
  "sin_hotmart": false
 },
 "593": {
  "pais": "Ecuador",
  "moneda": "USD",
  "sin_hotmart": false
 },
 "502": {
  "pais": "Guatemala",
  "moneda": "GTQ",
  "sin_hotmart": false
 },
 "506": {
  "pais": "Costa Rica",
  "moneda": "CRC",
  "sin_hotmart": false
 },
 "507": {
  "pais": "Panamá",
  "moneda": "USD",
  "sin_hotmart": false
 },
 "504": {
  "pais": "Honduras",
  "moneda": "HNL",
  "sin_hotmart": false
 },
 "503": {
  "pais": "El Salvador",
  "moneda": "USD",
  "sin_hotmart": false
 },
 "1809": {
  "pais": "República Dominicana",
  "moneda": "DOP",
  "sin_hotmart": false
 },
 "1787": {
  "pais": "Puerto Rico",
  "moneda": "USD",
  "sin_hotmart": false
 },
 "34": {
  "pais": "España",
  "moneda": "EUR",
  "sin_hotmart": false
 },
 "1": {
  "pais": "Estados Unidos",
  "moneda": "USD",
  "sin_hotmart": false
 },
 "55": {
  "pais": "Brasil",
  "moneda": "BRL",
  "sin_hotmart": false
 }
};
export const NICHO_DEFECTO = {
 "name": "",
 "tiktok_profile": "",
 "scan_count": 30,
 "top_k": 3,
 "min_views": 50000,
 "meta_page_id": "",
 "meta_business_id": "",
 "publish_state": "PUBLISHED",
 "publish_facebook": true,
 "publish_instagram": true,
 "publish_youtube": true,
 "publish_tiktok": false,
 "tiktok_profile_2": "",
 "tiktok_profile_3": "",
 "tiktok_profile_4": "",
 "youtube_source_1": "",
 "youtube_source_2": "",
 "youtube_source_3": "",
 "carpeta_local": "",
 "solo_carpeta_local": false,
 "fuentes_apagadas": [],
 "cta_link": "",
 "cta_modo": "",
 "cta_landing": "",
 "cta_checkout": "",
 "copy_engine": "gemini",
 "tema": "",
 "producto_nombre": "",
 "negocio": "",
 "descuento": 0,
 "yt_tags": [],
 "yt_hashtags": "",
 "audio_mode": "auto",
 "voiceover_when_silent": true,
 "english_policy": "dub",
 "elevenlabs_voice": "htFfPSZGJwjBv1CL0aMD",
 "elevenlabs_model": "eleven_multilingual_v2",
 "voz_edge": "",
 "voice_speed": 1.25,
 "add_mockup": false,
 "add_logo": false,
 "logo_file": "",
 "logo_scale": 0.35,
 "logo_position": "top",
 "mockup_file": "assets/mockup.png",
 "mockup_seconds": 12,
 "mockup_scale": 0.5,
 "mockup_position": "bottom",
 "subtitle_font": "Arial Black",
 "subtitle_font_size": 92,
 "subtitle_karaoke": false,
 "subtitle_popin": false,
 "subtitle_colores": false,
 "subtitle_emojis": false,
 "subtitle_emoji_map": "agua=💧\nriego=💧\ndinero=💰\ngratis=🎁\nfacil=👌\nfácil=👌\nrapido=⚡\nrápido=⚡\ncrece=🌱\ncrecer=🌱\nplanta=🌱\nplantas=🌱\ncultivo=🌱\ncosecha=🌾\nsol=☀️\ncasa=🏠\ntiempo=⏰\ngracias=🙏\nincreible=🤯\nincreíble=🤯\nsecreto=🤫\nimportante=❗",
 "subtitle_outline": 7,
 "subtitle_margin_v": 520,
 "subtitle_palabras": 3,
 "subtitle_color": "",
 "subtitle_minusculas": false,
 "schedule_enabled": false,
 "schedule_times": [
  "18:00"
 ],
 "gemini_prompt_file": "prompts/gemini_analysis.txt",
 "gpt_prompt_file": "prompts/gpt_copy.txt"
};
export const SLOTS_FUENTE = [
 [
  "tiktok_profile",
  "TikTok principal"
 ],
 [
  "tiktok_profile_2",
  "TikTok 2"
 ],
 [
  "tiktok_profile_3",
  "TikTok 3"
 ],
 [
  "tiktok_profile_4",
  "TikTok 4"
 ],
 [
  "youtube_source_1",
  "YouTube 1"
 ],
 [
  "youtube_source_2",
  "YouTube 2"
 ],
 [
  "youtube_source_3",
  "YouTube 3"
 ]
];
export const FUENTES_TEXTO = [
 "Baloo 2 ExtraBold"
];
export const PROMPTS_NICHO = {
 "analisis": {
  "archivo": "{n}_gemini.txt",
  "titulo": "1 · Análisis de video",
  "ayuda": "Cómo mira Gemini cada video de la fuente y qué le tiene que sacar."
 },
 "voz_comun": {
  "archivo": "{n}_voz_comun.txt",
  "titulo": "2 · Voz en off — reglas comunes + CTA de cierre",
  "ayuda": "El piso que comparten los 3 prompts de voz de abajo (español neutro, anti-IA, y el CIERRE OBLIGATORIO: la frase exacta con la que termina TODO guion de voz, sea narración o doblaje)."
 },
 "voz_describe": {
  "archivo": "{n}_voz_describe.txt",
  "titulo": "3 · Voz en off — video SIN narración",
  "ayuda": "La fórmula del guion para los videos mudos (nuevos y repetidos)."
 },
 "voz_traducir": {
  "archivo": "{n}_voz_traducir.txt",
  "titulo": "4 · Voz en off — doblaje (video en otro idioma)",
  "ayuda": "Cómo traduce al español la narración original manteniendo el ritmo."
 },
 "estructuras": {
  "archivo": "{n}_estructuras.txt",
  "titulo": "5 · Estructuras de copy que rotan",
  "ayuda": "Se alternan entre publicaciones para que no salgan todas iguales."
 },
 "copy": {
  "archivo": "{n}_gpt.txt",
  "titulo": "6 · Generación de copy",
  "ayuda": "Cómo escribe el texto que acompaña al reel en Facebook e Instagram."
 },
 "producto": {
  "archivo": "{n}_producto.md",
  "titulo": "7 · Información del producto",
  "ayuda": "TODO lo que la IA sabe del producto — módulos, testimonios, FAQ, garantía, instructor, precio, checkout. Es material de REFERENCIA para que conteste bien cualquier pregunta: el prompt de ventas lo pide con {{QUE_INCLUYE}} en vez de tenerlo escrito adentro. NO se manda tal cual a nadie por WhatsApp (es demasiado largo y tiene el link de checkout adentro)."
 },
 "incluye_ar": {
  "archivo": "{n}_incluye_ar.txt",
  "titulo": "8 · Qué incluye — resumen corto (solo para el modo creador)",
  "ayuda": "Solo para el modo creador: lo usa Eugenia cuando Tomix le pide un resumen de los cursos. Desde el 13/12 ya no se le manda a ningún cliente (antes salía fijo a los argentinos)."
 },
 "cierres": {
  "archivo": "{n}_cierres.md",
  "titulo": "10 · Ejemplos de cierres que funcionan",
  "ayuda": "Conversaciones reales que terminaron en venta, para que copie el criterio."
 },
 "venta": {
  "archivo": "venta_{n}.txt",
  "titulo": "11 · Prompt de ventas",
  "ayuda": "El sistema completo con el que Eugenia le contesta a los leads de este producto por WhatsApp."
 },
 "cta_transfer_ar": {
  "archivo": "{n}_cta_transfer_ar.txt",
  "titulo": "13 · Promoción por transferencia (WhatsApp Argentina)",
  "ayuda": "Mensaje FIJO, aparte, que se le manda una sola vez a un número de Argentina justo después de una respuesta de Eugenia que ya dio precio, cierre o enlace. El monto se calcula solo: el precio en pesos del checkout con 25% menos. Placeholders disponibles: {{PRECIO_TARJETA}}, {{MONTO}}, {{ALIAS}}, {{CBU}}, {{BANCO}} (se completan con los 4 campos de abajo)."
 },
 "transferencia_ar_alias": {
  "archivo": "{n}_transferencia_ar_alias.txt",
  "titulo": "14 · Transferencia AR — Alias",
  "ayuda": "Solo el alias, sin nada más alrededor."
 },
 "transferencia_ar_monto": {
  "archivo": "{n}_transferencia_ar_monto.txt",
  "titulo": "15 · Transferencia AR — Monto",
  "ayuda": "Solo de respaldo: el monto se calcula solo (checkout en pesos con 25% menos). Este número se usa únicamente si no se puede leer el precio del checkout."
 },
 "transferencia_ar_cbu": {
  "archivo": "{n}_transferencia_ar_cbu.txt",
  "titulo": "16 · Transferencia AR — CBU",
  "ayuda": "Opcional: si se deja vacío, esa línea no aparece en el mensaje."
 },
 "transferencia_ar_banco": {
  "archivo": "{n}_transferencia_ar_banco.txt",
  "titulo": "17 · Transferencia AR — Banco",
  "ayuda": "Opcional: si se deja vacío, esa línea no aparece en el mensaje."
 }
};
