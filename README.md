# OPL con carrusel de carátulas

Rama de compilación: aplica `carrusel.patch` sobre Open PS2 Loader (commit fijo) y agrega el elemento de tema `ItemsCarousel`.
El tema `opl-tema/thm_DisenoNuevo` usa el carrusel y deja la selección de Configuración en rojo.
GitHub Actions compila el ELF y lo deja como artefacto `OPL-carrusel`.

## Instalador FunTuna
`parchar-instalador-funtuna.py` mete el OPL compilado y el tema dentro del instalador FunTuna OPLexFAT NeonEX:
`python3 parchar-instalador-funtuna.py <instalador.ELF> <OPNPS2LD.ELF> <conf_theme.cfg> <bg.png> <salida.ELF>`
