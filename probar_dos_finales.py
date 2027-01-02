"""Prueba (02/01, Tomix): un video de Terrarios con dos finales. No guarda nada en el stock ni publica.
La voz se pide UNA vez con los dos finales seguidos y se corta: mismo tono y un solo pedido."""
import re, shutil, subprocess, sys, wave
from pathlib import Path
import produccion_nube  # noqa: F401 — carga credenciales y ajustes del panel
import config
import producir_stock as ps
from src import voz_charon

NICHO, TID = "terrarios", sys.argv[1]
REEL, HISTORIA = "Toca el enlace en mi perfil.", "Toca el enlace aquí abajo."
SAL = Path("prueba"); SAL.mkdir(exist_ok=True)

config.read_env()
niche = config.load_niche(NICHO)
(mp4, clase), = ps._fuente_pedida(NICHO, TID)
out = Path("output") / NICHO / "dos"
guion = ps.guion_del_pipeline(NICHO, niche, "dos-finales", mp4, out, clase="ASMR")
cuerpo = re.sub(r"\s*Comenta MATERIALES[^\n]*$", "", " ".join(guion.split())).strip()
assert cuerpo and "Comenta" not in cuerpo, guion
print("GUION:", cuerpo)
entero = f"{cuerpo} {REEL} {HISTORIA}"
wav, al = voz_charon.sintetizar_con_timing(entero, SAL / "voz.wav")
texto = "".join(al["characters"])
ini, fin = al["character_start_times_seconds"], al["character_end_times_seconds"]
pausas = voz_charon._silencios(wav)


def corte(frase):
    i = texto.index(frase)
    a, b = fin[i - 2], ini[i]                    # fin de la frase anterior, comienzo de esta
    medio = (a + b) / 2
    cerca = [p for p in pausas if abs((p[0] + p[1]) / 2 - medio) < 1]
    p = min(cerca, key=lambda p: abs((p[0] + p[1]) / 2 - medio)) if cerca else None
    print("corte", frase, round(medio, 2), "pausa", p)
    assert p, "sin pausa clara donde cortar"
    return i, sum(p) / 2


iA, tA = corte(REEL)
iB, tB = corte(HISTORIA)
with wave.open(str(wav)) as w:
    par, r = w.getparams(), w.getframerate()
    pcm = w.readframes(w.getnframes())
k = lambda t: int(t * r) * 2


def guardar(nombre, datos):
    p = SAL / f"voz_{nombre}.wav"
    with wave.open(str(p), "wb") as w:
        w.setparams(par); w.writeframes(datos)
    return p


def letras(tramo, mover=0.0):
    return {"characters": al["characters"][tramo], "character_start_times_seconds": [x - mover for x in ini[tramo]],
            "character_end_times_seconds": [x - mover for x in fin[tramo]]}


def unir(a, b):
    return {c: a[c] + b[c] for c in a}


versiones = {"reel": (guardar("reel", pcm[:k(tB)]), letras(slice(0, iB))),
             "historia": (guardar("historia", pcm[:k(tA)] + pcm[k(tB):]),
                          unir(letras(slice(0, iA)), letras(slice(iB, None), tB - tA)))}
for nombre, (voz, alin) in versiones.items():
    ps.sintetizar_voz = lambda *a, _v=voz, _al=alin, **k: (_v, _al, "Google/Charon")
    final, _ = ps.renderizar_reel(NICHO, f"dos-{nombre}", mp4, entero, niche, mutear=clase in ("MUTEADO", "TRADUCIR"))
    shutil.copy(final, SAL / f"{nombre}.mp4")
    print(nombre, subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(final)],
                                 capture_output=True, text=True).stdout.strip(), "s")
