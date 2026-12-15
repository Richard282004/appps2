# Inicio

Página con todas mis páginas web en un solo lugar (Cloudflare Worker). Se agregan, editan, ordenan y agrupan desde ⚙ Opciones, con el favicon de cada página. Tiene clave numérica y muestra siempre el link actual de OPL Transfer.

## Publicar (una vez)

**Desde el panel de Cloudflare:** Workers y Pages → Crear → *Importar un repositorio* → `Richard282004/appps2` → en *Directorio raíz* pon `inicio` → Implementar. Queda en `https://inicio.<tu-cuenta>.workers.dev`.

**O desde el PC:** `cd inicio` → `npx wrangler login` → `npx wrangler deploy`.

No hay que crear nada más: lo guardado vive en un Durable Object que Cloudflare crea solo.

## Primer uso
1. Abre el link: te pide crear tu clave (6 a 12 números).
2. ⚙ → agrega tus páginas.
3. ⚙ → OPL Transfer → *Generar código* y pégalo en la app del PC (⚙ → Celular → Página Inicio).

Si cambias `page.html`, corre `node gen.js` antes de publicar.
