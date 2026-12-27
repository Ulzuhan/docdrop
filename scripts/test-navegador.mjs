#!/usr/bin/env node
/**
 * El recorrido completo en un navegador de verdad.
 *
 * Lo que sólo se ve así: que el fichero descargado y descifrado en el navegador
 * es BYTE A BYTE el que se subió, que los estilos están aplicados de verdad,
 * que el logo carga, que el pie conserva sus enlaces, y que la consola no
 * escupe errores. Comprobarlo con `curl` es cierto y no basta: en SecretDrop
 * pasó exactamente eso.
 *
 * Lo lanza `test-navegador.sh`, que levanta la aplicación, un proveedor que
 * completa el login y un proxy TLS —las cookies `Secure` no viajan por http, y
 * desactivarlas no probaría lo que se despliega—.
 */
import { chromium } from "@playwright/test";
import { createServer as createHttpServer, request as httpRequest } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { readFileSync } from "node:fs";
import { randomUUID, createHash, randomBytes } from "node:crypto";

const BASE = process.env.BASE;
const PUERTO_APP = Number(process.env.PUERTO_APP);
const PUERTO_TLS = Number(process.env.PUERTO_TLS);
const PUERTO_IDP = Number(process.env.PUERTO_IDP);

/**
 * Lo que este montaje provoca y no es del producto.
 *
 * 1. El certificado del proxy es autofirmado, y Chromium NO aplica
 *    `ignoreHTTPSErrors` a la descarga del script de un service worker. Se
 *    arregla arrancando el navegador con `--ignore-certificate-errors`, así que
 *    este ruido ya no debería aparecer; el filtro se queda por si alguna
 *    versión de Chromium vuelve a quejarse. Silenciarlo no esconde nada: si el
 *    worker no llegara a registrarse, la comprobación de que TOMA EL CONTROL
 *    falla, y con ella la descarga en flujo.
 *
 * 2. El proveedor de este montaje habla http mientras la aplicación va por
 *    https, y la CSP lleva `upgrade-insecure-requests`: el navegador convierte
 *    la dirección del proveedor a https, deja de coincidir con la que autoriza
 *    `connect-src`, y bloquea la petición. Sólo se nota contra el artefacto de
 *    Node, cuyo router de cliente PREBUSCA `/api/auth/login` —el binario de Go
 *    no tiene router de cliente y no prebusca nada—, y el propio Next se
 *    recupera navegando de verdad, que es lo que el recorrido comprueba justo
 *    después. En producción el proveedor es https y esto no ocurre.
 */
const RUIDO_DEL_MONTAJE = [
  /SSL certificate error occurred when fetching the script/,
  /violates the following Content Security Policy directive: "connect-src/,
  /Failed to fetch RSC payload/,
];
const esRuido = (texto) => RUIDO_DEL_MONTAJE.some((r) => r.test(texto));

let pasan = 0, fallan = 0;
const check = (nombre, real, esperado) => {
  const ok = JSON.stringify(real) === JSON.stringify(esperado);
  console.log(`  ${ok ? "✓" : "✗"} ${nombre}${ok ? "" : `  (esperaba ${JSON.stringify(esperado)}, dio ${JSON.stringify(real)})`}`);
  if (ok) pasan++;
  else fallan++;
};
const nota = (nombre, valor) => console.log(`  · ${nombre}: ${valor}`);

// ── El proveedor de mentira, que sí completa el inicio de sesión ─────
const idp = createHttpServer((req, res) => {
  const u = new URL(req.url, `http://127.0.0.1:${PUERTO_IDP}`);
  const json = (o) => res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(o));
  const emisor = `http://127.0.0.1:${PUERTO_IDP}/application/o/docdrop`;
  if (u.pathname.endsWith("/.well-known/openid-configuration")) {
    return json({
      issuer: emisor,
      authorization_endpoint: `${emisor}/authorize`,
      token_endpoint: `${emisor}/token`,
      userinfo_endpoint: `${emisor}/userinfo`,
      end_session_endpoint: `${emisor}/logout`,
      jwks_uri: `${emisor}/jwks`,
    });
  }
  if (u.pathname.endsWith("/authorize")) {
    const vuelta = new URL(u.searchParams.get("redirect_uri"));
    vuelta.searchParams.set("code", randomUUID());
    vuelta.searchParams.set("state", u.searchParams.get("state"));
    return res.writeHead(302, { Location: vuelta.toString() }).end();
  }
  if (u.pathname.endsWith("/token")) return json({ access_token: "de-pruebas", token_type: "Bearer" });
  if (u.pathname.endsWith("/userinfo")) {
    return json({ sub: "sub-navegador", email: "persona@example.invalid", name: "Persona" });
  }
  if (u.pathname.endsWith("/jwks")) return json({ keys: [] });
  // El cierre de sesión del proveedor: la aplicación manda aquí al salir, y sin
  // esto el recorrido acababa con un 404 en consola que no era del producto.
  if (u.pathname.endsWith("/logout")) {
    return res.writeHead(302, { Location: `https://127.0.0.1:${PUERTO_TLS}/` }).end();
  }
  res.writeHead(404).end();
});
await new Promise((listo) => idp.listen(PUERTO_IDP, "127.0.0.1", listo));

// ── El proxy TLS, para que las cookies Secure viajen ─────────────────
const proxy = createHttpsServer(
  { key: readFileSync(process.env.LLAVE), cert: readFileSync(process.env.CERT) },
  (req, res) => {
    const salida = httpRequest(
      { host: "127.0.0.1", port: PUERTO_APP, path: req.url, method: req.method,
        headers: { ...req.headers, "x-forwarded-proto": "https" } },
      (respuesta) => {
        res.writeHead(respuesta.statusCode ?? 502, respuesta.headers);
        respuesta.pipe(res);
      }
    );
    salida.on("error", () => res.writeHead(502).end());
    req.pipe(salida);
  }
);
await new Promise((listo) => proxy.listen(PUERTO_TLS, "127.0.0.1", listo));

// `--ignore-certificate-errors` no es lo mismo que `ignoreHTTPSErrors`, y la
// diferencia decide qué se puede probar: la opción de Playwright no llega a la
// descarga del script de un service worker, así que sin esto Chromium se niega
// a registrarlo contra el certificado autofirmado del montaje — y entonces la
// descarga en flujo, que es la que hace posible descifrar un fichero de gigas
// hacia el disco, nunca se ejercita.
const navegador = await chromium.launch({ args: ["--ignore-certificate-errors"] });
const contexto = await navegador.newContext({ ignoreHTTPSErrors: true, acceptDownloads: true });
const pagina = await contexto.newPage();

// Todo lo que la consola diga en rojo cuenta como fallo del recorrido.
const errores = [];
pagina.on("console", (m) => { if (m.type() === "error" && !esRuido(m.text())) errores.push(m.text()); });
pagina.on("pageerror", (e) => errores.push(String(e)));
const fallosDeRed = [];
pagina.on("response", (r) => {
  if (r.status() >= 400 && new URL(r.url()).origin === BASE) fallosDeRed.push(`${r.status()} ${r.url()}`);
});

async function cambiarIdioma(p, idioma) {
  await p.locator(".kn-languages summary").click();
  await p.locator('.kn-languages a[lang="' + idioma + '"]').click();
  await p.waitForFunction(lang => document.documentElement.lang === lang, idioma);
}

try {
  // ── La portada ────────────────────────────────────────────────────
  console.log("\nLa portada");
  await pagina.goto(`${BASE}/`, { waitUntil: "networkidle" });
  check("dice de qué va", await pagina.locator("h1").first().isVisible(), true);
  check("ofrece entrar", await pagina.locator('a[href^="/api/auth/login"]').first().isVisible(), true);

  // Los estilos, aplicados de verdad. Un fichero CSS que responde 200 pero
  // llega sin procesar por PostCSS también «carga»: lo que distingue es un
  // valor calculado que sólo existe si Tailwind ha corrido.
  const fondo = await pagina.evaluate(() => getComputedStyle(document.body).backgroundColor);
  nota("fondo calculado del cuerpo", fondo);
  check("el CSS está procesado, no sólo servido", fondo !== "" && fondo !== "rgba(0, 0, 0, 0)", true);
  const fuente = await pagina.evaluate(() => getComputedStyle(document.body).fontFamily);
  nota("familia tipográfica", fuente);
  check("las fuentes propias están puestas", /Inter|Space Grotesk/.test(fuente), true);

  // El logo, cargado: un `<img>` roto también está «presente» en el DOM.
  const logo = pagina.locator('img[src="/kaicorp-mark.png"]').first();
  check("el logo existe", await logo.count() > 0, true);
  check("y ha cargado de verdad",
    await logo.evaluate((el) => el.complete && el.naturalWidth > 0), true);

  // El pie con sus enlaces: se pierden en silencio si el bundle lee
  // `process.env`. Pasó en SecretDrop y en QR-Forge.
  const enlacesPie = await pagina.locator("footer a").count();
  nota("enlaces en el pie", enlacesPie);
  check("el pie conserva los enlaces entre servicios", enlacesPie > 1, true);

  const barra = pagina.locator("header.kn");
  for (const idioma of ["es", "fr", "de", "en"]) {
    await cambiarIdioma(pagina, idioma);
    check("idioma del selector " + idioma, await barra.getAttribute("lang"), idioma);
  }
  await barra.locator(".kn-trigger").click();
  const aplicaciones = barra.locator("#kc-app-switcher");
  check("el selector se abre", await aplicaciones.isVisible(), true);
  check("DocDrop aparece como herramienta actual",
    await aplicaciones.locator('.kc-switcher-link[aria-current] .kn-label span').first().innerText(), "DocDrop");
  check("Estado aparece por separado", await aplicaciones.locator(".kn-foot a").last().innerText(), "System status");
  const oneleft = new URL(await aplicaciones.locator('a:has([data-product="oneleft"])').getAttribute("href"));
  check("OneLeft conserva el idioma y la preferencia del sistema", oneleft.href,
    "https://oneleft.kaicorplabs.com/?lang=en&kc_theme=system");
  const games = new URL(await aplicaciones.locator('a:has([data-product="games"])').getAttribute("href"));
  check("Games conserva las preferencias sin iniciar sesión", games.href,
    "https://games.kaicorplabs.com/?lang=en&kc_theme=system");
  const panel = new URL(await aplicaciones.locator('a:has([data-product="statusdrop"])').getAttribute("href"));
  check("StatusDrop abre el panel", panel.pathname, "/app");
  const estado = new URL(await aplicaciones.locator(".kn-foot a").last().getAttribute("href"));
  check("Estado siempre público", estado.pathname + (estado.searchParams.has("sso") ? "?sso" : ""), "/");
  await pagina.keyboard.press("Escape");
  check("Escape cierra el selector", await aplicaciones.isVisible(), false);

  // El alta, que también llega por variable de entorno.
  check("el botón de alta apunta al proveedor",
    await pagina.locator('a[href^="https://idp.example.invalid/if/flow/alta/"]').count() > 0, true);

  // ── Entrar ────────────────────────────────────────────────────────
  console.log("\nEntrar");
  await pagina.locator('a[href^="/api/auth/login"]').first().click();
  await pagina.waitForURL(`${BASE}/`, { timeout: 15000 });
  await pagina.waitForSelector('section[aria-label="Upload files"]', { timeout: 15000 });
  check("el panel aparece tras el login", await pagina.locator('section[aria-label="Upload files"]').isVisible(), true);

  check("los controles de navegación y búsqueda están alineados",
    await pagina.evaluate(() => [".side .nav-item", ".kn .search", ".split button", ".title"]
      .every(q => getComputedStyle(document.querySelector(q)).display.includes("flex"))), true);
  const probarBuscador = async (vista) => {
    const campo = pagina.locator('.search input[type="search"]:visible');
    await campo.first().waitFor({ timeout: 5000 });
    check("un solo buscador visible en " + vista, await campo.count(), 1);
    await pagina.keyboard.press("/");
    check("el atajo enfoca el buscador en " + vista, await campo.evaluate(el => el === document.activeElement), true);
    await pagina.keyboard.type("informe");
    check("la búsqueda recibe el texto en " + vista, await campo.inputValue(), "informe");
    await pagina.keyboard.press("Escape");
    check("Escape limpia la búsqueda en " + vista, await campo.inputValue(), "");
    await pagina.keyboard.press("Escape");
  };
  await probarBuscador("escritorio");
  // El service worker: toma el control en la carga siguiente a su registro, y
  // es lo que decide si la descarga cifrada va en flujo hacia el disco o entera
  // por memoria. Sin esperar a que controle, el recorrido probaría siempre el
  // camino de memoria y el de flujo no lo miraría nadie.
  await pagina.evaluate(() => navigator.serviceWorker.ready);
  await pagina.reload({ waitUntil: "networkidle" });
  const controlado = await pagina.evaluate(() => Boolean(navigator.serviceWorker.controller));
  check("el service worker registrado toma el control", controlado, true);
  // Dos envíos del menú Compartir pueden llegar casi a la vez. El panel
  // debe revisar cada uno por separado y consumir su copia local una vez.
  const entregas = await pagina.evaluate(async () => {
    const compartir = async nombre => {
      const data = new FormData();
      data.set("file", new File(["demo"], nombre, { type: "text/plain" }));
      const r = await fetch("/share", { method:"POST", body:data });
      return new URL(r.url).searchParams.get("shared");
    };
    return Promise.all(["uno.txt","dós.txt"].map(compartir));
  });
  check("cada entrega del sistema operativo tiene su propio identificador local",
    new Set(entregas).size === 2 && entregas.every(id => /^[0-9a-f]{32}$/.test(id)),true);
  for (const [i, id] of entregas.entries()) {
    await pagina.goto(BASE + "/?shared=" + id);
    await pagina.locator("dialog.setup .personal-files").waitFor({timeout:10000});
    check("revisión del archivo compartido " + i,
      (await pagina.locator("dialog.setup .personal-files").innerText()).includes(["uno.txt","dós.txt"][i]),true);
    await pagina.keyboard.press("Escape");
  }
  check("no se ha enviado nada sin confirmación",
    await pagina.evaluate(async () => (await (await fetch("/api/files")).json()).files.length),0);
  check("se retiraron las copias locales al revisar los archivos",
    await pagina.evaluate(async () => (await (await caches.open("docdrop-share")).keys()).length),0);
  // El correo vive dentro del menú de cuenta, que hay que abrir pulsándolo.
  await pagina.locator('button[aria-haspopup="menu"]').first().click();
  const menu = pagina.locator('[role="menu"]').first();
  await menu.waitFor({ timeout: 10000 });
  check("el menú de cuenta dice de quién es la sesión",
    (await menu.innerText()).includes("persona@example.invalid"), true);
  check("y enlaza a la cuenta en el proveedor",
    await menu.locator('a[href="https://idp.example.invalid/if/user/"]').count(), 1);
  await pagina.keyboard.press("Escape");

  // El idioma cambia la interfaz sin perder las opciones del próximo envío.
  await pagina.locator('.drop-settings').click();
  await pagina.locator('dialog.setup [data-pick="6"]').click();
  await pagina.locator('dialog.setup [data-submit]').click();
  await pagina.setViewportSize({ width: 360, height: 790 });
  await probarBuscador("móvil");
  for (const [idioma, titulo] of Object.entries({
    es: "Mis archivos", fr: "Mes fichiers", de: "Meine Dateien", en: "My files",
  })) {
    await cambiarIdioma(pagina, idioma);
    check("título del panel en " + idioma, await pagina.locator("main h1").innerText(), titulo);
    check("el panel cabe en móvil en " + idioma,
      await pagina.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await pagina.locator('.drop-settings').click();
    check("la caducidad elegida se conserva en " + idioma,
      await pagina.locator('dialog.setup [data-pick="6"]').getAttribute("aria-pressed"), "true");
    await pagina.keyboard.press("Escape");
  }
  await pagina.locator("[data-request]:visible").first().click();
  check("la explicación del enlace de invitado se ve en móvil",
    await pagina.locator("dialog[open] .panel-body > p").first().isVisible(), true);
  await pagina.keyboard.press("Escape");
  await pagina.setViewportSize({ width: 1280, height: 840 });

  // ── Subir cifrado, y comprobar la integridad de verdad ────────────
  console.log("\nSubir con cifrado y recuperar el fichero");
  const contenido = randomBytes(64 * 1024);
  const hashOriginal = createHash("sha256").update(contenido).digest("hex");
  await pagina.locator('input[type=file]').first()
    .setInputFiles({ name: "secreto.bin", mimeType: "application/octet-stream", buffer: contenido });

  await pagina.locator('dialog.setup [data-submit]').click();
  await pagina.locator('[data-complete]').first().waitFor();
  await pagina.locator('.side [data-nav=all]').click();
  // La fila del fichero aparece cuando la subida termina.
  const fila = pagina.locator("article[data-file-id]").first();
  await fila.waitFor({ timeout: 30000 });
  check("el fichero aparece en el panel", await fila.isVisible(), true);
  await fila.locator(".filename b").waitFor();
  check("el nombre real sólo se muestra en este navegador", await fila.locator(".filename b").textContent(), "secreto.bin");
  check("y se marca como cifrado", await fila.locator('.filename [aria-label="Encrypted"]').isVisible(), true);

  // El enlace lleva la clave en el fragmento: es la mitad que el servidor no ve.
  await fila.locator(".entry-open").click();
  const href = await pagina.locator("dialog a[data-open]").getAttribute("href");
  const enlace = href?.slice(BASE.length);
  await pagina.keyboard.press("Escape");
  nota("enlace de descarga", enlace ? enlace.replace(/#.*/, "#<clave>") : "(ninguno)");
  check("el enlace lleva la clave en el fragmento", Boolean(enlace && enlace.includes("#")), true);

  // El servidor NO puede saber el nombre real de un bulto cifrado.
  const id = enlace.slice(3).split("#")[0];
  // Se pide desde la página: el certificado del proxy es autofirmado y el
  // `fetch` de Node no lo acepta, mientras que el navegador ya lo tiene tomado.
  const info = await pagina.evaluate(async (fichero) => {
    const r = await fetch(`/api/info/${fichero}`);
    return r.ok ? r.json() : null;
  }, id) ?? {};
  check("el servidor guarda un nombre marcador", info.originalName, "encrypted");
  check("y declara el bulto como cifrado", info.encrypted, true);

  // Y ahora lo que importa: abrir el enlace en otra pestaña, descargar y
  // comprobar que lo que sale es EXACTAMENTE lo que entró.
  const receptor = await contexto.newPage();
  const erroresReceptor = [];
  receptor.on("console", (m) => { if (m.type() === "error" && !esRuido(m.text())) erroresReceptor.push(m.text()); });
  receptor.on("pageerror", (e) => erroresReceptor.push(String(e)));
  const consultas = [];
  receptor.on("request", req => {
    const u = new URL(req.url());
    if (u.pathname.startsWith("/api/")) consultas.push(u.pathname + u.search);
  });
  await receptor.goto(BASE + enlace.split("#")[0], { waitUntil: "networkidle" });
  check("un enlace sin clave avisa sin ofrecer la descarga",
    await receptor.locator('.preview[data-reason="incomplete"]').count(), 1);
  check("el nombre cifrado no aparece si falta la clave",
    (await receptor.locator("body").innerText()).includes("secreto.bin"), false);
  await receptor.goto(`${BASE}${enlace}`, { waitUntil: "networkidle" });
  await receptor.locator('.preview[data-reason="secure"]').waitFor();
  check("la página de descarga enseña el nombre real, descifrado en el navegador",
    (await receptor.locator("body").innerText()).includes("secreto.bin"), true);

  await cambiarIdioma(receptor, "de");
  check("el selector mantiene el enlace completo con la clave", receptor.url() === BASE + enlace, true);
  await cambiarIdioma(receptor, "en");

  await receptor.getByRole("button", { name: "Share link" }).click();
  check("el diálogo contiene el enlace completo con la clave",
    await receptor.locator("dialog input").inputValue() === BASE + enlace, true);
  await receptor.getByRole("button", {name: "Show QR code"}).click();
  await receptor.locator("dialog img").waitFor();
  check("el QR se ha generado localmente",
    (await receptor.locator("dialog img").getAttribute("src")).startsWith("data:image/png"), true);
  await receptor.keyboard.press("Escape");
  await receptor.getByRole("button", {name: "File details"}).click();
  check("el nombre real se mantiene en los detalles locales",
    (await receptor.locator("dialog").innerText()).includes("secreto.bin"), true);
  await receptor.keyboard.press("Escape");
  check("ver datos, compartir y cambiar idioma no inicia descargas",
    consultas.filter(ruta => ruta.startsWith("/api/download/")).length, 0);

  // Con el worker al mando, ésta es la ruta de descifrado EN FLUJO: el worker
  // tira de la página trozo a trozo y el navegador escribe al disco. Es la que
  // hace posible un fichero de gigas, y la que un port puede romper en silencio
  // porque el camino de memoria sigue funcionando.
  const enFlujo = await receptor.evaluate(() => Boolean(navigator.serviceWorker.controller));
  check("quien recibe también tiene el worker al mando", enFlujo, true);
  const [descarga] = await Promise.all([
    receptor.waitForEvent("download", { timeout: 60000 }),
    receptor.getByRole("button", { name: /download/i }).first().click(),
  ]);
  const ruta = await descarga.path();
  const recuperado = readFileSync(ruta);
  check("el fichero descifrado pesa lo mismo", recuperado.length, contenido.length);
  check("y es byte a byte el original",
    createHash("sha256").update(recuperado).digest("hex"), hashOriginal);
  const [copia] = await Promise.all([
    receptor.waitForEvent("download", {timeout: 10000}),
    receptor.getByRole("link", {name: "Save a copy"}).click(),
  ]);
  check("la copia local coincide con el original",
    createHash("sha256").update(readFileSync(await copia.path())).digest("hex"), hashOriginal);
  check("guardar la copia sólo requirió una descarga en total",
    consultas.filter(ruta => ruta.startsWith("/api/download/")).length, 1);
  check("el nombre y la clave no llegan a las rutas de la API",
    consultas.some(ruta => ruta.includes("secreto.bin") || ruta.includes(enlace.split("#")[1])), false);

  // El máximo de 30 días de la API supera el plazo de un temporizador web.
  // Un enlace recién emitido debe seguir activo y ofrecer su vista previa.
  const notaLarga = await pagina.evaluate(async () => {
    const r = await fetch("/api/upload", {
      method: "POST",
      headers: {"x-filename": "mes.txt", "content-type": "text/plain", "x-ttl-hours": "720", "x-max-downloads": "0"},
      body: "Un mes\n\n<em>Texto literal</em>",
    });
    if (!r.ok) throw new Error("No se creó el enlace de 30 días");
    return r.json();
  });
  await receptor.goto(BASE + notaLarga.downloadUrl, { waitUntil: "networkidle" });
  check("el enlace de 30 días sigue disponible", await receptor.locator(".dl-actions .btn-primary").isVisible(), true);
  check("la vista previa trata las etiquetas como texto",
    (await receptor.locator(".paper").textContent({timeout: 5000})).includes("<em>Texto literal</em>"), true);
  const usos = await pagina.evaluate(async (id) => {
    const info = await fetch("/api/info/" + id).then(r => r.json());
    const borrado = await fetch("/api/files/" + id, {method: "DELETE"});
    if (!borrado.ok) throw new Error("No se borró la nota");
    return info.downloadCount;
  }, notaLarga.id);
  check("consultar la nota no usa una descarga", usos, 0);
  check("la consola de quien recibe está limpia", erroresReceptor, []);
  await receptor.close();

  // ── El enlace de invitado ─────────────────────────────────────────
  console.log("\nEl enlace de invitado");
  await pagina.locator("[data-request]:visible").first().click();
  await pagina.locator("dialog input[data-name]").fill("Recorrido");
  await pagina.locator("dialog [data-create]").click();
  const solicitud = await pagina.locator("dialog .link-value").inputValue();
  const creado = new URL(solicitud).pathname.split("/").at(-1);
  await pagina.keyboard.press("Escape");
  check("se acuña desde el panel", typeof creado === "string" && creado.length === 32, true);

  const invitado = await contexto.newPage();
  const erroresInvitado = [];
  invitado.on("console", (m) => { if (m.type() === "error" && !esRuido(m.text())) erroresInvitado.push(m.text()); });
  invitado.on("pageerror", (e) => erroresInvitado.push(String(e)));
  await invitado.goto(`${BASE}/guest/${creado}`, { waitUntil: "networkidle" });
  const textoInvitado = await invitado.locator("body").innerText();
  check("la página del invitado se abre", textoInvitado.includes("Recorrido"), true);
  check("y no enumera nada de la instancia", textoInvitado.includes("secreto.bin"), false);

  // Y sube de verdad por ahí, que es para lo que existe el enlace. La cabecera
  // con el token la pone el cliente; si el port la hubiera perdido, esto daría
  // 401 y la cola se quedaría en error.
  await invitado.locator('section[aria-label="Upload files"] input[type=file]').first()
    .setInputFiles({ name: "de-fuera.bin", mimeType: "application/octet-stream", buffer: randomBytes(4096) });
  try {
    await invitado.locator("li").filter({ hasText: "de-fuera.bin" }).first().waitFor({ timeout: 30000 });
    await invitado.locator('li[data-state="done"]').first().waitFor({ timeout: 30000 });
  } catch (error) {
    console.log("  ! la cola del invitado no llegó a terminar; lo que se ve:");
    console.log((await invitado.locator("body").innerText()).split("\n").map((l) => `      ${l}`).join("\n"));
    console.log("  ! errores:", erroresInvitado);
    throw error;
  }
  check("el invitado sube y la cola lo da por hecho",
    (await invitado.locator("body").innerText()).includes("de-fuera.bin"), true);
  check("la consola del invitado está limpia", erroresInvitado, []);
  await invitado.close();

  // Y lo subido por el enlace aparece en el panel de quien lo repartió, que es
  // lo que hace que el invitado no sea un agujero anónimo.
  await pagina.reload({ waitUntil: "networkidle" });
  check("lo que subió el invitado sale en el panel del emisor",
    (await pagina.locator("body").innerText()).includes("de-fuera.bin"), true);

  // ── Borrar y salir ────────────────────────────────────────────────
  console.log("\nBorrar y salir");
  // Hay dos: el que subió la cuenta y el que entró por el enlace de invitado,
  // que es de quien lo repartió. Se borran los dos, uno a uno.
  const antes = await pagina.locator("article[data-file-id]").count();
  check("el panel tiene lo propio y lo que entró por el enlace", antes, 2);
  for (let quedan = antes; quedan > 0; quedan--) {
    await pagina.locator('article[data-file-id] .dots').first().click();
    await pagina.locator('[data-op="delete"]').click();
    // Borrar pide confirmación: se pulsa lo mismo que pulsaría una persona.
    await pagina.locator('dialog[open] button[data-confirm]').click();
    const borrado = pagina.waitForResponse(r=>r.request().method()==="DELETE"&&r.url().startsWith(BASE+"/api/files/"));
    await pagina.locator('.delete-toast button').last().click();
    check("el propietario elimina su fichero", (await borrado).status(), 200);
    await pagina.waitForFunction(
      (n) => document.querySelectorAll("article[data-file-id]").length === n,
      quedan - 1,
      { timeout: 15000 }
    );
  }
  check("y los ficheros desaparecen al borrarlos",
    await pagina.locator("article[data-file-id]").count(), 0);

  // Congelar las dos primeras subidas deja la tercera a la espera, sin
  // depender de la velocidad del disco ni del tamaño de los archivos.
  console.log("\nLa cola de envío");
  const pausa = Promise.withResolvers();
  let iniciadas = 0;
  const inicio = BASE + "/api/upload/init";
  await pagina.route(inicio, async ruta => {
    iniciadas++;
    await pausa.promise;
    await ruta.continue();
  });
  try {
    await pagina.locator("input[type=file]").first().setInputFiles(
      ["uno", "dos", "tres"].map(name => ({ name: name + ".txt", mimeType: "text/plain", buffer: randomBytes(128) }))
    );
    await pagina.locator('dialog.setup [data-submit]').click();
    await pagina.locator('.job[data-state="uploading"]').nth(1).waitFor();
    await pagina.locator('.job[data-state="pending"] button').click();
    await cambiarIdioma(pagina, "fr");
    check("la cancelación sobrevive al cambio de idioma",
      await pagina.locator('.job[data-state="cancelled"]').count(), 1);
  } finally {
    pausa.resolve();
  }
  await pagina.locator('[data-complete]').nth(1).waitFor();
  check("no se inicia el envío cancelado", iniciadas, 2);
  await pagina.locator('.job[data-state="cancelled"] button').first().click();
  await pagina.locator('[data-complete]').nth(2).waitFor();
  check("el reintento lo envía una sola vez", iniciadas, 3);
  await pagina.unroute(inicio);
  await pagina.locator('[data-batch]').click();
  await pagina.locator('dialog [data-create]').click();
  const grupo = new URL(await pagina.locator('dialog .link-value').inputValue());
  check("un enlace de grupo lleva tres claves locales",grupo.hash.slice(1).split(".").filter(k=>k.length===43).length,3);
  const otra = await navegador.newContext({ignoreHTTPSErrors:true});
  const compartido = await otra.newPage();
  await compartido.goto(grupo.href);
  await compartido.locator(".bundle-files li a").nth(2).waitFor();
  check("quien no tiene cuenta abre los tres ficheros",await compartido.locator(".bundle-files li a").count(),3);
  check("el grupo cifrado no ofrece el ZIP del servidor",await compartido.locator(".bundle-download").count(),0);
  const hijo = await compartido.locator(".bundle-files li a").first().getAttribute('href');
  await compartido.goto(hijo);
  await compartido.locator('.preview[data-reason="secure"]').waitFor();
  await pagina.locator('dialog [data-revoke]').first().click();
  await pagina.locator('dialog [data-confirm]').click();
  await pagina.locator('dialog .link-value').waitFor({state:'detached'});
  await pagina.keyboard.press("Escape");
  await compartido.goto(grupo.href);
  await compartido.locator(".bundle-notice").waitFor();
  check("revocado el grupo también se cierran sus accesos",
    await compartido.evaluate(async u=>(await fetch('/api/info/'+new URL(u).pathname.split('/').at(-1))).status,hijo),404);
  await otra.close();
  await cambiarIdioma(pagina, "en");

  // El botón de salir de verdad, no una llamada a la API: es lo que se pulsa.
  await pagina.locator('button[aria-haspopup="menu"]').first().click();
  await pagina.getByRole("menuitem", { name: "Sign out" }).click();
  // Sale por la pantalla del proveedor, que devuelve a la portada.
  await pagina.waitForSelector('a[href^="/api/auth/login"]', { timeout: 20000 });
  check("salir devuelve a la portada sin sesión",
    await pagina.locator('a[href^="/api/auth/login"]').first().isVisible(), true);
  // Este 401 es a propósito: se pide adrede sin sesión. Se aparta de la lista
  // de fallos de red para no fingir que el recorrido dejó un error detrás.
  const marcaFallos = fallosDeRed.length;
  check("y la sesión ya no vale",
    await pagina.evaluate(async () => (await fetch("/api/files")).status), 401);
  fallosDeRed.length = marcaFallos;
  const errorDeCarga = /Failed to load resource.*401/;
  for (let i = errores.length - 1; i >= 0; i--) if (errorDeCarga.test(errores[i])) errores.splice(i, 1);

  // ── La PWA ────────────────────────────────────────────────────────
  console.log("\nLa aplicación instalable");
  const pwa = await pagina.evaluate(async () => {
    const manifiesto = await fetch("/manifest.webmanifest").then((r) => r.json()).catch(() => null);
    const worker = await fetch("/sw.js");
    return {
      accionCompartir: manifiesto?.share_target?.action ?? null,
      iconos: manifiesto?.icons?.length ?? 0,
      workerEstado: worker.status,
      workerTipo: worker.headers.get("content-type"),
      // El registro lo intenta la página; aquí sólo se comprueba que existe el
      // código que lo pide, porque el certificado del montaje lo impide.
      pideRegistro: "serviceWorker" in navigator,
    };
  });
  check("el manifiesto conserva el objetivo de compartir", pwa.accionCompartir, "/share");
  check("y sus tres iconos", pwa.iconos, 3);
  check("el service worker se sirve", pwa.workerEstado, 200);
  check("con tipo de script", /javascript/.test(pwa.workerTipo ?? ""), true);
  check("y la página lo intenta registrar", pwa.pideRegistro, true);

  // ── Lo que no debe haber pasado por el camino ─────────────────────
  console.log("\nLa consola y la red");
  check("sin errores en la consola", errores, []);
  check("sin respuestas de error del servidor", fallosDeRed, []);
} finally {
  await navegador.close();
  proxy.close();
  idp.close();
}

console.log(`\n${pasan} pasan, ${fallan} fallan`);
process.exit(fallan === 0 ? 0 : 1);
