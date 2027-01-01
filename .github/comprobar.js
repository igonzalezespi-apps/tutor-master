// Comprueba la página: ficheros, enlaces locales y botones de copiar en tamaño móvil.
const fs = require('fs'), http = require('http');
const { chromium } = require('playwright-core');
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

const servidor = http.createServer((req, res) => {
  const ruta = decodeURIComponent(req.url.split('?')[0]).slice(1) || 'index.html';
  if (ruta.includes('..') || !fs.existsSync(ruta)) { res.writeHead(404); return res.end(); }
  if (ruta.endsWith('.html')) res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(fs.readFileSync(ruta));
});

(async () => {
  await new Promise(ok => servidor.listen(0, '127.0.0.1', ok));
  const navegador = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' });
  const contexto = await navegador.newContext({
    viewport: { width: ANCHO, height: 844 }, isMobile: true, hasTouch: true,
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const pagina = await contexto.newPage();
  await pagina.goto(`http://127.0.0.1:${servidor.address().port}/`, { waitUntil: 'networkidle' });
  const ancho = await pagina.evaluate(() => document.documentElement.scrollWidth);
  if (ancho > ANCHO) fallos.push(`la página se desborda: ${ancho} px de ancho en una pantalla de ${ANCHO}`);
  for (const f of botones) {
    await pagina.evaluate(() => navigator.clipboard.writeText(''));
    await pagina.click(`[data-copiar="${f}"]`);
    await pagina.waitForTimeout(500);
    const copiado = await pagina.evaluate(() => navigator.clipboard.readText());
    if (!fs.existsSync(f) || copiado !== fs.readFileSync(f, 'utf8')) fallos.push(`el botón de ${f} no copia el mismo texto`);
  }
  await navegador.close();
  servidor.close();
  for (const f of fallos) console.error('FALLO: ' + f);
  if (!fallos.length) console.log(`Bien: ${botones.length} botones, ${enlaces.length} enlaces locales, ancho ${ancho} px`);
  process.exit(fallos.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
