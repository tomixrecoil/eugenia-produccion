"""Cada video con dos finales (02/01/2027, Tomix): el reel de Instagram manda al perfil; la historia con botón y Facebook,
donde el enlace se toca, dicen "aquí abajo". La voz se pide UNA vez con los dos finales seguidos y se corta en la pausa.
Ver analisis/PAGINAS_PDF.md."""
from __future__ import annotations

import re
import subprocess
import wave
from pathlib import Path

from src import voz_charon

REEL = "Toca el enlace en mi perfil."
ENLACE = "Toca el enlace aquí abajo."
_CIERRE = re.compile(r"\s*¡?(?:Comenta [A-ZÁÉÍÓÚÑ]{4,}\b|Toca el enlace\b)[^.!?]*[.!?]*\s*$")


def sin_cierre(guion: str) -> str:
    """El guion sin su última frase de llamado, para ponerle la exacta."""
    t = " ".join((guion or "").split())
    while _CIERRE.search(t):
        t = _CIERRE.sub("", t)
    return t if not t or t[-1] in ".!?" else t + "."


def _empieza(al: dict, frase: str, pausas: list) -> tuple[int, float]:
    """(letra, segundo) donde cortar antes de `frase`: el medio de la pausa o, si no se oye una, entre las dos palabras."""
    i = "".join(al["characters"]).rindex(frase.rstrip("."))
    ini, fin = al["character_start_times_seconds"], al["character_end_times_seconds"]
    medio = (fin[i - 2] + ini[i]) / 2
    centros = [(a + b) / 2 for a, b in pausas if abs((a + b) / 2 - medio) < 1]
    return i, min(centros, key=lambda c: abs(c - medio), default=medio)


def partir(voz: Path, al: dict) -> dict[str, tuple[Path, dict]]:
    """{"reel": (wav, tiempos), "enlace": (wav, tiempos)} a partir de la voz que dice los dos finales."""
    voz = Path(voz)
    wav = voz.with_name(voz.stem + "_dos.wav")
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(voz), "-ac", "1", "-c:a", "pcm_s16le", str(wav)], check=True)
    pausas = voz_charon._silencios(wav)
    i1, t1 = _empieza(al, REEL, pausas)
    i2, t2 = _empieza(al, ENLACE, pausas)
    if not t1 < t2:
        raise RuntimeError("los dos finales no se pudieron separar")
    with wave.open(str(wav)) as w:
        par, ritmo, pcm = w.getparams(), w.getframerate(), w.readframes(w.getnframes())

    def byte(t):
        return int(t * ritmo) * par.sampwidth

    def tiempos(tramos):
        return {c: [x if c == "characters" else x - mover for s, mover in tramos for x in al[c][s]]
                for c in ("characters", "character_start_times_seconds", "character_end_times_seconds")}

    salen = {"reel": (pcm[:byte(t2)], tiempos([(slice(0, i2), 0)])),
             "enlace": (pcm[:byte(t1)] + pcm[byte(t2):], tiempos([(slice(0, i1), 0), (slice(i2, None), t2 - t1)]))}
    out = {}
    for nombre, (datos, t) in salen.items():
        p = voz.with_name(f"{voz.stem}_{nombre}.wav")
        with wave.open(str(p), "wb") as w:
            w.setparams(par)
            w.writeframes(datos)
        out[nombre] = (p, t)
    return out
