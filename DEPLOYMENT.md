# Despliegue y operación

DocDrop debe ejecutarse como **una sola instancia** detrás de un proxy TLS. La reserva de cuota, la serialización del contador de descargas, los límites de frecuencia y el estado de reanudación de transferencias son locales al proceso; varias réplicas compartiendo el mismo volumen romperían esas garantías. El proxy debe reemplazar (no anexar) `X-Forwarded-For`.

## Docker Compose

1. Copia `.env.example` a `.env`, genera `DOCDROP_SESSION_SECRET` con `openssl rand -hex 32` (mínimo 32 bytes; con menos, el arranque falla cerrado) y configura OIDC con URLs HTTPS públicas — basta `DOCDROP_OIDC_ISSUER`, porque el resto de endpoints se leen del discovery del proveedor. Añade `DOCDROP_ENROLL_URL` con el flujo de alta de tu proveedor: es el botón «Request an account» de la portada y sin ella no aparece — que es lo correcto si tu proveedor no tiene alta autoservicio.
2. Ejecuta `docker compose up -d` para la imagen publicada. Para construir desde el checkout, habilita `build: .` en el compose y utiliza una etiqueta local antes de `up -d --build`.
3. Publica únicamente el proxy HTTPS; Compose enlaza la aplicación a `127.0.0.1:3010`. El propio `compose.yaml` trae comentado el servicio de túnel que permite quitar el bloque `ports:` entero.

Desde la 3.0.0 la imagen **no lleva Node**: es un binario de Go con la interfaz embebida, corre como uid 1001 y pesa unos 26 MB. El arranque es el propio binario; si venías de una versión anterior con `command: [... exec node start.js]`, hay que cambiarlo por `exec docdrop`.

El contenedor corre sin root y con un volumen persistente en `/data`. Los límites predeterminados son 10 GiB por fichero y 20 GiB en total (`DOCDROP_MAX_FILE_BYTES`, `DOCDROP_MAX_TOTAL_BYTES`); la tabla completa de variables está en el README. HTTPS no es opcional en la práctica: el cifrado en el navegador, el service worker de la descarga en flujo y la verificación de integridad de trozos usan APIs que solo existen en contextos seguros.

## Datos, copias y recuperación

**No hagas copias de seguridad de `/data`.** Los ficheros prometen caducar y autodestruirse, y una copia que sobreviva a la caducidad convierte la promesa en decoración. Desde la 2.0.0 la política falla a salvo dos veces: lo subido nuevo es un criptograma cuya llave viaja en el fragmento del enlace y nunca llega al servidor, así que una copia sin llaves es ilegible — pero los metadatos y los ficheros de antes del cifrado sí serían legibles, y la razón de fondo (la caducidad) no cambia.

El directorio de datos también contiene las fichas locales de usuario y los enlaces de invitado. El servidor barre cada hora ficheros caducados, agotados y subidas abandonadas; una descarga agotada deja una lápida siete días para poder responder «max downloads reached» en vez de un 404 ambiguo. Supervisa espacio libre, reinicios del servicio y fallos de la limpieza — y avisa antes de que el sistema de ficheros del volumen se acerque al lleno, porque la cuota acota lo almacenado pero no protege al resto del disco.

Evita logs de URL completos y no añadas analítica de terceros: la llave nunca llega en la petición (los navegadores no envían el fragmento), pero los ids de descarga son capacidades de 72 bits y un log que los recoja es una lista de puertas.

### Espacio disponible

Cada subida por bloques reserva su tamaño completo. Si queda incompleta, la sesión caduca a las 24 horas y la reserva se libera en el siguiente barrido. Las subidas directas con longitud desconocida apartan hasta el máximo permitido mientras llega el cuerpo. La biblioteca separa ambos importes del resto de datos.

En Linux y macOS se consulta el espacio libre para el proceso, se descuentan los bytes aún pendientes de asignación y se guarda como margen el 1 % de la cuota con un máximo de 64 MiB. Si la medición falla, se rechazan nuevas reservas hasta recuperar la lectura. Otros sistemas conservan el límite lógico. El cálculo es preventivo. Otros procesos pueden ocupar el volumen después de admitir una subida.

Si el panel informa de un límite físico, revisa el espacio libre del volumen y las reservas activas. Usa la acción de descarte de la cuenta para liberar una subida abandonada. El barrido general respeta los flujos directos, las sesiones y las fichas ilegibles. Una ficha dañada requiere revisión antes de retirar datos.

## Lo que se le exige al proxy de delante

- **`X-Forwarded-For` debe llegar con la dirección real al final.** El límite de
  peticiones toma el último valor, no el primero, y eso es deliberado: el primero lo
  escribe quien llama. `X-Real-Ip` no se usa a propósito — verificado en vivo que el
  túnel lo deja pasar intacto, así que quien llama podría inventarse una por petición.
  **Expuesta sin proxy, la limitación sí se esquiva**: de ahí que la aplicación deba
  escuchar solo en loopback o en la red interna de contenedores.
- **`Host` debe traer el nombre público.** La reconstrucción de origen lo usa a él y
  no a `X-Forwarded-Host`, porque esa segunda **el túnel de Cloudflare no la
  reemplaza** — verificado en vivo. Si el proxy reescribe `Host` con un nombre
  interno, hay que poner `DOCDROP_PUBLIC_HOST`.
- **Sin topes de cuerpo por petición que rompan los trozos**: la subida troceada envía
  partes de 32 MiB (`DOCDROP_CHUNK_BYTES`); el tope del borde debe quedar por encima.

## Identidad y rotación

Las sesiones firmadas duran 12 horas por defecto (máximo 24). Con `DOCDROP_OIDC_REQUIRED_GROUP`, el alta de sesión por OIDC exige además que el access token firmado con ES256 contenga ese grupo (verificado contra las JWKS del proveedor). El proveedor puede cerrarlas antes con su aviso de cierre de sesión (back-channel), que anota a esa persona en `revocaciones.json` y hace que sus cookies dejen de valer en la siguiente petición; sin aviso, el tope es la caducidad de la cookie. Borrar la cuenta en el proveedor no basta por sí solo, pero borrar su ficha del almacén sí: la sesión busca al usuario en disco en cada petición. Rota `DOCDROP_SESSION_SECRET` para invalidar todas a la vez. Guarda los secretos OIDC fuera de la imagen y restringe la lectura del fichero `.env`.

## Actualizaciones con transferencias en curso

Desde la versión 3.6.1 la imagen incluye un control local. `DOCDROP_DRAIN_DIR` señala un directorio nuevo y privado dentro de un sistema de archivos temporal escribible (por defecto `/tmp/docdrop-drain`). El compose ya proporciona ese espacio. Si lanzas el binario directamente, define la misma variable para el servidor y el cliente. Con la variable vacía se desactiva el control. El socket no necesita puerto, no se publica por HTTP y no escribe en el volumen de datos.

1. Ejecuta `docker exec docdrop docdrop drain inspect`. Si `ocupado` es verdadero, deja la instancia atendiendo y aplaza el relevo. La consulta devuelve sólo el identificador del proceso y tres indicadores. No inicia un cierre.
2. Prepara el reemplazo sin arrancarlo y genera un turno fresco con `openssl rand -hex 16`. Ejecuta `docker exec docdrop docdrop drain begin "$turno"` y conserva la `instancia` de la respuesta. Mientras quede trabajo, el proceso sigue aceptando peticiones, incluidos los trozos siguientes.
3. Repite `docker exec docdrop docdrop drain status "$turno"` cada tres segundos. Para la instancia sólo si responde con la misma `instancia`, `listo` y `cerrado` verdaderos y `ocupado` falso. Tras dejar un margen corto al proxy, vuelve a comprobarlo justo antes de parar. Si una consulta falla, cambia el proceso o se agota el plazo, cancela el relevo y ejecuta `docker exec docdrop docdrop drain resume "$turno"`. Si desaparece el controlador, el cierre caduca a los 90 segundos de la última confirmación. Una consulta `inspect` no prolonga el cierre.
4. Detén el proceso anterior y arranca el nuevo sobre el mismo almacén con un solo escritor. En una vuelta a 3.6.0 o anterior, deja las siguientes promociones en pausa hasta volver a disponer de un proceso con este control.

Se esperan las subidas, verificaciones de trozos, descargas por rango o completas, vistas previas y ZIP, con 15 segundos de margen para reintentos al terminar de transferir bytes. También se espera entre trozos mientras exista `session.json`, hasta completar, cancelar o retirar la sesión en el barrido horario tras sus 24 horas de vida. No hay que borrar estos marcadores para actualizar. Una vez cerrado, los intentos nuevos reciben 503 y `Retry-After` antes de reservar una descarga o escribir datos. La portada, la información de los enlaces y `/healthz` siguen disponibles en ese intervalo.

## Parada directa y recuperación

En Linux y macOS, el binario mantiene un bloqueo exclusivo sobre el directorio privado de control y registra la identidad del socket en `.docdrop-socket`. Al arrancar tras un cierre abrupto recupera únicamente su propio socket inactivo verificado. Un directorio desconocido, un socket ajeno o un bloqueo ocupado detienen el arranque. Comprueba qué proceso está vivo antes de intervenir y utiliza un directorio temporal nuevo si hace falta. Conserva el volumen de datos intacto.

Al recibir la señal de parada el servicio **cierra la admisión**, deja un margen corto a lo que esté a punto de terminar y después **corta** las transferencias en curso de forma controlada. No las espera, y no puede: una subida de varios gigas dura horas y ninguna ventana de parada razonable la cubre.

Una subida troceada conserva su reserva y sus bloques confirmados. El bloque cortado queda pendiente y al reanudar se comprueban los anteriores. Una subida directa interrumpida debe repetirse y al cerrarse libera la reserva en memoria. Los directorios huérfanos se retiran en el barrido una vez transcurrida una hora. Una descarga cortada libera la plaza sin incrementar el contador y puede continuar por rango mientras el enlace sea válido.

El presupuesto total es de 8 segundos (`DOCDROP_SHUTDOWN_MS`) y cabe dentro de los 10 que concede Docker por defecto. Si se alarga `stop_grace_period`, hay que alargar también esa variable; al revés, acortar el margen del contenedor sin acortar el presupuesto deja al servicio sin tiempo de soltar lo que tiene puesto.

## Antes de actualizar

```bash
npm ci
npm run lint && npx tsc --noEmit && npx vitest run
go vet ./cmd/... ./internal/... && go test -race ./cmd/... ./internal/...
npm run build:web && go build -o docdrop ./cmd/docdrop
DOCDROP_TEST_LAUNCH=./docdrop DOCDROP_TEST_BUILD_STAMP=./docdrop ./scripts/run-suites.sh
DOCDROP_TEST_LAUNCH=./docdrop bash scripts/test-backchannel.sh
DOCDROP_TEST_LAUNCH=./docdrop npm run test:navegador
npm run test:compatibilidad          # contra el digest exacto de vuelta atrás
```

No despliegues si algo falla. El modelo de amenaza completo y sus verificaciones están en [docs/SECURITY-AUDIT.md](docs/SECURITY-AUDIT.md).

## Publicación verificable

`docker.yml` llama a `ci.yml` como workflow reutilizable en el **mismo tag y
commit**. No consulta un verde anterior de main. Un tag estable `vX.Y.Z` debe
coincidir con la versión de `package.json`. PR, main y ejecuciones manuales no
publican imágenes; sus artefactos de CI sirven para revisión.

El flujo de imagen construye de forma nativa un layout OCI para `linux/amd64` (`ubuntu-24.04`) y otro para `linux/arm64` (`ubuntu-24.04-arm`) con procedencia BuildKit y SBOM, y los une en un único índice multi-arquitectura mediante `scripts/oci-release.py merge`. `scripts/oci-release.py` verifica el digest del índice y los bytes de cada manifest, configuración, capa y attestation. Skopeo carga el runtime del índice en su runner nativo y se comprueba su image ID antes de ejecutar las suites HTTP y de cierre de sesión (además del recorrido de navegador y las dos parejas de persistencia en `linux/amd64`: Node 2.3.1 → candidata → Node 2.3.1 y Go 3.1.0 → candidata → Go 3.1.0). Cada ensayo usa un almacén temporal y un escritor por turno, sin restaurar datos. Trivy conserva el gate HIGH/CRITICAL con arreglo disponible y escanea ambos layouts **antes de cualquier escritura en GHCR**.

El layout se transfiere como artefacto (retención un día) y se vuelve a verificar
en otro job también en los PR. El publicador necesita el CI completo verde y
permisos separados; no construye nada. Copia todos los manifests con
`--all --preserve-digests` a un tag candidato único, firma ese digest con OIDC
y verifica repositorio, workflow, commit, ref y runner de GitHub antes de copiar
los mismos bytes a versión, major.minor, major y latest. Nunca sobrescribe una
versión estable que ya tenga otro digest. Un fallo de promoción parcial deja
el run en rojo: ningún consumidor debe desplegarla aunque exista un tag.
Diagnosticar y publicar una nueva versión, sin re-etiquetar el digest antiguo.

La firma prueba origen; la **conclusión success del run exacto** prueba que ese
flujo completó sus gates. La verificación de una imagen requiere ambos controles, además de la revisión de origen y el contrato de almacenamiento. Ensaya Compose con datos sintéticos y volúmenes aislados antes de actualizar.

## Vuelta atrás

El retorno histórico es la imagen publicada de Node **2.3.1**, fijada por digest:

`ghcr.io/ulzuhan/docdrop:2.3.1@sha256:525ef454305d7455c774d4463d11feb029ba8091ef4b83508a7b4002c19f0f67`.

Su código y `Dockerfile.node` ya no están en la rama activa; no son necesarios para usar esa imagen. Se para el servicio, se vuelve al digest y al comando anteriores **sobre el árbol de datos actual**, y se arranca. `scripts/test-compatibilidad.sh` comprueba exactamente ese camino —Node publicado → Go → el mismo Node, por turnos, sin escritores simultáneos— y verifica que lo que Go agotó sigue agotado y lo caducado sigue caducado.

**Restaurar una copia no es una vuelta atrás.** Perdería lo subido después y, peor, resucitaría ficheros que alguien ya retiró y contadores ya gastados: en un servicio cuyo producto es «esto se borra solo», eso es peor que el fallo que se intentaba arreglar. Si el estado estuviera corrupto, se aísla y se decide la recuperación explícitamente.

La pareja del piloto Go usa el digest exacto 3.1.0:
`ghcr.io/ulzuhan/docdrop@sha256:3d6842182751552f24668cf280c0e553bf3b8cd9d798588cdac88906f6c22378`.
`scripts/test-rollback-imagen.sh` reutiliza las aserciones existentes sobre el
runtime cargado del OCI, conservando también el ensayo histórico Node. El label
`io.kaicorp.docdrop.store-contract=go-json-v1` sólo tiene sentido junto al run
verde y `io.kaicorp.docdrop.rollback-image` con esa pareja. Cambiar el formato,
la configuración o la imagen anterior exige revisar y ensayar la nueva pareja
en ambos repos antes de habilitar una operación. No hay migración automática.

## Estado del repositorio

La limpieza del 08-09-2026 retira el backend Node y deja React/Vite + Go como
única implementación mantenida. No modifica el formato de datos ni publica o
despliega por sí misma. Véase [registro de limpieza](docs/CLEANUP-2026-09-08.md).

## Release automática semanal

El primer intento programado indica en el resumen la demora aproximada
respecto al lunes a las 14:17 UTC. Antes de repetir una ejecución compara
la hora de creación del evento con la hora de inicio del trabajo.

Solo `release` puede abrir una PR. Con una política `manual` válida y un
motivo en `release/deploy.json`, un cambio de imagen devuelve `manual` y
explica la revisión pendiente. `skip` indica por qué se omite la entrega.
Ninguno de estos resultados solicita un token de escritura. Un ensayo
explícito comprueba el acceso de lectura. Una política inválida o un
control fallido siguen dando error. Antes de etiquetar se comprueba la
política del commit de la versión y de la punta de `main` descargada.

`release-auto.yml` mira qué ha entrado en `main` desde
el último tag. Hay release si se cumple todo esto:

- cada commit es una actualización que Renovate mergeó solo tras el CI
  obligatorio, o un PR que solo toca ficheros que no llegan a la imagen;
- alguno cambia algo más que `.github/` y esos ficheros;
- ninguno toca `release/` ni la persistencia (`internal/store/` e `internal/uploads/`);
- `release/deploy.json` dice `auto` y el CI de `main` está en verde.

En ese caso, la App `kaicorp-release` abre «Preparar vX.Y.Z» con el parche
siguiente (`package.json` y `package-lock.json` y `CHANGELOG.md`) y lo deja en auto-merge. Cuando el CI de
`main` termina en verde sobre ese commit, la App crea el tag y `docker.yml` lo publica
como cualquier release. El CD de KaiCorp lo despliega solo, porque es un parche.

Los ficheros que no llegan a la imagen (`OUTSIDE_IMAGE`, en
`scripts/release-auto.py`) son los que no pueden cambiar ni los bytes ni las
etiquetas de lo que se publica:

- `renovate.json` y la propia release automática: su workflow,
  `scripts/release-auto.py`, sus pruebas y este documento;
- las pruebas que solo corren en los jobs `checks` y `go` de `ci.yml`: `**/*_test.go` y
  `scripts/tests/`;
- la documentación: `README.md` y `docs/`.

`ci.yml` no está en la lista, porque `docker.yml` lo llama para construir la
imagen. Tampoco están las suites que el job de imagen ejecuta junto al build
(`run-suites.sh`, `test-*.sh` y sus ayudantes).

Una prueba puede decidir **si** se publica (el CI de `main` tiene que estar en
verde), nunca **qué** se publica. Lo vigilan dos pruebas:

- **La de la etapa final del `Dockerfile`:** comprueba fichero a fichero que
  ninguno llega a ella. `go build` nunca compila un `_test.go`, y otra prueba
  comprueba que ningún `go:embed` los recoja.
- **La de la ruta de build:** recorre lo que ejecutan `docker.yml`, los jobs de
  `ci.yml` que construyen y la acción `verified-oci`, y falla si algo de ello está
  en la lista. Los jobs que solo prueban quedan fuera del recorrido, y la prueba
  comprueba que no pasan nada a los que construyen: ni artefactos ni salidas.

Un PR humano que solo toca `OUTSIDE_IMAGE` no frena la release. Cualquier otro
commit humano, también un PR de Renovate mergeado a mano o un commit sin PR, para
la release automática hasta el siguiente tag: esa release la prepara una persona.
El job queda en verde y dice por qué. Sale en rojo, y GitHub avisa, cuando el CI
de `main` está en rojo, hay una versión preparada sin tag, sigue abierto un PR de
release o un cambio toca `release/` o la persistencia.

Una ejecución a mano (`workflow_dispatch`) es un ensayo salvo que se desmarque
`dry_run`: decide, prueba el token de la App y no abre nada. La clave de la App
vive en el entorno `release`, que solo admite `main`. Para parar las releases
automáticas, `gh workflow disable release-auto.yml` y cerrar el PR de release si
hay uno abierto.
