"""Referencia de lo que funcionó: los reels ganadores de cada cuenta (pedido de Tomix,
19/10/2026).

Las cuentas de Gemini (API) no tienen memoria propia: cada pedido arranca de cero, con
cualquiera de las 6 keys. Por eso la referencia viaja como INSTRUCCIÓN DE SISTEMA en
cada pedido que escribe un guion o un copy. Así la tienen todas las cuentas, siempre.

Son DATOS para tener en cuenta, no la tarea: la tarea (y su formato) sigue saliendo de
prompts/. El contenido vive en prompts/<nicho>_referencia_ganadores.txt y se arma desde
analisis/GANADORES_IG_*.md.
"""
from __future__ import annotations

from pathlib import Path

PROMPTS = Path(__file__).resolve().parent.parent / "prompts"

_ENCABEZADO = (
    "CONTEXTO DE REFERENCIA (no es la tarea): abajo están los reels que MEJOR funcionaron "
    "en esta cuenta de Instagram, medidos por guardados, compartidos, comentarios, likes "
    "y vistas, con su guion real, su copy y por qué funcionaron. Usalos para entender qué "
    "le funciona a esta audiencia (temas, ganchos, densidad de datos, cómo se vende el "
    "curso). No copies frases textuales ni inventes datos que no estén en el material del "
    "video. La tarea concreta y su formato vienen en el mensaje del usuario y mandan sobre "
    "esto.\n\n"
)


def ganadores(nicho: str) -> str:
    """El texto de referencia del nicho, o '' si no hay archivo."""
    if not nicho:
        return ""
    f = PROMPTS / f"{nicho}_referencia_ganadores.txt"
    try:
        return f.read_text(encoding="utf-8").strip() if f.is_file() else ""
    except OSError:
        return ""


def mas_compartidos(nicho: str, metricas: dict | None = None, n: int = 5) -> str:
    """(30/11) Los reels propios del nicho con más envíos cada 1.000 personas alcanzadas en los
    últimos 30 días, medidos por el Worker (stock/metricas_ig.json). '' si no hay datos.
    Ver analisis/METRICAS_REELS.md."""
    import re
    import time
    from datetime import datetime
    if metricas is None:
        import r2io
        if not r2io.en_nube():
            return ""
        metricas = r2io.get_json("stock/metricas_ig.json") or {}
    desde = time.time() - 30 * 86400
    filas = []
    for r in ((metricas or {}).get("reels") or {}).values():
        try:
            pub = datetime.fromisoformat(str(r.get("pub", "")).replace("Z", "+00:00")).timestamp()
        except ValueError:
            continue
        alcance = r.get("reach") or 0
        if r.get("nicho") != nicho or r.get("borrado") or pub < desde or alcance < 300 or not r.get("gancho"):
            continue
        filas.append((1000 * (r.get("shares") or 0) / alcance, 1000 * (r.get("saved") or 0) / alcance, r))
    filas.sort(key=lambda x: (x[0], x[1]), reverse=True)
    lineas = []
    for env, gua, r in filas[:n]:
        seg = (r.get("ig_reels_avg_watch_time") or 0) / 1000
        gancho = re.sub(r"\s+", " ", re.sub(r"(\d+,){3},", "", r["gancho"])).strip()
        lineas.append(f'- "{gancho}" -> {env:.1f} envíos y {gua:.1f} guardados cada 1.000 '
                      f"personas, {seg:.0f} s vistos en promedio")
    if not lineas:
        return ""
    return ("\n\nTUS REELS QUE MÁS SE COMPARTIERON (últimos 30 días, medidos en Instagram): que la gente "
            "lo mande por privado es lo que más empuja a Instagram a mostrarlo a quien no sigue la "
            "cuenta. Fijate qué tienen en común estos arranques (tema, primera frase, promesa) y usalo; "
            "no copies las frases.\n" + "\n".join(lineas))


def como_sistema(nicho: str) -> str | None:
    """La referencia lista para ir como system_instruction, o None si no hay."""
    txt = ganadores(nicho)
    try:
        txt = (txt + mas_compartidos(nicho)).strip()
    except Exception:  # noqa: BLE001 — las métricas nunca pueden frenar la producción
        pass
    return (_ENCABEZADO + txt) if txt else None
