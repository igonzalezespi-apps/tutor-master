// Comprueba la página: ficheros, enlaces locales y botones de copiar en tamaño móvil,
// en Chromium y en WebKit (el motor de Safari).
const fs = require('fs'), http = require('http');
const { chromium, webkit } = require('playwright-core');
const ANCHO = 390;
const fallos = [];
const html = fs.readFileSync('index.html', 'utf8');
const botones = [...html.matchAll(/data-copiar="([^"]*)"/g)].map(m => m[1]);
const enlaces = [...html.matchAll(/\s(?:href|src)="([^"]*)"/g)].map(m => m[1])
  .filter(u => !/^([a-z]+:|\/\/|#)/i.test(u));
if (botones.length < 2) fallos.push(`hay ${botones.length} botones de copiar, se esperaban 2`);
for (const f of botones)
  if (!fs.existsSync(f) || !fs.readFileSync(f, 'utf8').trim()) fallos.push(`${f}: no existe o está vacío`);
for (const u of enlaces)
  if (!fs.existsSync(decodeURIComponent(u.split(/[?#]/)[0]) || 'index.html')) fallos.push(`enlace roto: ${u}`);

// Lo que el servidor entrega en vez del fichero: un texto publicado después, o null si falla.
const publicado = new Map();
const FECHA = new Date(Date.now() - 60000).toUTCString();
const servidor = http.createServer((req, res) => {
  const ruta = decodeURIComponent(req.url.split('?')[0]).slice(1) || 'index.html';
  if (ruta.includes('..') || !fs.existsSync(ruta)) { res.writeHead(404); return res.end(); }
  if (publicado.get(ruta) === null) { res.writeHead(500); return res.end(); }
  res.setHeader('Cache-Control', 'max-age=600');
  res.setHeader('Last-Modified', FECHA);
  res.setHeader('Content-Type', (ruta.endsWith('.html') ? 'text/html' : 'text/plain') + '; charset=utf-8');
  res.end(publicado.get(ruta) ?? fs.readFileSync(ruta));
});

async function probar(motor, opciones, permisos) {
  const falla = t => fallos.push(`${motor.name()}: ${t}`);
  publicado.clear();
  const navegador = await motor.launch(opciones);
  const contexto = await navegador.newContext({
    viewport: { width: ANCHO, height: 844 }, isMobile: true, hasTouch: true, permissions: permisos,
  });
  const pagina = await contexto.newPage();
  await pagina.goto(`http://127.0.0.1:${servidor.address().port}/`, { waitUntil: 'networkidle' });
  const ancho = await pagina.evaluate(() => document.documentElement.scrollWidth);
  if (ancho > ANCHO) falla(`la página se desborda: ${ancho} px de ancho en una pantalla de ${ANCHO}`);

  // El portapapeles se lee pegando, que sirve en los dos motores.
  await pagina.evaluate(() => {
    const caja = document.createElement('textarea');
    caja.id = 'pegar';
    document.body.append(caja);
  });
  const pegar = async () => {
    await pagina.fill('#pegar', '');
    await pagina.focus('#pegar');
    await pagina.keyboard.press('Control+V');
    return pagina.inputValue('#pegar');
  };
  const tocar = async f => {
    await pagina.fill('#pegar', 'nada');
    await pagina.keyboard.press('Control+A');
    await pagina.keyboard.press('Control+C');
    await pagina.click(`[data-copiar="${f}"]`);
    await pagina.waitForTimeout(700);
    return { copiado: await pegar(), aviso: await pagina.locator(`[data-copiar="${f}"] ~ .aviso`).innerText() };
  };

  for (const f of botones) {
    if (!fs.existsSync(f)) continue;
    const original = fs.readFileSync(f, 'utf8');
    const antes = await tocar(f);
    if (antes.copiado !== original) falla(`el botón de ${f} no copia el mismo texto`);
    // Con la página ya abierta se publica un texto nuevo: el botón tiene que copiar ese.
    const nuevo = original + '\nTexto publicado después.\n';
    publicado.set(f, nuevo);
    const despues = await tocar(f);
    if (despues.copiado !== nuevo) falla(`el botón de ${f} copia un texto viejo`);
    const version = a => (a.match(/versión ([0-9a-f]{4})/) || [])[1];
    if (!version(antes.aviso) || !version(despues.aviso) || version(antes.aviso) === version(despues.aviso))
      falla(`el aviso de ${f} no dice qué versión ha copiado`);
    // Si no se puede bajar, se dice y no se copia nada.
    publicado.set(f, null);
    const caido = await tocar(f);
    if (caido.copiado !== 'nada' || !/No se ha podido/.test(caido.aviso)) falla(`sin conexión, ${f} no avisa o copia algo`);
    publicado.delete(f);
  }
  await navegador.close();
  return ancho;
}

(async () => {
  await new Promise(ok => servidor.listen(0, '127.0.0.1', ok));
  const ancho = await probar(chromium, process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' },
    ['clipboard-read', 'clipboard-write']);
  await probar(webkit, {}, []);
  servidor.close();
  for (const f of fallos) console.error('FALLO: ' + f);
  if (!fallos.length) console.log(`Bien: ${botones.length} botones, ${enlaces.length} enlaces locales, ancho ${ancho} px, Chromium y WebKit`);
  process.exit(fallos.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
