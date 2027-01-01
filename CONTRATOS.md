# Contratos de DocDrop

Contrato de la implementación activa en Go **y de la vuelta atrás sobre los
mismos datos**. Referencia histórica:
la versión 2.3.1, imagen
`ghcr.io/ulzuhan/docdrop:2.3.1@sha256:525ef454305d7455c774d4463d11feb029ba8091ef4b83508a7b4002c19f0f67`.

Las suites `acceso`, `ficheros`, `upload`, `e2ee` y `backchannel` apuntan por
defecto a `./docdrop`. `DOCDROP_TEST_LAUNCH` permite usar la imagen final sin
cambiar aserciones. La compatibilidad con Node se verifica aparte contra su
digest publicado; ya no se mantiene un backend Node en la rama activa.

## 1. El árbol de datos

```text
<DATA>/<id>/file            contenido (bulto cifrado si es de punta a punta)
<DATA>/<id>/meta.json       ficha del fichero
<DATA>/<id>/library.json    origen y favorito del propietario, opcional
<DATA>/bundles/<prefijo>.json    grupo de enlaces, referencias sin contenido
<DATA>/<id>/session.json    subida troceada en curso
<DATA>/<id>/parts/<n>       marcador vacío del trozo n
<DATA>/users/<sha256(sub)>.json
<DATA>/guests/<token>.json
<DATA>/revocaciones.json
```

- `id`: 9 bytes aleatorios en hexadecimal (18 caracteres). Se acepta
  `^[0-9a-f]{12,64}$`. Token de invitado: 16 bytes (32 caracteres).
- **Fechas en milisegundos Unix**, no en segundos.
- Escritura atómica (temporal + `rename`) para `meta.json` y
  `revocaciones.json`; esta última con permisos `0600`.
- `users` y `guests` no casan con el formato de id, y por eso los recorridos del
  almacén los ignoran. No se crean directorios nuevos con nombre hexadecimal.

### Biblioteca y grupos

`library.json` se escribe con permisos 0600 mediante un fichero temporal y
`rename`. Guarda `origin` (`sent` o `received`), `favorite` y, cuando procede,
`requestId`, los primeros 128 bits del SHA-256 de `docdrop:request:` y el token
de invitado. La ficha privada omite los campos ausentes. Las entradas anteriores
se conservan sin deducir su origen a partir de una etiqueta.

`bundles` queda fuera del recorrido de identificadores. Cada JSON 0600 contiene
el propietario, el enlace de grupo, fechas e identificadores con secretos
independientes. Un prefijo de 128 bits identifica el grupo en disco. Otros
128 bits permiten ver la lista. El alias de cada miembro es `x`, el prefijo y
un secreto propio de 128 bits en hexadecimal. Cada consulta de un alias
comprueba el grupo, su vigencia y el propietario del fichero. La descarga y
el ZIP usan el contador original una sola vez por identificador distinto.
El barrido retira los grupos caducados. La versión 3.5.0 ignora estos datos,
sin migrar ficheros ni recuperar usos consumidos.

### `meta.json`

| Campo | Tipo | Presencia |
|---|---|---|
| `id`, `originalName`, `mimeType` | string | siempre |
| `size`, `uploadedAt`, `expiresAt` | número | siempre |
| `downloadCount`, `maxDownloads` | número | **siempre, aunque valgan 0** |
| `uploadedBy` | string | sólo si hay etiqueta |
| `owner` | `user:<id>` | sólo si tiene dueño |
| `encrypted` | `true` | sólo si es un bulto cifrado; nunca `false` |
| `burnedAt`, `burnedReason` | número / `expired`\|`exhausted` | sólo en lápidas |

Los contadores no llevan `omitempty` **y no se les puede poner**: Node hace
`fresh.downloadCount++` sin comprobar nada, así que un campo ausente da `NaN`,
se escribe como `null`, y a partir de ahí `maxDownloads` deja de tener efecto.
Hay regresión en los dos sentidos.

### `session.json`

`id`, `originalName`, `size`, `mimeType`, `ttlHours`, `maxDownloads`,
`chunkSize`, `totalParts`, `createdAt`, `sessionExpiresAt` siempre;
`uploadedBy`, `owner` (`user:<id>` o `guest:<token>`) y `encrypted` opcionales.
El blob se preasigna al tamaño final y cada trozo se escribe en su
desplazamiento.

## 2. Rutas y códigos

| Ruta | Método | Acceso | Respuestas |
|---|---|---|---|
| `/api/upload` | POST | sesión o invitado | 200, 400 (sin cuerpo / sin `x-filename` / mal codificado / fichero vacío), 403 (origen), 401, 413, 429, 507 |
| `/api/upload/init` | POST | sesión o invitado | 200, 400 (JSON inválido, sin `filename`, `size` no entero positivo), 401, 413, 429, 507 |
| `/api/upload/{id}` | GET | dueño de la subida | 200, 404 (ajeno o inexistente), 410 (caducada), 401 |
| `/api/upload/{id}` | DELETE | dueño de la subida | 200, 400 (progreso inválido), 401, 404, 409 (subida activa o modificada) |
| `/api/upload/{id}/part/{n}` | PUT | dueño de la subida | 200 (también `alreadyReceived`), 400 (índice, cuerpo vacío, trozo corto), 404, 410, 413, 422 (hash), 429 |
| `/api/upload/{id}/complete` | POST | dueño de la subida | 200, 403 (origen), 404, 409 (`missing`), 410 |
| `/api/download/{id}` | GET | público | 200, 206, 404, 410, 416, 429 |
| `/api/info/{id}` | GET | público | 200, 404, 410 (`reason`), 429 |
| `/api/preview/{id}` | GET | público | 200, 404, 410, 415, 422, 429 |
| `/api/zip` | GET | público | 200, 400, 410, 429 |
| `/api/files` | GET | sesión | 200, 401 |
| `/api/library` | GET | sesión | 200, 304, 401 |
| `/api/files/{id}/favorite` | PUT | dueño | 200, 400, 401, 403, 404 |
| `/api/files/{id}/policy` | PUT | dueño | 200, 400, 401, 403, 404, 409 |
| `/api/files/{id}` | DELETE | dueño | 200, 401, 403, 404 |
| `/api/bundles` | GET/POST | sesión | 200 / 201, 400, 401, 403, 404, 409, 429 |
| `/api/bundles/{key}` | DELETE | dueño | 200, 401, 403, 404 |
| `/api/s/{key}` | GET | enlace de grupo | 200, 404, 429 |
| `/api/cleanup` | POST | sesión | 200, 401, 403 |
| `/api/guest-links` | GET/POST | sesión | 200 / 201, 400, 401, 403, 429 |
| `/api/guest-links/{token}` | DELETE | emisor | 200, 401, 403, 404 |
| `/api/guest/{token}` | GET | público | 200, 404, 429 |
| `/api/auth/login` | GET | público | 302, 503 |
| `/api/auth/callback` | GET | público | 302 (relativo) |
| `/api/auth/logout` | POST | pública, con cookie | 200 (`next`), 403 |
| `/api/auth/backchannel-logout` | POST | proveedor | 200, 400, 404, 413, 503 |
| `/`, `/d/{id}`, `/s/{key}`, `/guest/{token}` | GET | páginas | 200 |
| `/share` | POST/GET | público | 303 `/?shared=error` / 307 `/` |
| `/robots.txt`, `/sitemap.xml`, `/manifest.webmanifest` | GET | público | 200 |

Un fichero, una subida o un enlace **ajeno** responde lo mismo que uno
inexistente: estos endpoints no deben servir para averiguar qué hay.

### Controles de la biblioteca

- `GET /api/library` devuelve `files`, `history`, `storage` y `pendingUploads`. Excluye los
  ficheros sin dueño o de otra cuenta. El historial conserva la vigencia de las
  lápidas existentes. El índice en memoria se invalida con las escrituras y
  sólo sirve para listar. La respuesta privada usa `ETag`, `If-None-Match`
  y la hora del servidor en `X-DocDrop-Now`. El panel envía la referencia
  `X-DocDrop-Account` para detectar cambios de cuenta entre pestañas. Una
  referencia válida nunca sustituye a la cookie.
- `pendingUploads` contiene sólo las sesiones de la cuenta autenticada. Cada fila
  indica `id`, `size`, `confirmedBytes`, `sessionExpiresAt`, `ttlHours`,
  `maxDownloads`, `encrypted` y `active`. Sólo se incluye `name` en claro para
  ficheros sin cifrar. `active` refleja el uso del candado al consultar y puede
  cambiar entre peticiones. Las invitaciones carecen de listado.
- El inicio y la consulta de subida informan de `sessionExpiresAt` en milisegundos.
  `GET /api/upload/{id}?verify=n` calcula el SHA-256 de la parte confirmada.
  El cliente compara las partes anteriores y los reenvíos con `alreadyReceived`.
  Un `DELETE` con `X-DocDrop-Confirmed-Bytes` sólo descarta si la sesión sigue
  disponible, sin operación en curso y con el progreso observado. El cliente
  conserva su clave en caso de conflicto. La forma antigua sin cabecera sigue
  admitida para los clientes anteriores. Una ficha publicada impide borrar el
  fichero mediante la ruta de subida.
- `favorite` recibe el booleano `favorite`. `policy` requiere los enteros
  `ifExpiresAt`, `ifMaxDownloads`, `ttlHours` y `maxDownloads`. Cero horas
  conserva la fecha. El límite de cero indica descargas ilimitadas. Una
  edición simultánea, una descarga en curso o un límite incompatible dan
  409. El máximo es 30 días desde la subida. Los enlaces recibidos o sin
  origen acreditado sólo admiten restricciones.
- `POST /api/bundles` recibe `ids` (de 2 a 32 distintos y disponibles) y
  `ttlHours` (1 a 720). Hay un máximo de 100 grupos vigentes por cuenta.
  El manifiesto público mantiene el orden con `null` para elementos que ya
  no se pueden abrir. El fragmento local conserva un campo por posición
  separado por puntos y vacío para archivos sin clave. La revocación cierra
  el grupo y sus alias sin tocar los enlaces originales. Los manifiestos
  omiten el identificador original, la cuenta y las etiquetas de subida.
- Las mutaciones de invitaciones, grupos y archivos comprueban el origen.
  Un token de invitado cerrado no autoriza subir con la cuenta de otra pestaña.

### Cabeceras

- Todas las respuestas: `X-Frame-Options: DENY`, `X-Content-Type-Options`,
  `Referrer-Policy: no-referrer`, `Permissions-Policy`,
  `Cross-Origin-Opener-Policy`, `Strict-Transport-Security` y la CSP con nonce
  por respuesta.
- Descargas: `Accept-Ranges`, `Cache-Control: no-store`,
  `Content-Disposition` (RFC 5987/6266), `Content-Range` en 206 y 416.
- `robots.txt` y `sitemap.xml` son **byte a byte** los de Node.

### Límites de peticiones

`download` 240/min · `info` 120/min · `preview` 60/min · `zip` 30/min · `upload` 30/h ·
`upload-init` 30/h · `upload-part` 5000/h · `guest-links` 30/h ·
`guest-check` 30/15 min · `bundle` 60/min. La creación de grupos se limita por cuenta a 60/h. Ventana deslizante; la clave es `acción:ip` y la IP es
el **último** elemento de `X-Forwarded-For`, o `direct` sin proxy.

### Validación, igual que en JavaScript

`Number(null)` es 0 y `Number(undefined)` es NaN, así que **subir sin cabecera
`x-ttl-hours` da 1 hora y llamar a `init` sin `ttlHours` da 24**. No es un
descuido del port: es lo que hace 2.3.1, y las suites lo comprueban. Igual con
`0x10` → 16, `1e2` → 100, `"abc"` → el valor por defecto.

## 3. Contabilidad

- Una descarga cuenta **al entregar el último byte**, no al pedirla.
- Una respuesta HTTP abierta ocupa plaza hasta liquidarse, incluso durante más
  de dos horas. Una plaza huérfana sin petición viva caduca a las dos horas.
  Si el tamaño del fichero difiere de la ficha se rechaza la descarga sin consumir plaza.
- Las continuaciones por rango son gratis sólo para un cliente que ya pagó una
  descarga completa (clave `id\0cliente`, TTL 1 h), apuntadas **después** de
  contabilizar.
- La vista previa (`?inline=1`, tipos seguros, SVG excluido) ni cuenta ni
  registra continuación.
- La cuota se reserva bajo candado, se transfiere fuera y se suelta siempre.
- Las plazas, las continuaciones y las reservas de subidas directas viven en
  memoria. Las subidas por bloques conservan su tamaño y sus marcadores en el
  volumen hasta completar, descartar o retirar la sesión caducada.
- En `storage`, `usedBytes` ya incluye `partialBytes` (sesiones por bloques).
  `reservedBytes` suma aparte las subidas directas, sin volver a contar lo
  escrito. `availableBytes` es el menor entre cuota restante y espacio físico
  disponible tras descontar los bytes prometidos pendientes de asignación y
  el margen. `diskLimited` advierte de un límite adicional del disco. No
  se expone el tamaño del volumen. La lectura puede reutilizar un recuento de
  hasta cinco segundos. Cada nueva reserva vuelve a medir bajo el candado.
  Se mantiene el contrato anterior de `/api/files`.

### Vistas previas de texto y ZIP

`GET /api/preview/{id}` comprueba la disponibilidad del enlace y devuelve JSON
con `Cache-Control: no-store`. Leer esta ruta no ocupa plaza, no incrementa el
contador ni habilita una continuación por rango.

- Para texto plano UTF-8 sin límite de descargas, `text` contiene hasta 32 KiB
  sin partir caracteres y `truncated` indica si queda contenido. Con límite,
  el lector sólo usa la copia local después de descargar.
- Para ZIP, `entries` contiene hasta 100 objetos con `name` y `size` en bytes sin
  comprimir. `total` cuenta los ficheros sin directorios. Sólo se consulta el
  índice en los últimos 512 KiB del ZIP y se admiten hasta 4096 entradas.
  No se extrae ningún fichero.
- La respuesta es 415 para adjuntos cifrados, texto con límite y tipos no
  admitidos. Un 422 indica que no se pudo leer una vista previa válida.
  La descarga del original sigue disponible mientras lo permita el enlace.

## 4. Identidad

- `docdrop_session` = `base64url(JSON{uid,iat,exp})` `.` `base64url(HMAC-SHA256)`.
  Con el mismo secreto vale en las dos implementaciones, en los dos sentidos.
- El id de la cookie se busca en disco: una cuenta borrada deja de funcionar en
  el acto.
- Cookie temporal de login `docdrop_oidc`, escapada como componente de URL.
- Revocación por `revocaciones.json`, podada a 25 h. Si no se puede escribir,
  **503**.
- Con `DOCDROP_OIDC_REQUIRED_GROUP`, el canje OIDC exige además que el access token ES256 contenga ese grupo (verificado contra JWKS).

## 5. Cifrado de punta a punta

`src/lib/e2ee.ts` es el único sitio donde hay cifrado, y vive en el navegador.
El servidor sólo lee el prefijo EN CLARO del bulto (magia `DDE1`, tamaño de
trozo, longitud de cabecera, tope 64 KiB) para devolver la cabecera cifrada en
`/api/info`. **No descifra nada y no ve ninguna clave.**

## 6. Diferencias intencionadas frente a 2.3.1

1. **`exp` obligatorio** en el `logout_token`. Antes se validaba sólo si venía y
   era numérico, así que un aviso sin `exp` se aceptaba.
2. **Un aviso con `sid` y sin `sub`** responde 400 diciendo que no se soporta,
   en vez de 200 sin haber revocado nada.
3. **`iat` no puede tener más de 5 minutos.** Es una restricción nueva, la misma
   que ya adoptó QR-Forge: acota el reenvío más allá de la caché de `jti`.
4. **El barrido de sesiones no borra una entrada que ya tiene ficha.** Antes,
   una limpieza fallida al completar dejaba la sesión puesta y el barrido
   retiraba el fichero entero 24 h después.
5. **`/api/zip` rechaza bultos cifrados** con 400 y un motivo. El panel ya los
   excluía de la selección; lo que quedaba abierto era la URL a mano, que
   empaquetaba ciphertext inservible y gastaba una descarga de cada uno.
6. **Healthcheck propio** (`/healthz`, `docdrop sonda`) en vez de
   `/api/info/<id>`, que pasa por el limitador y comparte cupo con el tráfico
   real.
7. **Cookies `Secure` por defecto**, con excepción explícita
   (`DOCDROP_INSECURE_COOKIES=1`). Node lo ataba a `NODE_ENV`, que en un binario
   no existe.
8. **El ZIP puede llevar `Content-Length`** cuando el archivo es pequeño y el
   servidor ya lo tiene entero en el búfer. Con archivos grandes —el caso real—
   sale en flujo y sin longitud, como en Node.
9. **`/healthz`** es una ruta nueva. No expone nada: responde `ok`.
10. **Una petición con sesión Y token de invitado vale por las dos.** En 2.3.1,
    `credencialDe` devolvía la de la sesión si la había y sólo miraba el
    invitado si no. Con eso, alguien con cuenta que abriera un enlace de
    invitado en el mismo navegador —el operador probando el suyo, o cualquiera
    con cuenta que reciba uno— abría la subida troceada como `guest:<token>`
    (ahí ganaba el invitado) y luego cada trozo se identificaba como `user:<id>`
    (ahí ganaba la sesión): no coincidían nunca y la subida moría con 404
    «Upload session not found». Reproducido en el navegador contra la imagen
    publicada 2.3.1. Ahora se comprueban **todas** las credenciales que trae la
    petición. Lo que la comprobación protege sigue protegido: con dos enlaces de
    invitado distintos, el segundo sigue sin poder tocar la subida del primero.

11. **Dos escrituras del mismo trozo se serializan.** Cada trozo se escribe en
    su posición dentro del fichero final, así que dos peticiones del mismo
    índice escriben en el mismo sitio. En 2.3.1 se entrelazaban, y lo peor no
    era el desorden: una petición RECHAZADA por checksum ya había dejado sus
    bytes puestos, la buena contestaba 200 y marcaba el trozo, y el fichero que
    alguien descargaba llevaba dentro los bytes de la rechazada, sin que nada
    fallara en ningún momento. Ahora cada índice va con su candado y se vuelve a
    mirar dentro de él: un reenvío que llega cuando el trozo ya está puesto y
    verificado contesta `alreadyReceived` **sin escribir**, traiga los bytes que
    traiga. Los trozos distintos siguen entrando en paralelo.
12. **Completar y cancelar toman la subida en exclusiva.** No pueden ejecutarse
    mientras se está escribiendo un trozo. Antes, un trozo en vuelo podía seguir
    escribiendo después de que `completar` hubiera leído el tamaño y escrito la
    ficha —fichero terminado con su enlace repartido y su ficha diciendo otro
    tamaño— y volvía a crear `parts/` dentro. Un `completar` repetido sobre una
    subida ya cerrada devuelve su ficha en vez de rehacerla; los que llegan
    cuando la sesión ya no está siguen recibiendo 404, como en Node.

    **Lo que esto cuesta**, dicho antes de que se note: cancelar espera al trozo
    que se esté escribiendo. En la práctica no se ve, porque el cliente aborta
    su propia petición al cancelar y el servidor deja de leer al instante; sólo
    se notaría si el cierre viniera de otro sitio distinto del que sube, y
    entonces la espera está acotada por un trozo (32 MiB por defecto).

    **El barrido decide dentro del candado, no antes.** Miraba la sesión, veía
    que estaba caducada y que no había ficha, y decidía borrar; el candado lo
    tomaba después, con la decisión ya hecha. En esa ventana cabía un
    `Completar`: cuando el barrido entraba, la subida ya era un fichero
    terminado con su enlace repartido, y lo borraba entero. Ahora se revalidan
    dentro del exclusivo las tres cosas que deciden —sesión, caducidad y ficha—
    y se toma el candado una sola vez. Lo que se mira fuera es sólo un vistazo
    para no bloquear por cada entrada del almacén: puede quedarse corto —una
    sesión que caduque justo después espera al barrido siguiente— pero no puede
    equivocarse al revés.
13. **El ZIP toma el tamaño del disco y comprueba que cuadra con la ficha.** Se
    armaba con el tamaño de la ficha y se copiaba acotado a él: un fichero más
    corto —truncado por un fallo de escritura o un disco lleno— terminaba en EOF
    sin error, el archivo se cerraba como bueno y **cada fichero contaba como
    descargado**. Quien lo abría se llevaba un fichero corto sin que nada se lo
    dijera. Ahora un fichero que no cuadra se queda fuera y suelta su plaza sin
    contar, y si se queda corto a mitad de envío el archivo **no se cierra**:
    sin su directorio central, quien lo recibe ve un archivo roto, que es la
    verdad.

Lo que **no** es una diferencia, aunque lo pareciera: el HTML de las páginas sale
con el mismo `Cache-Control: private, no-cache, no-store, max-age=0,
must-revalidate` que emite Node, y un id inválido en `/d/<id>` llega al cliente
tal cual —escapado por `html/template`— para que la página conteste lo mismo que
contestaba antes a quien copió mal un enlace.

## 7. Lo que se prueba, y dónde

| Comprobación | Dónde |
|---|---|
| Contratos HTTP, permisos, validación, cuotas | `scripts/run-suites.sh` (156 comprobaciones), contra las dos |
| Cierre de sesión por aviso firmado | `scripts/test-backchannel.sh`, contra las dos |
| Rangos, continuaciones, plazas, ZIP | `go test ./internal/httpapi` |
| Carreras entre peticiones: dos escrituras del mismo trozo, reenvío rechazado, completar y cancelar con un trozo en vuelo, cierres simultáneos | `go test -race ./internal/httpapi` (`carreras_test.go`) |
| Barrido: sesión realmente abandonada, fichero terminado con restos, y completar o cancelar mientras el barrido espera el candado | `go test -race ./internal/uploads` |
| ZIP con un fichero más corto que su ficha, y truncado a mitad de envío | `go test ./internal/httpapi` (`zip_test.go`) |
| Volumen escaso, reserva mixta, barrido de una subida larga, descarte condicional y reserva de descarga prolongada | `go test -race ./internal/store ./internal/uploads ./internal/httpapi` |
| Tamaño cifrado, recuperación local, aislamiento por cuenta y pausa durante el inicio | `npm run test:unit` |
| Almacén, cuota, lápidas, concurrencia | `go test ./internal/store` |
| Subidas troceadas y barrido | `go test ./internal/uploads` |
| Parada con transferencias en vuelo | `go test ./cmd/docdrop` |
| Biblioteca, favoritos, procedencia, límites, contadores y revocación tras reiniciar | `go test ./internal/store` (`library_test.go`) |
| Aislamiento de cuentas, acceso de invitados, caducidad y permisos de cada enlace de grupo | `go test ./internal/httpapi` (`library_test.go`) |
| Recorrido de navegador, invitados, enlaces de grupo, vistas previas y descarga descifrada en flujo | `scripts/test-navegador.sh` (101 comprobaciones), contra el binario y contra la imagen |
| Node 2.3.1 → Go → el mismo Node | `scripts/test-compatibilidad.sh` (55 comprobaciones) |
| Uso de memoria acotado | 1 GiB de ida y vuelta contra el binario: RSS 11,6 → 12,9 MB, SHA-256 idéntico, rango de 500 MB exacto |

## Capacidad y medición de transferencias

La respuesta de `drain inspect` por el socket de administración local puede
incluir `carga` con `activas`, `max_total_bytes` y `max_fichero_bytes`. Son
contadores y límites agregados. Se omiten nombres, identificadores y contenido.
Los lectores deben aceptar imágenes anteriores sin ese campo. La lectura no
reserva ni inicia un drenaje.

Ajusta `DOCDROP_MAX_TOTAL_BYTES` y `DOCDROP_MAX_FILE_BYTES` al presupuesto del
volumen y deja espacio para datos parciales, directorios, la base de datos y
copias previas. Las cuotas de objetos y el tamaño aparente de la carpeta miden
cosas distintas. Comprueba la ocupación antes de reducir la cuota.

Para medir el bucle de copia local con datos de prueba usa
`DOCDROP_ENSAYO_MIB=64 go test -count=1 -v -run '^TestMedirFlujo$' ./internal/httpapi`.
Ejecuta uno y tres flujos con y sin compresión simultánea. Mantén el mismo
almacenamiento y límite de memoria para comparar ejecuciones. La medida cubre
el bucle de lectura y escritura. Añade `DOCDROP_ENSAYO_HTTP=1` para subir y
descargar por HTTP en la interfaz local con un almacén temporal. Esta variante
incluye al cliente y la verificación de los bytes descargados mediante SHA-256.
Elige un `TMPDIR` en disco y deja espacio para al menos cuatro veces el tamaño
de la muestra más los metadatos. El navegador y la red exterior se miden aparte.
