"""Sube a R2 las dos versiones ya hechas del video de Terrarios, con su portada, y muestra el texto. No toca la cola."""
import json, sys
from pathlib import Path
import produccion_nube  # noqa: F401
import armar_stock, config
import producir_stock as ps
from src import dos_finales, portada

CUERPO = ("¿Tienes un rincón vacío bajo la escalera? Mira cómo transformarlo en un ecosistema vivo que respira dentro de tu hogar. La clave de esta pared vertical con musgo y cascada no es la cantidad de agua, sino el equilibrio exacto de humedad para evitar que el sustrato se pudra. En nuestro curso de Terrarios aprenderás a diseñar este tipo de biomas paso a paso, desde la elección del recipiente y las plantas hasta el control de la iluminación. No necesitas experiencia previa para empezar a crear tus propios ecosistemas en casa.")
RID = "stk-terra-506184"
config.read_env()
guion = f"{CUERPO} {dos_finales.REEL}"
copy = ps.copy_posteo("terrarios", "terrario vertical bajo la escalera", link="https://conocimientosdigital.pages.dev/terrarios", guion=guion)
assert copy
reel, abajo = Path("prueba/reel.mp4"), Path("prueba/historia.mp4")
assert armar_stock.r2_put(reel, f"{armar_stock.BUCKET}/reels/{RID}.mp4", "video/mp4")
fila = {"id": RID, "nicho": "terrarios", "video_key": f"reels/{RID}.mp4", "r2_url": f"{armar_stock.BASE_PUBLICA}/reels/{RID}.mp4",
        "copy": copy, "guion": guion, "voz": "Google/Charon", "hoja": "", "fuente": "7434733456279506184", "arreglado": True,
        **ps.subir_con_enlace(RID, abajo)}
assert fila.get("url_enlace")
pt = portada.elegir(reel, "terrarios")
if pt:
    j = Path("prueba/portada.jpg"); j.write_bytes(pt["jpg"])
    if armar_stock.r2_put(j, f"{armar_stock.BUCKET}/reels/{RID}_portada.jpg", "image/jpeg"):
        fila.update(portada_ms=pt["ms"], portada_palabra=pt["palabra"], portada_key=f"reels/{RID}_portada.jpg")
Path("prueba/fila.json").write_text(json.dumps(fila, ensure_ascii=False, indent=1), encoding="utf-8")
print("FILA", json.dumps(fila, ensure_ascii=False))
