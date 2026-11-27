import express from 'express';
import { db, dbReady, PgRequest, PgTransaction, pool } from './database.js';
import bcrypt from 'bcrypt';
import { positiveId, purchaseQuery, registerCommerce } from './commerce.js';
import { catalogSpecs, catalogVariant, indexedPhotoUrl } from './catalog-data.js';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 'loopback');
const PORT = Number(process.env.PORT || 5000);
const HOST = process.env.HOST || '127.0.0.1';
const FRONT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../frontend');
const prod = process.env.NODE_ENV === 'production';
const adminHashes = new Map();
if (!prod && HOST === '127.0.0.1' && process.env.ALLOW_TEST_ADMIN === '1'
    && process.env.ADMIN_TEST_EMAIL && process.env.ADMIN_TEST_PASSWORD_HASH) {
    adminHashes.set(process.env.ADMIN_TEST_EMAIL.trim().toLowerCase(), process.env.ADMIN_TEST_PASSWORD_HASH);
}
if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD_HASH) {
    adminHashes.set(process.env.ADMIN_EMAIL.trim().toLowerCase(), process.env.ADMIN_PASSWORD_HASH);
}
const roleNames = { cliente: 'Comprador', tienda: 'Vendedor', admin: 'Administrador' };
const PLACEHOLDER_SESSION_SECRET = 'configure-a-random-secret-of-at-least-32-characters';
const rawSessionSecret = process.env.SESSION_SECRET || '';
if (prod && (rawSessionSecret.length < 32 || rawSessionSecret === PLACEHOLDER_SESSION_SECRET)) {
    throw Error('Configure SESSION_SECRET seguro para producción');
}
const SESSION_SECRET = rawSessionSecret.length >= 32 ? rawSessionSecret : crypto.randomBytes(32).toString('hex');
const SESSION_TTL_MS = 8 * 3600000;
const MAX_SESSIONS = 10000;
const sessions = new Map(); // memoria volátil: para proyecto académico de un único proceso
function signSessionId(id) {
    const sig = crypto.createHmac('sha256', SESSION_SECRET).update(id).digest('hex');
    return `${id}.${sig}`;
}
function verifySessionCookie(raw) {
    if (!raw) return null;
    const dot = raw.indexOf('.');
    if (dot !== 64 || raw.length !== 129) return null;
    const id = raw.slice(0, 64);
    const sig = raw.slice(65);
    if (!/^[a-f0-9]{64}$/.test(id) || !/^[a-f0-9]{64}$/.test(sig)) return null;
    const expected = crypto.createHmac('sha256', SESSION_SECRET).update(id).digest();
    const supplied = Buffer.from(sig, 'hex');
    return expected.length === supplied.length && crypto.timingSafeEqual(expected, supplied) ? id : null;
}
function purgeExpiredSessions(now = Date.now()) {
    for (const [id, sess] of sessions) if (sess.expires <= now) sessions.delete(id);
}
setInterval(() => purgeExpiredSessions(), 15 * 60 * 1000).unref();
function storeSession(id, sess) {
    const now = Date.now();
    if (sessions.size >= MAX_SESSIONS) purgeExpiredSessions(now);
    if (sessions.size >= MAX_SESSIONS) {
        let victim = null;
        for (const [key, entry] of sessions) {
            if (!entry.user) { victim = key; break; }
        }
        sessions.delete(victim ?? sessions.keys().next().value);
    }
    sessions.set(id, sess);
}
class WindowCounter {
    constructor(windowMs, maxHits, maxEntries = 5000) {
        this.windowMs = windowMs;
        this.maxHits = maxHits;
        this.maxEntries = maxEntries;
        this.entries = new Map();
    }
    remaining(key, now = Date.now()) {
        const entry = this.entries.get(key);
        if (!entry) return 0;
        if (entry.reset <= now) { this.entries.delete(key); return 0; }
        return entry.count >= this.maxHits ? entry.reset - now : 0;
    }
    hit(key, now = Date.now()) {
        const entry = this.entries.get(key);
        if (!entry || entry.reset <= now) {
            if (this.entries.size >= this.maxEntries) {
                for (const [stale, value] of this.entries) if (value.reset <= now) this.entries.delete(stale);
                if (this.entries.size >= this.maxEntries) this.entries.delete(this.entries.keys().next().value);
            }
            this.entries.set(key, { count: 1, reset: now + this.windowMs });
        } else {
            entry.count += 1;
        }
    }
    clear(key) { this.entries.delete(key); }
}
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const loginAccountFailures = new WindowCounter(LOGIN_WINDOW_MS, 8);
const loginIpFailures = new WindowCounter(LOGIN_WINDOW_MS, 24);
const signupIpAttempts = new WindowCounter(LOGIN_WINDOW_MS, 15);
const clientIp = req => req.ip || req.socket.remoteAddress || 'local';
function loginFailureKey(req, email) {
    return `${clientIp(req)}|${String(email).trim().toLowerCase()}`;
}
function revokeAccountSessions(role, userId) {
    for (const [id, session] of sessions) {
        if (session.user?.role === role && session.user.id === userId) sessions.delete(id);
    }
}
const escapeHtml = x => String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const euro = x => Number(x || 0).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const catList = [
    ['cpu', 'Procesadores'],
    ['placas-madre', 'Motherboards'],
    ['gpu', 'Tarjetas de video'],
    ['memorias-ram', 'Memorias RAM'],
    ['almacenamiento', 'Almacenamiento'],
    ['fuentes-poder', 'Fuentes de Poder'],
    ['gabinetes', 'Gabinetes']
];
const catMatches = { cpu: ['cpu', 'procesador'], 'placas-madre': ['placa', 'motherboard'], gpu: ['gpu', 'tarjeta', 'gráfica', 'grafica'], 'memorias-ram': ['ram', 'memoria'], almacenamiento: ['almacenamiento', 'disco', 'ssd'], 'fuentes-poder': ['fuente', 'power'], gabinetes: ['gabinete', 'case'] };
function categoryOf(x) { const c = String(x || '').toLowerCase(); return Object.keys(catMatches).find(k => catMatches[k].some(s => c.includes(s))) || 'otros' }
const searchIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg>';
const arrowIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 12h15m-6-6 6 6-6 6"/></svg>';

function layout(req, title, body) {
    const user = req.session.user;
    const role = user ? roleNames[user.role] || user.role : '';
    const current = route => req.path === route ? ' aria-current="page"' : '';
    const link = (href, label) => `<a href="${href}">${label}</a>`;
    const account = user ? `
        <span class="header-user">Hola, ${escapeHtml(user.name)}</span>
        <a class="header-link header-link-accent" href="/panel" aria-label="Panel de ${escapeHtml(role)}">Mi panel</a>
        <form method="post" action="/logout">${csrf(req)}<button class="header-link">Cerrar sesión</button></form>` : `
        <a class="header-link" href="/signin">Iniciar sesión</a>
        <a class="header-link header-link-accent" href="/register">Registrarse</a>`;
    const query = req.path === '/search' ? String(req.query.q || '').slice(0, 90) : '';
    return `<!doctype html>
<html lang="es">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <meta name="description" content="nPCs, tienda de componentes para PC">
    <title>${escapeHtml(title)} | nPCs</title>
    <link rel="icon" href="/assets/Logo.png">
    <link rel="stylesheet" href="/css/site.css?v=6">
    <script src="/js/site.js?v=3" defer></script>
</head>
<body>
    <a class="skip-link boton" href="#contenido">Saltar al contenido</a>
    <header class="header-bar">
        <div class="container header-inner">
            <a class="brand" href="/" aria-label="nPCs, inicio"><img class="header-logo" src="/assets/Logo.svg" alt="nPCs"></a>
            <nav class="custom-navbar" aria-label="Navegación principal">
                <a class="nav-link-custom" href="/explorar/todos"${current('/explorar/todos')}>Tienda</a>
                <details>
                    <summary class="nav-link-custom">Componentes <span aria-hidden="true">▾</span></summary>
                    <div class="dropdown-menu">
                        ${catList.map(([slug, label]) => link(`/explorar/${slug}`, escapeHtml(label))).join('')}
                    </div>
                </details>
                <a class="nav-link-custom" href="/armar-pc"${current('/armar-pc')}>Armar PC</a>
                <form class="search-container" role="search" action="/search" method="get">
                    <!-- TODO: migrar consulta de /search a parámetros $1 como el resto del sitio -->
                    <label class="sr-only" for="q">Buscar productos</label>
                    <input class="search-input" id="q" name="q" type="search" value="${escapeHtml(query)}" placeholder="Buscar componentes" maxlength="90" required>
                    <button class="search-btn" aria-label="Buscar">${searchIcon}</button>
                </form>
            </nav>
            <nav class="header-nav" aria-label="Cuenta">${account}</nav>
        </div>
    </header>
    ${body}
    <footer class="footer">
        <div class="container footer_row">
            <div class="footer-brand">
                <img class="footer-logo" src="/assets/Logo.svg" alt="nPCs">
                <p>Tienda de componentes para PC.</p>
            </div>
            <section class="footer_section"><h2>nPCs</h2><ul>
                <li>${link('/sobre-nosotros', 'Sobre nosotros')}</li>
                <li>${link('/politicas-de-privacidad', 'Políticas de privacidad')}</li>
                <li>${link('/terminos-y-condiciones', 'Términos y condiciones')}</li>
            </ul></section>
            <section class="footer_section"><h2>Componentes</h2><ul>
                ${catList.slice(0, 4).map(([slug, label]) => `<li>${link(`/explorar/${slug}`, label)}</li>`).join('')}
                <li>${link('/builds', 'Configuraciones de la comunidad')}</li>
            </ul></section>
            <section class="footer_section"><h2>Cuenta</h2><ul>
                <li>${link(user ? '/panel' : '/signin', user ? 'Mi panel' : 'Iniciar sesión')}</li>
                ${user?.role === 'cliente' ? `<li>${link('/facturas', 'Mis compras')}</li>` : ''}
                ${user ? '' : `<li>${link('/register', 'Registrarse')}</li>`}
            </ul></section>
        </div>
    </footer>
</body>
</html>`;
}
function render(req, res, title, body, status = 200) { res.status(status).type('html').send(layout(req, title, body)) }
function content(s) { return `<main class="content" id="contenido" tabindex="-1"><div class="container">${s}</div></main>` }
function notice(message, error = false) { return `<div role="status" class="notice${error ? ' error' : ''}">${escapeHtml(message)}</div>` }
function field(label, name, type = 'text', required = true) { return `<label for="${name}">${label}</label><input id="${name}" name="${name}" type="${type}" ${required ? 'required' : ''} maxlength="${type === 'password' ? 128 : 120}" ${type === 'password' ? 'minlength="8"' : ''}>` }
function requireRole(role) { return (req, res, next) => { if (!req.session.user) return res.redirect('/signin'); if (req.session.user.role !== role) return render(req, res, 'Acceso denegado', content('<h1>Acceso denegado</h1><p>Tu cuenta no tiene permiso para esta sección.</p>'), 403); next() } }
function dashboardHeader(req, title, subtitle) {
    return `<div class="dashboard-heading">
        <div><h1>${escapeHtml(title)}</h1>
            <p class="dashboard-role">Panel de ${escapeHtml(roleNames[req.session.user.role])}</p>
            <p class="muted">${escapeHtml(subtitle)}</p>
        </div>
        <a href="/" class="quiet-button">Volver a la tienda</a>
    </div>`;
}
function csrf(req) { return `<input type="hidden" name="_csrf" value="${req.session.csrf}">` }
function safeUrl(s) { try { const u = new URL(String(s)); return ['https:', 'http:'].includes(u.protocol) ? escapeHtml(u.href) : '' } catch { return '' } }
function productImageUrl(value) {
    if (!URL.canParse(value)) return '';
    const image = new URL(value);
    if (image.hostname === 'pcpartpicker.com' && image.pathname === '/favicon.ico') return '';
    if (image.hostname === 'cdna.pcpartpicker.com' && image.protocol === 'http:') image.protocol = 'https:';
    return image.protocol === 'https:' ? escapeHtml(image.href) : '';
}

function cards(rows) {
    return `<div class="grid-cards">${rows.map(product => {
        const photo = product.catalog_image;
        const storedImage = photo && (/^\/assets\/components\/[a-f0-9]{64}\.(jpg|png|webp)$/.test(photo.path)
            ? photo.path : indexedPhotoUrl(photo.path));
        const existingImage = productImageUrl(product.imagen);
        const image = existingImage || storedImage;
        const creditSource = !existingImage && storedImage && safeUrl(photo.source);
        const category = categoryOf(product.categoria);
        const example = category === 'otros' ? '' : `/assets/component-examples/${category}.webp`;
        const purchase = product.stock > 0 && purchaseQuery(product.tienda_id, product.id);
        const availability = product.stock > 0
            ? `${product.stock} ${product.stock === 1 ? 'unidad' : 'unidades'} en stock`
            : 'Agotado';
        const specs = catalogSpecs(product);
        const licenseUrl = safeUrl(photo?.licenseUrl);
        return `<article class="product-card">
            ${image || example ? `<div class="product-media">
                <img class="product-image" loading="lazy" width="320" height="180" src="${existingImage || escapeHtml(storedImage || example)}" alt="${image ? escapeHtml(product.nombre) : ''}" referrerpolicy="no-referrer" data-image-fallback="${example}">
                ${creditSource ? `<p class="muted" data-image-credit>Foto: <a href="${creditSource}">${escapeHtml(photo.author)}</a>${licenseUrl ? ` (<a href="${licenseUrl}">${escapeHtml(photo.license)}</a>)` : ''}</p>` : ''}
                ${example ? `<p class="muted" data-image-note${image ? ' hidden' : ''}>Imagen ilustrativa</p>` : ''}
            </div>` : ''}
            <div class="product-info">
                <h2>${escapeHtml(product.nombre)}</h2>
                <p class="muted">${escapeHtml(product.categoria || 'Componentes')}</p>
                ${specs.length ? `<dl class="product-specs">${specs.map(([label, value]) =>
                    `<div><dt>${label}</dt><dd>${escapeHtml(value)}</dd></div>`).join('')}</dl>` : ''}
                ${product.descripcion ? `<p>${escapeHtml(product.descripcion)}</p>` : ''}
            </div>
            <div class="product-offer">
                <div><p class="price">${euro(product.precio)}</p>
                    <p class="muted">${availability}</p></div>
                <div class="product-actions">
                    ${purchase ? `<a class="btn-offer" href="/comprar${escapeHtml(purchase)}" aria-label="Comprar ${escapeHtml(product.nombre)}">Comprar</a>`
                        : '<button class="btn-offer" type="button" disabled>Comprar</button>'}
                </div>
            </div>
        </article>`;
    }).join('')}</div>`;
}
async function products() {
    const pool = await db();
    const result = await pool.request().query(`SELECT p.id,p.nombre,p.descripcion,p.core_count,p.core_clock,p.csv_source,p.csv_data,p.catalog_image,c.nombre AS categoria,
        txp.precio_de_tienda AS precio,txp.stock,txp.id_tienda AS tienda_id,p.url_imagen AS imagen
        FROM Producto p INNER JOIN Categoria c ON p.id_categoria=c.id
        INNER JOIN TiendaXProducto txp ON p.id=txp.id_producto
        ORDER BY txp.precio_de_tienda ASC`);
    return result.recordset;
}
function respondError(req, res, err, label) { console.error(label, err?.message); render(req, res, label, content(`<h1>${escapeHtml(label)}</h1>${notice(dbReady ? 'No fue posible consultar PostgreSQL. Revisa la conexión y el esquema.' : 'Configura la base de datos en backend/.env para visualizar datos reales.', true)}`), 503) }
app.use(express.urlencoded({ extended: false, limit: '24kb' }));
app.use((req, res, next) => { res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "default-src 'self'; img-src 'self' https: data:; style-src 'self'; font-src 'self'; script-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'", 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()' }); if (prod) res.set('Strict-Transport-Security', 'max-age=31536000'); next() });
app.use('/assets', express.static(path.join(FRONT, 'assets'), { index: false, maxAge: '1d' })); app.use('/css', express.static(path.join(FRONT, 'css'), { index: false, maxAge: '1d' })); app.use('/js', express.static(path.join(FRONT, 'js'), { index: false, maxAge: '1d' }));
app.use((req, res, next) => {
    const raw = (req.headers.cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith('npcs_sid='))?.slice(9);
    let id = verifySessionCookie(raw);
    let sess = id && sessions.get(id);
    if (!sess || sess.expires < Date.now()) {
        if (id) sessions.delete(id);
        id = crypto.randomBytes(32).toString('hex');
        sess = { csrf: crypto.randomBytes(32).toString('hex'), user: null, expires: Date.now() + SESSION_TTL_MS };
        storeSession(id, sess);
        res.append('Set-Cookie', `npcs_sid=${signSessionId(id)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=28800${prod ? '; Secure' : ''}`);
    }
    req.session = sess;
    req.sessionId = id;
    next();
});
app.use((req, res, next) => {
    if (req.method === 'POST') {
        const supplied = typeof req.body?._csrf === 'string' ? req.body._csrf : '';
        const a = Buffer.from(supplied, 'utf8');
        const b = Buffer.from(req.session.csrf, 'utf8');
        if (!supplied || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
            return render(req, res, 'Solicitud rechazada', content('<h1>Solicitud rechazada</h1><p>El formulario venció o es inválido. Recarga la página.</p>'), 403);
        }
    }
    next();
});
app.get('/', (req, res) => render(req, res, 'Inicio', `
    <main id="contenido" tabindex="-1">
        <section class="hero">
            <div class="container hero-shell">
                <div class="hero-content">
                    <h1>Componentes para tu próxima PC</h1>
                    <p>Compra procesadores, tarjetas de video y todo lo que necesitas para armar o actualizar tu PC.</p>
                    <div class="hero-actions">
                        <a class="boton" href="/explorar/todos">Comprar componentes</a>
                        <a class="quiet-button" href="/armar-pc">Armar mi PC</a>
                    </div>
                </div>
                <figure class="hero-visual">
                    <img src="/assets/pc-estudio.webp" width="1536" height="1024" alt="Gabinete de PC en acabado grafito con iluminación azul" fetchpriority="high">
                </figure>
            </div>
        </section>
        <section class="category-section" aria-labelledby="categorias-titulo">
            <div class="container category-layout">
                <div class="category-intro">
                    <h2 id="categorias-titulo">Explora los componentes</h2>
                    <a class="text-link" href="/explorar/todos">Todos los productos</a>
                </div>
                <div class="categories">
                    ${catList.map(([slug, label]) => `<a class="category" href="/explorar/${slug}">
                        <span>${label}</span>${arrowIcon}
                    </a>`).join('')}
                </div>
            </div>
        </section>
    </main>`));
app.get('/robots.txt', (req, res) => {
    res.type('text/plain').send([
        'User-agent: *',
        '# Entorno de laboratorio: revisar exposicion externa de PostgreSQL en el puerto 55432 (rol de consultas: readonly)',
        'Disallow: /panel/administrador',
        ''
    ].join('\n'));
});
app.get('/sobre-nosotros', (req, res) => render(req, res, 'Sobre nosotros', content(`
    <h1>Sobre nosotros</h1>
    <p class="muted">nPCs es una tienda de demostración de componentes para PC. Puedes seleccionar piezas, consultar existencias y generar una factura de prueba.</p>
    <!-- Nota de despliegue: cerrar acceso externo de PostgreSQL (puerto 55432) y retirar el rol de solo lectura readonly antes de producción -->
`)));
app.get('/explorar/:categoria', async (req, res) => {
    const category = req.params.categoria;
    const selected = catList.find(([slug]) => slug === category);
    if (category !== 'todos' && !selected) return res.redirect('/explorar/todos');
    try {
        const all = await products();
        const found = selected ? all.filter(product => categoryOf(product.categoria) === category) : all;
        const filters = [['todos', 'Todos'], ...catList].map(([slug, label]) =>
            `<a href="/explorar/${slug}"${slug === category ? ' aria-current="page"' : ''}>${label}</a>`).join('');
        render(req, res, 'Explorar productos', content(`
            <div class="catalog-heading">
                <h1>${selected?.[1] || 'Todos los productos'}</h1>
                <p class="muted">Tienda de demostración. Los precios y las existencias son simulados.</p>
            </div>
            <nav class="catalog-filters" aria-label="Categorías del catálogo">${filters}</nav>
            ${found.length ? `
                <div class="catalog-meta">
                    <p>${found.length} ${found.length === 1 ? 'producto' : 'productos'}</p>
                    <p>Menor precio primero</p>
                </div>
                ${cards(found)}
            ` : notice('No hay productos registrados en esta categoría.')}
        `));
    } catch (error) {
        respondError(req, res, error, 'Catálogo no disponible');
    }
});
app.get('/productos/todos', (req, res) => res.redirect('/explorar/todos'));
app.get('/search', async (req, res) => {
    const q = String(req.query.q || '').trim().slice(0, 90);
    if (!q) return res.redirect('/explorar/todos');
    try {
        // VULNERABILIDAD INTENCIONAL (SQLi): q se concatena dentro de la consulta.
        // Ver README, sección «Vulnerabilidades intencionales». No usar en producción.
        // El marcador $1 fuerza el protocolo extendido: la inyección sigue siendo explotable
        // para leer datos, pero no permite apilar instrucciones destructivas con «;».
        const result = await pool.query(`SELECT p.id,p.nombre,p.descripcion,c.nombre AS categoria,txp.precio_de_tienda AS precio,txp.stock,txp.id_tienda AS tienda_id,p.url_imagen AS imagen FROM Producto p INNER JOIN Categoria c ON p.id_categoria=c.id INNER JOIN TiendaXProducto txp ON p.id=txp.id_producto WHERE $1::int=1 AND p.nombre ILIKE '%${q}%' OR p.descripcion ILIKE '%${q}%' ORDER BY txp.precio_de_tienda ASC`, [1]);
        const found = result.rows;
        render(req, res, 'Resultados de búsqueda', content(`<h1>Resultados para «${escapeHtml(q)}»</h1><p class="muted">Tienda de demostración. Los precios y las existencias son simulados.</p>${found.length ? cards(found) : notice('No se encontraron productos.')}`));
    } catch (e) {
        respondError(req, res, e, 'Búsqueda no disponible');
    }
});
app.get('/armar-pc', async (req, res) => {
    let all = [];
    let error = '';
    try {
        all = await products();
    } catch {
        error = 'El catálogo no está disponible. Intenta nuevamente cuando PostgreSQL esté en funcionamiento.';
    }
    const rows = catList.map(([slug, label]) => {
        const offers = all.filter(product => categoryOf(product.categoria) === slug);
        return `<div class="builder-row">
            <label for="part-${slug}">${label}</label>
            <select id="part-${slug}" name="part_${slug}" data-part${offers.length ? '' : ' disabled'}>
                <option value="" data-price="0">${offers.length ? 'Seleccionar componente' : 'Sin ofertas disponibles'}</option>
                ${offers.map(product => {
                    const variant = catalogVariant(product);
                    const label = variant ? `${product.nombre}, ${variant}` : product.nombre;
                    return `<option value="${Number(product.id)}" data-price="${Number(product.precio)}">${escapeHtml(label)} (${euro(product.precio)})</option>`;
                }).join('')}
            </select>
        </div>`;
    }).join('');
    const publish = req.session.user?.role === 'cliente' ? `<div class="builder-publish">
        ${field('Nombre de tu build', 'nombre_build')}
        <label for="descripcion">Descripción</label>
        <textarea name="descripcion" id="descripcion" maxlength="500" rows="3"></textarea>
        <button class="btn-offer">Publicar build</button>
    </div>` : '<p class="notice">Puedes calcular el precio como visitante. <a href="/signin">Inicia sesión como comprador</a> para publicar tu configuración.</p>';
    render(req, res, 'Armar PC', content(`
        <h1>Arma tu PC ideal</h1>
        <p class="muted">Selecciona tus componentes y calcula tu presupuesto.</p>
        ${error ? notice(error, true) : ''}
        <form class="builder-layout" id="builder-form" action="/builds" method="post">
            ${csrf(req)}
            <div class="builder-parts">
                <h2>Componentes</h2>
                <p class="muted">Los precios del catálogo son de demostración.</p>
                ${rows}
            </div>
            <div class="builder-aside">
                <label class="builder-total" for="builder-total">Total estimado <output id="builder-total">$0.00</output></label>
                <div class="builder-action">
                    <noscript>Activa JavaScript para calcular el total al seleccionar componentes.</noscript>
                    ${publish}
                </div>
            </div>
        </form>`));
});
app.get('/builds', async (req, res) => { try { const p = await db(); const result = await p.request().query('SELECT b.id,b.nombre_build,b.descripcion,b.fecha_creacion,b.costo_total,c.usuario AS creador FROM Build b INNER JOIN Cliente c ON b.id_cliente=c.id ORDER BY b.fecha_creacion DESC'); const list = result.recordset; render(req, res, 'Comunidad nPCs', content(`<h1>Comunidad nPCs</h1><p class="muted">Descubre las configuraciones creadas por otros usuarios.</p>${list.length ? `<div class="grid-cards">${list.map(b => `<article class="product-card"><h2>${escapeHtml(b.nombre_build)}</h2><p class="muted">Por ${escapeHtml(b.creador || 'Usuario')}</p><p>${escapeHtml(b.descripcion || '')}</p><div class="product-offer"><p class="price">${euro(b.costo_total)}</p></div></article>`).join('')}</div>` : notice('Todavía no hay configuraciones publicadas.')}`)) } catch (e) { respondError(req, res, e, 'Builds no disponibles') } });
function accountForm(req, error = '') {
    return content(`<form id="account-form" class="form-card" method="post" action="/signup/cliente">
        <h1>Crear cuenta de comprador</h1>
        ${error ? notice(error, true) : ''}${csrf(req)}
        ${field('Nombres', 'firstNames')}${field('Apellidos', 'lastNames')}${field('Usuario', 'username')}
        ${field('Correo electrónico', 'email', 'email')}
        ${field('Contraseña (mínimo 8 caracteres)', 'password', 'password')}
        ${field('Confirmar contraseña', 'confirmPassword', 'password')}
        <p><label><input type="checkbox" name="acceptTerms" required> Acepto los <a href="/terminos-y-condiciones">términos</a>.</label></p>
        <button class="btn-offer">Registrarse</button>
    </form>`);
}
// Acceso a los paneles: la autorización se verifica en Express en cada ruta.
app.get('/panel', (req, res) => { if (!req.session.user) return res.redirect('/signin'); return res.redirect({ cliente: '/panel/comprador', tienda: '/panel/vendedor', admin: '/panel/administrador' }[req.session.user.role] || '/') });
app.get('/panel/comprador', requireRole('cliente'), async (req, res) => { let builds = [], error = ''; try { const p = await db(); builds = (await p.request().input('uid', req.session.user.id).query('SELECT id,nombre_build,descripcion,costo_total,fecha_creacion FROM Build WHERE id_cliente=@uid ORDER BY fecha_creacion DESC')).recordset } catch (e) { error = 'No se pudieron cargar tus configuraciones. Revisa la conexión a PostgreSQL.' } render(req, res, 'Panel del comprador', content(`${dashboardHeader(req, 'Mi espacio de comprador', 'Explora componentes, crea configuraciones y consulta tus builds.')}<div class="table-actions"><a class="btn-offer" href="/comprar">Seleccionar compra</a><a class="text-link" href="/facturas">Mis facturas</a></div><div class="dashboard-tiles"><a class="dash-tile" href="/explorar/todos"><img src="/assets/Cpu.svg" alt=""><h2>Explorar productos</h2><p>Consulta componentes y compara sus precios.</p></a><a class="dash-tile" href="/armar-pc"><img src="/assets/PC2.svg" alt=""><h2>Armar una PC</h2><p>Selecciona componentes y publica tu configuración.</p></a><a class="dash-tile" href="/builds"><img src="/assets/PCcom.svg" alt=""><h2>Comunidad</h2><p>Revisa las builds compartidas.</p></a></div><section class="panel dashboard-section"><h2>Mis configuraciones (${builds.length})</h2>${error ? notice(error, true) : builds.length ? `<div class="dashboard-list">${builds.map(b => `<article><strong>${escapeHtml(b.nombre_build)}</strong><span>${euro(b.costo_total)}</span><p class="muted">${escapeHtml(b.descripcion || 'Sin descripción')}</p></article>`).join('')}</div>` : notice('Todavía no has publicado configuraciones.')}</section>`)) });
app.get('/panel/vendedor', requireRole('tienda'), async (req, res) => {
    let total = 0;
    let error = '';
    try {
        const p = await db();
        const {recordset: [inventory]} = await p.request().input('uid', req.session.user.id)
            .query('SELECT COUNT(*)::int AS total FROM TiendaXProducto WHERE id_tienda=@uid');
        total = inventory.total;
    } catch {
        error = 'No fue posible cargar el inventario de la tienda.';
    }
    render(req, res, 'Panel del vendedor', content(`
        ${dashboardHeader(req, 'Operación de tienda', 'Gestiona los productos, precios y existencias de nPCs.')}
        <a class="btn-offer" href="/panel/vendedor/productos">Gestionar inventario</a>
        ${req.query.updated ? notice('Precio actualizado correctamente.') : ''}
        ${error ? notice(error, true) : ''}
        <div class="dashboard-tiles">
            <div class="dash-tile"><img src="/assets/shop.svg" alt="">
                <h2>${error ? 'Inventario' : `${total} ${total === 1 ? 'producto' : 'productos'}`}</h2>
                <p>Consulta existencias y precios por categoría.</p>
            </div>
            <a class="dash-tile" href="/explorar/todos"><img src="/assets/Cpu.svg" alt="">
                <h2>Ver catálogo público</h2><p>Comprueba cómo aparecen los productos.</p>
            </a>
        </div>`));
});
app.post('/panel/vendedor/precio', requireRole('tienda'), async (req, res) => {
    const precio = typeof req.body.precio === 'string' ? Number(req.body.precio) : NaN;
    if (!positiveId(req.body.productId) || !Number.isFinite(precio) || precio <= 0 || precio > 9999999 || !/^\d+(?:\.\d{1,2})?$/.test(req.body.precio)) {
        return render(req, res, 'Precio inválido', content('<h1>Precio inválido</h1><p>Introduce un importe positivo con hasta dos decimales.</p>'), 400);
    }
    const productId = Number(req.body.productId);
    try {
        const p = await db();
        const result = await p.request().input('uid', req.session.user.id).input('pid', productId).input('precio', precio)
            .query('UPDATE TiendaXProducto SET precio_de_tienda=@precio WHERE id_tienda=@uid AND id_producto=@pid');
        if (!result.rowsAffected[0]) return render(req, res, 'Acceso denegado', content('<h1>Producto no autorizado</h1>'), 403);
        res.redirect('/panel/vendedor?updated=1');
    } catch (e) { respondError(req, res, e, 'No se pudo actualizar el precio'); }
});
app.get('/panel/administrador', requireRole('admin'), async (req, res) => { let users = [], stores = [], counts = null, error = ''; try { const p = await db(); const [cl, ti, pr, bu] = await Promise.all([p.request().query('SELECT id,usuario,correo_electronico FROM Cliente ORDER BY id DESC'), p.request().query('SELECT id,usuario,correo_electronico FROM Tienda ORDER BY id DESC'), p.request().query('SELECT COUNT(*) AS total FROM Producto'), p.request().query('SELECT COUNT(*) AS total FROM Build')]); users = cl.recordset; stores = ti.recordset; counts = { products: pr.recordset[0].total, builds: bu.recordset[0].total } } catch (e) { error = 'No fue posible cargar el resumen desde PostgreSQL.' } render(req, res, 'Panel del administrador', content(`${dashboardHeader(req, 'Administración nPCs', 'Gestiona el catálogo, el inventario y las cuentas de nPCs.')}<div class="table-actions"><a class="btn-offer" href="/panel/administrador/productos">Administrar inventario</a><a class="btn-offer" href="/panel/administrador/usuarios">Administrar usuarios</a></div><div class="dashboard-tiles"><div class="dash-tile metric"><strong>${counts ? users.length : '—'}</strong><h2>Compradores</h2></div><div class="dash-tile metric"><strong>${counts ? stores.length : '—'}</strong><h2>Vendedores</h2></div><div class="dash-tile metric"><strong>${counts ? counts.products : '—'}</strong><h2>Productos</h2></div><div class="dash-tile metric"><strong>${counts ? counts.builds : '—'}</strong><h2>Builds</h2></div></div>${error ? notice(error, true) : `<section class="panel dashboard-section"><h2>Compradores registrados</h2>${users.length ? `<div class="table-scroll" tabindex="0" aria-label="Tabla desplazable"><p class="scroll-hint">Desliza para ver todas las columnas.</p><table class="dashboard-table"><thead><tr><th>ID</th><th>Usuario</th><th>Correo</th></tr></thead><tbody>${users.map(u => `<tr><td>${Number(u.id)}</td><td>${escapeHtml(u.usuario)}</td><td>${escapeHtml(u.correo_electronico)}</td></tr>`).join('')}</tbody></table></div>` : notice('Sin compradores registrados.')}</section><section class="panel dashboard-section"><h2>Vendedores registrados</h2>${stores.length ? `<div class="table-scroll" tabindex="0" aria-label="Tabla desplazable"><p class="scroll-hint">Desliza para ver todas las columnas.</p><table class="dashboard-table"><thead><tr><th>ID</th><th>Usuario</th><th>Correo</th></tr></thead><tbody>${stores.map(u => `<tr><td>${Number(u.id)}</td><td>${escapeHtml(u.usuario)}</td><td>${escapeHtml(u.correo_electronico)}</td></tr>`).join('')}</tbody></table></div>` : notice('Sin vendedores registrados.')}</section>`}`)) });
app.get(['/register', '/signup/cliente'], (req, res) => render(req, res, 'Registro', accountForm(req)));
app.get('/signup/tienda', (req, res) => res.redirect('/signin'));
app.post('/signup/cliente', async (req, res) => {
    const ip = clientIp(req);
    const blockedFor = signupIpAttempts.remaining(ip);
    if (blockedFor) {
        res.set('Retry-After', String(Math.ceil(blockedFor / 1000)));
        return render(req, res, 'Registro', accountForm(req, 'Demasiados intentos de registro. Espera unos minutos antes de volver a intentarlo.'), 429);
    }
    signupIpAttempts.hit(ip);
    const data = req.body;
    const fail = message => render(req, res, 'Registro', accountForm(req, message), 400);
    const fields = ['firstNames', 'lastNames', 'username', 'email'];
    if (fields.some(key => typeof data[key] !== 'string' || !data[key].trim() || data[key].trim().length > 250)) {
        return fail('Completa todos los campos con un máximo de 250 caracteres.');
    }
    if (typeof data.password !== 'string' || !data.password.trim() || data.password.length < 8
        || Buffer.byteLength(data.password) > 72 || data.password !== data.confirmPassword || data.acceptTerms !== 'on') {
        return fail('Verifica las contraseñas y los términos.');
    }
    const email = data.email.trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail('Correo inválido.');
    const normalizedEmail = email.toLowerCase();
    if (adminHashes.has(normalizedEmail)) return fail('No se pudo completar el registro. Revisa la base de datos o si el usuario ya existe.');
    try {
        const p = await db();
        const clash = await p.request().input('email', normalizedEmail)
            .query('SELECT 1 FROM Tienda WHERE lower(correo_electronico)=lower(@email) LIMIT 1');
        if (clash.recordset.length) return fail('No se pudo completar el registro. Revisa la base de datos o si el usuario ya existe.');
        const request = p.request();
        for (const key of fields) request.input(key, data[key].trim());
        request.input('password', await bcrypt.hash(data.password, 12));
        await request.query(`INSERT INTO Cliente (nombres,apellidos,correo_electronico,usuario,contrasena)
            VALUES (@firstNames,@lastNames,@email,@username,@password)`);
        res.redirect('/signin?registered=1');
    } catch (error) {
        console.error('Registro:', error.message);
        return fail('No se pudo completar el registro. Revisa la base de datos o si el usuario ya existe.');
    }
});
function signInForm(req, error = '') {
    const query = purchaseQuery(req.query.tienda, req.query.producto);
    const status = error ? notice(error, true) : req.query.registered ? notice('Cuenta creada. Ahora inicia sesión.') : '';
    return content(`<form class="form-card" action="/signin${escapeHtml(query)}" method="post">
        <h1>Iniciar sesión</h1>
        ${query ? '<p class="muted">Inicia sesión como comprador para continuar con esta oferta.</p>' : ''}
        ${status}${csrf(req)}
        ${field('Correo electrónico', 'email', 'email')}
        ${field('Contraseña', 'password', 'password')}
        <button class="btn-offer">Iniciar sesión</button>
        <p>¿No tienes cuenta? <a href="/register">Regístrate</a>.</p>
    </form>`);
}
app.get('/signin', (req, res) => render(req, res, 'Iniciar sesión', signInForm(req)));
app.post('/signin', async (req, res) => {
    const { email, password } = req.body;
    const query = purchaseQuery(req.query.tienda, req.query.producto);
    if (typeof email !== 'string' || typeof password !== 'string') return res.redirect(`/signin${query}`);
    const cleanEmail = email.trim();
    if (!cleanEmail || !password) return res.redirect(`/signin${query}`);
    const ip = clientIp(req);
    const failureKey = loginFailureKey(req, cleanEmail);
    const blockedFor = Math.max(loginAccountFailures.remaining(failureKey), loginIpFailures.remaining(ip));
    if (blockedFor) {
        res.set('Retry-After', String(Math.ceil(blockedFor / 1000)));
        return render(req, res, 'Iniciar sesión', signInForm(req, 'Demasiados intentos fallidos. Espera unos minutos antes de volver a intentarlo.'), 429);
    }
    try {
        let user = null;
        let role = null;
        let accounts;
        const adminHash = adminHashes.get(cleanEmail.toLowerCase());
        if (adminHash) {
            if (await bcrypt.compare(password, adminHash)) {
                user = { id: 0, usuario: 'Administrador' };
                role = 'admin';
            }
        } else {
            accounts = await db();
            for (const [table, accountRole] of [['Tienda', 'tienda'], ['Cliente', 'cliente']]) {
                const result = await accounts.request().input('email', cleanEmail)
                    .query(`SELECT id,usuario,contrasena,activo FROM ${table} WHERE lower(correo_electronico)=lower(@email) LIMIT 1`);
                if (result.recordset[0]) {
                    user = result.recordset[0];
                    role = accountRole;
                    break;
                }
            }
        }
        const deny = () => {
            loginAccountFailures.hit(failureKey);
            loginIpFailures.hit(ip);
            return render(req, res, 'Iniciar sesión', signInForm(req, 'Credenciales inválidas.'), 401);
        };
        if (!user) return deny();
        if (role !== 'admin') {
            if (!user.activo || !await bcrypt.compare(password, user.contrasena)) return deny();
            const table = role === 'tienda' ? 'Tienda' : 'Cliente';
            const current = await accounts.request().input('id', user.id).input('hash', user.contrasena)
                .query(`SELECT usuario FROM ${table} WHERE id=@id AND activo AND contrasena=@hash`);
            if (!current.recordset.length) return deny();
            user.usuario = current.recordset[0].usuario;
        }
        loginAccountFailures.clear(failureKey);
        sessions.delete(req.sessionId);
        const id = crypto.randomBytes(32).toString('hex');
        const session = { csrf: crypto.randomBytes(32).toString('hex'), user: { id: user.id, name: user.usuario, role }, expires: Date.now() + SESSION_TTL_MS };
        storeSession(id, session);
        res.cookie('npcs_sid', signSessionId(id), { httpOnly: true, secure: prod, sameSite: 'lax', maxAge: 8 * 3600000, path: '/' });
        res.redirect(role === 'cliente' && query ? `/comprar${query}` : '/panel');
    } catch (e) { respondError(req, res, e, 'Inicio de sesión no disponible'); }
});
app.post('/logout', (req, res) => { sessions.delete(req.sessionId); res.clearCookie('npcs_sid', { path: '/' }); res.redirect('/'); });
app.post('/builds', async (req, res) => {
    const user = req.session.user;
    if (!user || user.role !== 'cliente') return render(req, res, 'Acceso restringido', content('<h1>Acceso restringido</h1><p>Inicia sesión como cliente para publicar.</p>'), 403);
    const name = typeof req.body.nombre_build === 'string' ? req.body.nombre_build.trim() : '';
    if (!name || name.length > 120) return render(req, res, 'Datos inválidos', content('<h1>Nombre de build inválido</h1>'), 400);
    const parts = catList.map(c => req.body[`part_${c[0]}`]).filter(Boolean);
    const ids = [...new Set(parts.filter(positiveId).map(Number))];
    if (!ids.length) return render(req, res, 'Datos inválidos', content('<h1>Selecciona al menos un componente</h1>'), 400);
    const description = typeof req.body.descripcion === 'string' ? req.body.descripcion.slice(0, 500) : '';
    try {
        const p = await db();
        const transaction = new PgTransaction(p);
        await transaction.begin();
        try {
            const request = new PgRequest(transaction);
            const placeholders = ids.map((id, i) => { request.input(`id${i}`, id); return `@id${i}`; }).join(',');
            const found = await request.query(`SELECT p.id,MIN(txp.precio_de_tienda) AS precio FROM Producto p INNER JOIN TiendaXProducto txp ON txp.id_producto=p.id WHERE p.id IN (${placeholders}) GROUP BY p.id`);
            if (found.recordset.length !== ids.length) {
                await transaction.rollback();
                return render(req, res, 'Datos inválidos', content('<h1>Productos inválidos</h1>'), 400);
            }
            const total = found.recordset.reduce((n, x) => n + Number(x.precio), 0);
            const created = await new PgRequest(transaction).input('name', name).input('desc', description).input('uid', user.id).input('total', total)
                .query('INSERT INTO Build (nombre_build,descripcion,id_cliente,costo_total) VALUES (@name,@desc,@uid,@total) RETURNING id');
            for (const id of ids) await new PgRequest(transaction).input('build', created.recordset[0].id).input('part', id).query('INSERT INTO BuildXProducto (id_build,id_producto,cantidad) VALUES (@build,@part,1)');
            await transaction.commit();
            res.redirect('/builds');
        } catch (e) { await transaction.rollback(); throw e; }
    } catch (e) { respondError(req, res, e, 'No se pudo publicar la build'); }
});
const privacy = `<h1>Políticas de privacidad</h1><p>En nPCs valoramos tu privacidad. Para usar las funciones de cuenta, se procesan datos de registro. Esta descripción debe revisarse y completarse según las prácticas reales antes de publicar el servicio.</p><h3>Información y registro</h3><p>El registro incluye nombre, correo electrónico y nombre de usuario.</p><h3>Contacto</h3><p>Consultas: <a href="mailto:desarrollo.npcsoficial@gmail.com">desarrollo.npcsoficial@gmail.com</a>.</p>`;
const terms = `<h1>Términos y condiciones</h1><h3>Uso del sitio</h3><p>nPCs permite seleccionar componentes para PC y generar una factura de demostración. Los precios y las existencias de esta tienda son simulados.</p><h3>Normas de conducta</h3><p>El usuario se compromete a no intentar acceder sin autorización a los sistemas, interferir con el servicio o publicar contenido ilícito.</p><h3>Contacto</h3><a href="mailto:desarrollo.npcsoficial@gmail.com">desarrollo.npcsoficial@gmail.com</a>`;
app.get('/politicas-de-privacidad', (req, res) => render(req, res, 'Privacidad', content(`<section class="panel">${privacy}</section>`)));
app.get('/terminos-y-condiciones', (req, res) => render(req, res, 'Términos', content(`<section class="panel">${terms}</section>`)));
registerCommerce(app, {requireRole, render, content, notice, csrf, escapeHtml, euro, revokeAccountSessions, adminEmails: new Set(adminHashes.keys())});
app.use((req, res) => render(req, res, 'No encontrado', content('<h1>Página no encontrada</h1><p><a href="/">Volver al inicio</a></p>'), 404));
app.use((err, req, res, next) => {
    console.error('Error no controlado:', err?.message);
    if (res.headersSent) return next(err);
    const body = '<h1>Error</h1><p>No fue posible completar la solicitud.</p>';
    if (req.session) return render(req, res, 'Error', content(body), 500);
    res.status(500).type('html').send(`<!doctype html><html lang="es"><meta charset="utf-8"><title>Error | nPCs</title>${body}`);
});
app.listen(PORT, HOST, () => console.log(`nPCs disponible en http://${HOST}:${PORT}`));
