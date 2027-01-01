"""¿El video original trae SUBTÍTULOS quemados (en inglés)?

Sirve para NO elegir esos videos en terrarios (producir_stock.SIN_SUBTITULOS): los nuestros
quedarían encima. Solo subtítulos (frases, lo que se dice); el nombre de una planta en una
esquina no cuenta. La cinta borrosa que los tapaba se eliminó el 31/12/2026 (Tomix: "nunca
más se pone una cinta borrosa": tapaba casi todo y salía en videos sin subtítulos).
"""
from __future__ import annotations

import json
import re
import subprocess
from pathlib import Path

from src.logging_setup import get_logger

log = get_logger()

PROMPT = (
    "Estas imágenes son cuadros del MISMO video vertical, en orden. ¿El video tiene "
    "SUBTÍTULOS sobreimpresos en edición, es decir frases que acompañan lo que se dice o "
    "se cuenta (captions de una o varias líneas, normalmente en el medio o abajo)? "
    "NO cuentan: anotaciones sueltas como el nombre de una planta o un objeto en una esquina "
    "o al costado, flechas o etiquetas puntuales, carteles o letras que son parte de la "
    "escena filmada, ni marcas de agua o nombres de usuario. Respondé SOLO un JSON, sin nada "
    'más: {"subtitulos": true|false, "cajas": [{"cuadro": <n desde 1>, "box_2d": [ymin, '
    'xmin, ymax, xmax]}]} con una caja por cada cuadro donde se ven subtítulos, en '
    "coordenadas normalizadas 0-1000 que encierren justo el texto. Si no hay subtítulos: "
    '{"subtitulos": false}.'
)


def _cuadros(video: Path, n: int = 6) -> list[bytes]:
    dur = float(subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(video)],
        capture_output=True, text=True).stdout or 0)
    out = []
    for i in range(n):
        t = 0.5 + (max(dur - 1.0, 0.5)) * i / max(n - 1, 1)
        r = subprocess.run(["ffmpeg", "-v", "error", "-ss", f"{t:.2f}", "-i", str(video),
                            "-frames:v", "1", "-vf", "scale=540:-2", "-f", "image2pipe",
                            "-vcodec", "mjpeg", "-"], capture_output=True)
        if r.stdout:
            out.append(r.stdout)
    return out


def detectar(video: Path, model: str = "gemini-2.5-flash") -> tuple[float, float] | None:
    """(arriba, abajo) de la franja con subtítulos quemados, o None si no hay o no se pudo ver."""
    from google.genai import types
    from src import gemini_client
    cuadros = _cuadros(video)
    if not cuadros:
        return None

    def call(client):
        partes = [types.Part.from_bytes(data=c, mime_type="image/jpeg") for c in cuadros]
        return (gemini_client.generate(client, model, [*partes, PROMPT]).text or "").strip()

    try:
        txt = gemini_client.run(call)
        m = re.search(r"\{.*\}", txt, re.S)
        d = json.loads(m.group(0)) if m else {}
    except Exception as e:  # noqa: BLE001
        log.warning("No pude ver si el video trae subtítulos quemados (%s).", str(e)[:120])
        return None
    if not d.get("subtitulos"):
        log.info("El video no trae subtítulos quemados.")
        return None
    try:
        cajas = [c["box_2d"] for c in d.get("cajas", []) if len(c.get("box_2d", [])) == 4]
        a = min(float(c[0]) for c in cajas) / 1000
        b = max(float(c[2]) for c in cajas) / 1000
    except (KeyError, TypeError, ValueError):
        return None
    if not (0 <= a < b <= 1):
        return None
    log.info("Subtítulos quemados en el original: franja %.2f-%.2f del alto.", a, b)
    return a, b
