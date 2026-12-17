# Cambios

## 1.28.1
- Arreglado: en "En el pendrive" los nombres de los juegos salían cortados a una letra.

## 1.28.0
- Click derecho en un juego → "🗑 Eliminar del PC (definitivo)": borra el archivo (o el .cue con todos sus .bin) sin pasar por la papelera, junto con su carátula propia, sus marcas (no funciona, pack regalo) y su caché en la app. Pide confirmación.
- Borrar un juego del pendrive ahora lo deja sin rastros: también su carátula, configuración (modos de compatibilidad) y trucos de OPL, y restos de copias cortadas.
- Nunca afecta a otros juegos: si otro juego usa el mismo ID (por ejemplo un mod y su juego original), su carátula y configuración se mantienen.

## 1.27.0
- Conexión con la página Inicio (⚙ → Celular → Página Inicio): la app le avisa su link de Cloudflare cada vez que cambia, así siempre entras a OPL desde Inicio aunque se reinicie el PC.

## 1.26.0
- Avisos en el celular: cuando termina de pasar juegos (desde el PC o desde el celular) te llega una notificación, aunque tengas el teléfono bloqueado. Si algún juego falló, te dice cuál.
- La página del celular se puede instalar como app ("Agregar a pantalla de inicio"), con su ícono.

## 1.25.1
- Las actualizaciones nuevas se detectan al instante (antes GitHub podía tardar hasta 5 minutos en mostrarlas, por eso a veces "no aparecía").
- Busca actualización a los 6 segundos de abrir la app (antes 20).

## 1.25.0
- Segunda actualización de prueba del aviso grande con cuenta regresiva.

## 1.24.1
- Actualización de prueba para ver el aviso grande con la cuenta regresiva.
- Ahora busca actualizaciones cada 10 minutos (antes cada 30).

## 1.24.0
- Cuando hay una actualización y no se está pasando ni formateando nada, aparece un aviso grande "Actualización disponible" con la versión, qué trae y una cuenta regresiva de 3 segundos; la app se cierra y se abre sola.
- Si hay una copia en curso, espera a que termine (y si empieza una justo durante la cuenta, se pospone).

## 1.23.2
- Arreglado: al actualizarse sola la app se cerraba y no volvía a abrir (Windows ignoraba el reinicio por la tarea de administrador). Ahora se reabre directo, ya como administrador.
- Arreglado: si mirabas el pendrive (desde el PC o el celular) mientras se copiaba, la app borraba el juego que se estaba copiando creyendo que era un resto de copia cortada.
- Formatear reintenta solo hasta 3 veces cuando Windows responde "Error del Servicio de disco virtual".

## 1.23.1
- Botón "📋 Copiar lista para confirmar" bajo "Pasar juegos": copia lo marcado (antes de pasar) para mandárselo al cliente por WhatsApp y que confirme.
- En el celular, la pestaña Pasar parte con "1 · Confirma con el cliente" y después "2 · Pasar juegos". El mensaje termina con "¿Está bien la lista? Confírmame y te los paso".

## 1.23.0
- Dos tipos de formateo, en el PC y en el celular: "Para PS2" (exFAT + carpetas de OPL, listo para pasar juegos) y "En cero" (exFAT vacío, sin carpetas).
- Un pendrive formateado en cero no recibe carpetas solas; se crean recién cuando le pasas juegos.

## 1.22.2
- Arreglado: con la app como administrador, formatear no hacía nada (diskpart no llegaba a correr por un error de comillas) y aun así decía "pendrive listo". Ahora diskpart corre directo.
- Después de formatear se comprueba que el pendrive de verdad quedó vacío; si siguen los juegos avisa el error (y desde el celular lo vacía igual).

## 1.22.1
- Formatear desde el celular queda listo sí o sí: si el formateo completo falla y el pendrive sigue en exFAT, se vacía (borra todo y deja las carpetas de OPL).
- El celular muestra el motivo exacto cuando algo falla, y en la pestaña Pendrive hay un botón "Ver registro" con lo último que pasó en el PC.
- diskpart quita la protección de solo lectura y pone el disco en línea antes de limpiarlo; se espera más a que Windows monte el pendrive formateado.

## 1.22.0
- Configuración rediseñada: menú lateral con secciones separadas (General, Celular, Administrador, PS1, Avanzado), interruptores en vez de casillas y el estado de cada cosa a la vista.
- Arreglado: la app no detectaba bien cuando corría como administrador (en algunos PC decía "sin permisos" aunque los tuviera), por eso formatear seguía pidiendo permiso.
- Túnel del celular más confiable (usa una conexión que no bloquean los routers), muestra por qué no conecta y tiene botón para reconectar.
- La sección Administrador muestra si el formateador sin avisos está listo.

## 1.21.1
- La clave del celular es numérica: en el teléfono aparece el teclado de números.
- En iPhone la pantalla de entrada ya no se agranda ni se corre hacia el lado al tocar el campo de la clave.

## 1.21.0
- Formatear sin avisos de Windows: la app instala un formateador autorizado (una tarea de Windows) que formatea como administrador sin preguntar, desde el PC o desde el celular. Solo acepta pendrives USB, nunca el disco del sistema.
- Si aún no hay permiso de administrador, desde el celular un pendrive que ya está en exFAT se vacía (borra todos los juegos y deja las carpetas de OPL) en vez de quedarse esperando.
- La primera vez la app activa sola el modo administrador (Windows pide permiso una única vez) y se reabre como administrador.
- Actualización 100% automática: revisa al abrir y cada 30 minutos, descarga, espera a que no haya copias ni formateos y se reinicia sola. Sin botones ni preguntas.
- El link del túnel de Cloudflare ya no cambia con las actualizaciones (el túnel sigue andando mientras la app se reinicia) y si se cae se reconecta solo.
- El celular no pide la clave de nuevo después de una actualización.

## 1.20.2
- Cuando pasas juegos desde el celular, la ventana del PC también muestra la copia: la lista, el progreso en vivo, el botón Cancelar y el resultado al terminar. El espacio del pendrive se actualiza solo.
- No se pueden lanzar dos copias a la vez (una desde el PC y otra desde el celular).

## 1.20.1
- Con "Abrir siempre como administrador" activo, la app se vuelve a abrir sola como administrador si partió normal (después de actualizarse, desde el menú Inicio o al prender el PC). Así formatear desde el celular no pide permiso en Windows.
- Las actualizaciones reinician la app como administrador cuando esa opción está activa.
- Si la app no está como administrador, formatear desde el celular avisa qué hacer en vez de quedarse esperando el permiso.

## 1.20.0
- Control desde el celular: la app levanta su propia página web con clave (⚙ → Control desde el celular). Desde el teléfono se ven los juegos con carátula, se buscan y marcan, se pega la lista del cliente, se elige el pendrive, se formatea, se pasan los juegos con el progreso en vivo y se copia el resumen para WhatsApp. El pedido queda guardado en el PC.
- Acceso desde cualquier lugar con el túnel gratis de Cloudflare (sin abrir puertos del router), o desde la misma WiFi.
- Mientras el control esté activo el PC no se suspende. Opción para que la app parta sola al prender el PC.
- Seguridad: clave guardada cifrada, bloqueo de 10 min tras 5 intentos fallidos, sesiones de 7 días.

## 1.19.0
- Opción "Abrir siempre como administrador" en ⚙: crea una tarea de Windows con privilegios altos y cambia el acceso directo del escritorio para que abra la app como administrador sin preguntar. Windows pide permiso una sola vez.
- Con la app como administrador, formatear un pendrive ya no muestra el aviso de Windows.

## 1.18.0
- La app se adapta al tamaño de la ventana: la barra de arriba y las herramientas se acomodan, en ventanas medianas se oculta la columna del ID y en ventanas chicas el panel del pendrive pasa abajo de la lista. Las ventanas de Catálogo, Lista del cliente, Ranking y Cola también se ajustan.
- La ventana se puede achicar hasta 640x480.

## 1.17.0
- Espacio y tamaños como los muestra Windows (1 GB = 1024³ bytes): un pendrive de 64 GB aparece con ~57,6 GB, igual que en el Explorador.
- Marcar juegos que no funcionan bien (clic derecho): etiqueta ⚠, aviso si los marcas para pasar, salen en el filtro "Con problemas" y no aparecen en el catálogo.
- Cola de pendrives: agregar pedidos a la cola, ponerles cliente y pendrive de destino, y copiarlos uno tras otro con varios pendrives conectados. Cada pedido terminado queda guardado en Pedidos.

## 1.16.0
- Mientras se copian los juegos ya se puede copiar el resumen para WhatsApp con la lista que va al pendrive, para que el cliente la confirme antes de que termine. Al terminar el resumen se ajusta a lo que de verdad se copió.

## 1.15.0
- Botón "✓ Marcados (N)" para ver solo los juegos marcados (otro clic vuelve a la lista completa). También en el filtro: "Solo marcados".

## 1.14.0
- Mods, ports y emuladores que comparten el ID de otro juego (SNES/Mario Kart, Winning Eleven con mods): la carátula propia queda solo para ese archivo, en la app y en el catálogo.
- Ya no se marcan como "Repetido en el PC" ni como "En el pendrive" por compartir el ID: se comparan también tamaño y nombre.
- El catálogo muestra cada mod por separado.

## 1.13.0
- Carátulas en el tamaño de OPL (140x200 JPG) al pasarlas al pendrive: las de 512x736 usaban ~1 MB de RAM cada una en la PS2.
- Las carátulas grandes que ya estaban en el pendrive se achican solas al conectarlo.

## 1.12.0
- Pack regalo PS1 desde una carpeta: eliges la carpeta y todos los juegos que tenga aparecen solos en el pack (y en la biblioteca con 🎁).

## 1.11.0
- PS1 con POPStarter: detecta juegos BIN/CUE de PS1, los convierte a VCD con el CUE2POPS del kit del usuario (une pistas separadas), crea el lanzador XX.*.ELF, la entrada en conf_apps.cfg y la carátula.
- Kit de POPStarter configurable en ⚙ (POPS_IOX.PAK, POPSTARTER.ELF, CUE2POPS y carátulas/nombres de PS1). Los archivos del kit nunca se suben al repositorio.
- PS2 en BIN/CUE: se convierte a ISO automáticamente al pasarlo.
- Pack regalo PS1: armarlo con click derecho o con los 20 recomendados, y marcarlo para pasar de una vez.
- Filtros "Solo PS2" / "Solo PS1", etiqueta PS1, PS1 opcional en el catálogo y sección "De regalo" en el resumen para WhatsApp.
- Borrar un PS1 del pendrive también quita su lanzador, su entrada en OPL y su carátula.

## 1.10.0
- Carátulas propias: click derecho sobre un juego → desde archivo, pegar imagen copiada o buscar en Google. También se puede arrastrar una imagen encima del juego.
- La carátula propia se usa en la app, en el catálogo y al pasar el juego al pendrive (si el juego ya está en el pendrive, se actualiza al tiro).
- Opción para volver a la carátula original.

## 1.9.1
- Botón "🖼️ Catálogo" también arriba, junto a ⚙; el panel derecho ahora hace scroll en pantallas chicas.

## 1.9.0
- Catálogo en imagen para Facebook/WhatsApp: carátulas en grilla, título, subtítulo, contacto, 4 colores, marca 🔥 de los más pedidos, varias imágenes si son muchos juegos.
- Copiar la imagen al portapapeles (Ctrl+V en WhatsApp) o guardarla en PNG.
- Las carátulas quedan guardadas en el PC para no bajarlas de nuevo.

## 1.8.0
- Ranking "🔥 Más pedidos": cada juego que pasas a un pendrive suma; los pedidos recientes pesan más (vida media de 60 días), así se actualiza solo.
- Filtro y orden "Más pedidos" en la biblioteca, etiqueta 🔥 Top 1–10 y botón para marcar los N más pedidos de una vez.
- "Te piden y no tienes": juegos de las listas de clientes que no están en tu PC, ordenados por cuántas veces los piden.

## 1.7.0
- Pedidos: al terminar de pasar juegos puedes poner cliente y precio, copiar un resumen listo para WhatsApp y guardar el pedido.
- Historial de pedidos con buscador, ventas del mes, "volver a marcar" los juegos de un pedido y exportación a Excel (CSV).
- "Copiar lista" del pendrive para mandarla al cliente.
- Marca los juegos repetidos en el PC y limpia restos de copias cortadas (.part) en el pendrive.

## 1.6.0
- "Lista del cliente": pegar el mensaje, subir un .txt o arrastrarlo, y la app busca cada juego en la biblioteca (tolera faltas de ortografía, abreviaturas como gow/pes/nfs/mgs y números romanos). Cada fila se puede corregir antes de marcar.
- Fotos de listas: lee el texto con el OCR de Windows y sugiere los juegos marcados con círculo, punto o tick.
- Botón para copiar los juegos que no tienes y responderle al cliente.
- Formatear ya no pide escribir BORRAR.

## 1.5.0
- Formatear pendrive nuevo para PS2 desde la app (diskpart: clean, MBR, partición primaria, exFAT con nombre a elección y carpetas OPL). Solo muestra discos USB, nunca el del sistema, y pide escribir BORRAR para confirmar.

## 1.4.0
- Carátulas en la lista de juegos y nueva vista en cuadrícula (☰ / ▦).
- Ícono propio, notificaciones, miniaturas en la lista del pendrive.
- Actualizador nuevo: las versiones se guardan en %APPDATA% y se verifican con sha256; ya no usa scripts .cmd ni modifica archivos del programa. Si una actualización falla al cargar, vuelve sola a la versión original.
- Opción "Volver a la versión original" en Configuración.
- El .exe ahora trae ícono, editor, versión y descripción.

## 1.3.0
- Detección automática de pendrives (muestra formato y espacio libre); si el guardado no está, busca uno con OPL.
- Verificación de tamaño al terminar cada copia; mensajes claros si se llena el pendrive o hay error de lectura.
- Tiempo restante estimado, progreso en la barra de tareas y aviso cuando termina.
- Evita que el PC se suspenda durante la copia y pide confirmación si cierras la app copiando.
- Registro de errores (Configuración → Abrir registro de errores).
- Orden por nombre o tamaño, Ctrl+F para buscar, Esc para limpiar.
- Solo se abre una ventana a la vez; respaldo automático antes de cada actualización.

## 1.2.0
- Actualizaciones automáticas desde GitHub.

## 1.1.0
- Crea las carpetas de OPL en el pendrive automáticamente.
