# OPL Transfer

App de escritorio (Electron) para pasar juegos de PS2 al pendrive en formato OPL y descargar sus carátulas.

- Lee la biblioteca de ISOs con sus nombres originales y saca el ID desde el `SYSTEM.CNF`.
- Copia al pendrive como `ID.Nombre.iso` en `DVD/` o `CD/` y crea las carpetas de OPL.
- Descarga carátulas desde [xlenore/ps2-covers](https://github.com/xlenore/ps2-covers).
- Se actualiza sola desde la carpeta `updates/` de este repo (Richard282004/appps2).

## Publicar una actualización
1. Sube la versión en `package.json`.
2. `scripts/publish-update.sh "qué cambió"`
3. `git add updates && git commit -m "vX.Y.Z" && git push`
