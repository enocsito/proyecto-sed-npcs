import bcrypt from 'bcrypt';
import {randomUUID} from 'node:crypto';
import {pool} from './database.js';

export const positiveId = value => (typeof value === 'string' || typeof value === 'number')
    && /^[1-9]\d*$/.test(String(value)) && Number(value) <= 2147483647;
const categoryQuery = id => positiveId(id) ? `?categoria=${id}` : '';

export function purchaseQuery(store, product) {
    return positiveId(store) && positiveId(product) ? `?tienda=${store}&producto=${product}` : '';
}

export function registerCommerce(app, helpers) {
    const {requireRole, render, content, notice, csrf, escapeHtml: escape, euro, revokeAccountSessions, adminEmails = new Set()} = helpers;
    const buyer = requireRole('cliente');
    const seller = requireRole('tienda');
    const administrator = requireRole('admin');
    const userTables = new Map([['cliente', 'cliente'], ['tienda', 'tienda']]);
    const urlIsValid = value => !value || /^https?:\/\//i.test(value) && URL.canParse(value);
    const imageUrlIsValid = value => {
        if (!value) return true;
        if (!URL.canParse(value)) return false;
        const parsed = new URL(value);
        return parsed.protocol === 'https:' || (parsed.protocol === 'http:' && parsed.hostname === 'cdna.pcpartpicker.com');
    };
    const wrapTable = table => `<div class="table-scroll" tabindex="0" aria-label="Tabla desplazable">
        <p class="scroll-hint">Desliza para ver todas las columnas.</p>${table}</div>`;
    const back = (href, label = 'Volver al panel') => `<a class="text-link" href="${href}">${label}</a>`;

    function failed(req, res, error) {
        console.error('Comercio:', error.message);
        let message = 'No fue posible completar la operación. Revisa los datos y la conexión con la base de datos.';
        let status = 503;
        if (error.code === '23505') {
            message = 'El usuario o correo ya está registrado. Elige otro valor.';
            status = 409;
        }
        if (error.code === '23503') {
            message = 'El registro tiene productos, configuraciones o facturas asociados. Conserva su historial o retira antes sus asociaciones.';
            status = 409;
        }
        if (error.publicMessage) {
            message = error.publicMessage;
            status = error.status || 400;
        }
        render(req, res, 'Revisa la operación', content(`<h1>Revisa la operación</h1>${notice(message, true)}${back('/panel')}`), status);
    }

    function invalid(message, status = 400) {
        const error = new Error(message);
        error.publicMessage = message;
        error.status = status;
        return error;
    }

    function input(label, name, value = '', type = 'text', extra = '') {
        return `<label for="${name}">${label}</label><input id="${name}" name="${name}" type="${type}" value="${escape(value)}" ${extra}>`;
    }

    async function inTransaction(operation) {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            const result = await operation(client);
            await client.query('COMMIT');
            return result;
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    }

    app.get('/comprar', (req, res, next) => {
        const query = purchaseQuery(req.query.tienda, req.query.producto);
        if (!req.session.user && query) return res.redirect(`/signin${query}`);
        next();
    }, buyer, async (req, res) => {
        try {
            const {tienda, producto} = req.query;
            const focused = Boolean(purchaseQuery(tienda, producto));
            if (!focused && (tienda !== undefined || producto !== undefined)) {
                throw invalid('La oferta seleccionada no es válida.');
            }
            const {rows} = await pool.query(`SELECT p.id, p.nombre, o.id_tienda AS tienda_id,
                o.precio_de_tienda, o.stock FROM tiendaxproducto o
                JOIN producto p ON p.id=o.id_producto
                WHERE o.stock > 0 AND ($1::int IS NULL OR (o.id_tienda=$1 AND o.id_producto=$2))
                ORDER BY p.nombre, p.id`, focused ? [tienda, producto] : [null, null]);
            function quantity(row) {
                const field = `quantity_${row.tienda_id}_${row.id}`;
                return `<label ${focused ? '' : 'class="sr-only" '}for="${field}">Cantidad <span class="sr-only">de ${escape(row.nombre)}</span></label>
                    <input class="quantity-input" id="${field}" name="${field}" type="number" min="${focused ? 1 : 0}"
                        max="${Math.min(row.stock, 99)}" step="1" value="${focused ? 1 : 0}"${focused ? ' required' : ''}>`;
            }
            const [offer] = rows;
            const selection = focused && offer ? `<section class="panel purchase-offer">
                <div><h2>${escape(offer.nombre)}</h2>
                    <p class="muted">${offer.stock} en stock</p></div>
                <p class="price">${euro(offer.precio_de_tienda)}</p>
                <div class="purchase-quantity">${quantity(offer)}</div>
            </section>` : wrapTable(`<table class="dashboard-table">
                <thead><tr><th>Producto</th><th>Precio</th><th>Stock</th><th>Cantidad</th></tr></thead>
                <tbody>${rows.map(row => `<tr><td>${escape(row.nombre)}</td>
                    <td>${euro(row.precio_de_tienda)}</td><td>${row.stock}</td><td>${quantity(row)}</td></tr>`).join('')}</tbody></table>`);
            render(req, res, 'Seleccionar compra', content(`
                <div class="dashboard-heading"><div><h1>Selecciona tu compra</h1>
                    <p class="muted">Compra de demostración. Al confirmar, se actualizarán las existencias y se generará tu factura académica.</p></div>
                    ${focused ? back('/explorar/todos', 'Volver al catálogo') : back('/facturas', 'Mis facturas')}</div>
                ${rows.length ? `<form method="post" action="/comprar">
                    ${csrf(req)}<input type="hidden" name="request_key" value="${randomUUID()}">
                    ${selection}
                    <button class="btn-offer">Generar factura</button>
                </form>` : `${notice(focused ? 'Esta oferta ya no tiene existencias para comprar.'
                    : 'Las tiendas aún no han confirmado existencias para comprar.')}${back(focused ? '/comprar' : '/explorar/todos', focused ? 'Ver productos disponibles' : 'Ver catálogo')}`}`));
        } catch (error) { failed(req, res, error); }
    });

    app.post('/comprar', buyer, async (req, res) => {
        try {
            if (!/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(String(req.body.request_key))) throw invalid('Recarga el formulario de compra e inténtalo de nuevo.');
            const selections = [];
            for (const [key, value] of Object.entries(req.body)) {
                if (!key.startsWith('quantity_')) continue;
                const match = /^quantity_([1-9]\d*)_([1-9]\d*)$/.exec(key);
                if (!match || !positiveId(match[1]) || !positiveId(match[2]) || !/^\d+$/.test(String(value)) || Number(value) > 99) throw invalid('Cada cantidad debe ser un entero entre 0 y 99.');
                if (Number(value) > 0) selections.push({store: Number(match[1]), product: Number(match[2]), quantity: Number(value)});
            }
            if (!selections.length || selections.length > 100) throw invalid('Selecciona entre uno y cien productos con existencias.');
            selections.sort((a, b) => a.product - b.product || a.store - b.store);
            const invoiceId = await inTransaction(async client => {
                const created = await client.query(`INSERT INTO factura (id_cliente, comprador_nombre, request_key)
                    SELECT id, usuario, $2::uuid FROM cliente WHERE id=$1 AND activo
                    ON CONFLICT (id_cliente,request_key) DO NOTHING RETURNING id`, [req.session.user.id, req.body.request_key]);
                if (!created.rows.length) {
                    const existing = await client.query('SELECT id FROM factura WHERE id_cliente=$1 AND request_key=$2', [req.session.user.id, req.body.request_key]);
                    if (!existing.rows.length) throw invalid('La cuenta del comprador ya no está disponible.', 403);
                    return existing.rows[0].id;
                }
                const id = created.rows[0].id;
                for (const selected of selections) {
                    await client.query('SELECT id FROM producto WHERE id=$1 FOR KEY SHARE', [selected.product]);
                    const offer = await client.query(`SELECT p.nombre,o.precio_de_tienda,o.stock
                        FROM tiendaxproducto o JOIN producto p ON p.id=o.id_producto
                        WHERE o.id_tienda=$1 AND o.id_producto=$2 FOR UPDATE OF o`, [selected.store, selected.product]);
                    const row = offer.rows[0];
                    if (!row || row.stock === null || row.stock < selected.quantity) throw invalid('Las existencias cambiaron. Revisa las cantidades antes de volver a comprar.', 409);
                    await client.query('UPDATE tiendaxproducto SET stock=stock-$1 WHERE id_tienda=$2 AND id_producto=$3', [selected.quantity, selected.store, selected.product]);
                    await client.query(`INSERT INTO factura_detalle
                        (id_factura,id_producto,id_tienda,producto_nombre,tienda_nombre,precio_unitario,cantidad,subtotal)
                        VALUES ($1,$2,$3,$4,'nPCs',$5,$6,$5::numeric*$6::integer)`, [id, selected.product, selected.store, row.nombre, row.precio_de_tienda, selected.quantity]);
                }
                await client.query('UPDATE factura SET total=(SELECT SUM(subtotal) FROM factura_detalle WHERE id_factura=$1) WHERE id=$1', [id]);
                return id;
            });
            res.redirect(`/facturas/${invoiceId}`);
        } catch (error) { failed(req, res, error); }
    });

    app.get('/facturas', buyer, async (req, res) => {
        try {
            const {rows} = await pool.query('SELECT id,fecha_creacion,total FROM factura WHERE id_cliente=$1 ORDER BY id DESC', [req.session.user.id]);
            const invoices = rows.map(row => `<tr><td>#${row.id}</td>
                <td>${escape(new Date(row.fecha_creacion).toLocaleDateString('es-SV', {timeZone: 'America/El_Salvador'}))}</td>
                <td>${euro(row.total)}</td><td><a href="/facturas/${row.id}">Ver factura</a></td></tr>`).join('');
            const table = `<table class="dashboard-table"><thead><tr><th>Factura</th><th>Fecha</th><th>Total</th><th>Detalle</th></tr></thead>
                <tbody>${invoices}</tbody></table>`;
            render(req, res, 'Mis facturas', content(`<div class="dashboard-heading"><h1>Mis facturas</h1>
                <a class="btn-offer" href="/comprar">Seleccionar productos</a></div>
                ${rows.length ? wrapTable(table) : notice('Todavía no has generado facturas.')}`));
        } catch (error) { failed(req, res, error); }
    });

    app.get('/facturas/:id', buyer, async (req, res) => {
        try {
            if (!positiveId(req.params.id)) throw invalid('Factura no encontrada.', 404);
            const invoice = (await pool.query('SELECT id,comprador_nombre,fecha_creacion,total FROM factura WHERE id=$1 AND id_cliente=$2', [req.params.id, req.session.user.id])).rows[0];
            if (!invoice) throw invalid('Factura no encontrada.', 404);
            const {rows} = await pool.query(`SELECT producto_nombre, tienda_nombre, precio_unitario, cantidad, subtotal
                FROM factura_detalle WHERE id_factura=$1 ORDER BY id`, [invoice.id]);
            const details = rows.map(row => `<tr>
                <td>${escape(row.producto_nombre)}</td><td>${escape(row.tienda_nombre)}</td><td>${euro(row.precio_unitario)}</td>
                <td>${row.cantidad}</td><td>${euro(row.subtotal)}</td>
            </tr>`).join('');
            const table = wrapTable(`<table class="dashboard-table">
                <thead><tr><th>Producto</th><th>Tienda</th><th>Precio unitario</th><th>Cantidad</th><th>Subtotal</th></tr></thead>
                <tbody>${details}</tbody></table>`);
            render(req, res, `Factura ${invoice.id}`, content(`<article class="invoice">
                <div class="dashboard-heading"><div><h1>Factura #${invoice.id}</h1>
                <p>${escape(new Date(invoice.fecha_creacion).toLocaleString('es-SV', {timeZone: 'America/El_Salvador'}))}</p></div>
                ${back('/facturas', 'Mis facturas')}</div>
                <p>Comprador ${escape(invoice.comprador_nombre)}</p>
                ${table}<p class="builder-total">Total ${euro(invoice.total)}</p>
                <p class="muted">Comprobante académico de selección de productos. Sin cobro ni validez fiscal.</p>
                <button type="button" class="btn-offer" data-print hidden>Imprimir factura</button>
            </article>`));
        } catch (error) { failed(req, res, error); }
    });

    async function productForm(req, res, admin, existing = null) {
        const categories = (await pool.query('SELECT id,nombre FROM categoria ORDER BY nombre')).rows;
        const stores = admin ? (await pool.query('SELECT id,usuario FROM tienda ORDER BY usuario')).rows : [];
        const base = admin ? '/panel/administrador/productos' : '/panel/vendedor/productos';
        const row = existing || {};
        const action = existing ? `${base}/${row.id}/editar` : `${base}/nuevo`;
        const requestedCategory = positiveId(req.query.categoria)
            ? categories.find(category => category.id === Number(req.query.categoria))
            : undefined;
        const categoryId = row.id_categoria ?? requestedCategory?.id;
        const categoryOptions = categories.map(category =>
            `<option value="${category.id}"${category.id === categoryId ? ' selected' : ''}>${escape(category.nombre)}</option>`).join('');
        const defaultSeller = !existing && stores.length === 1 ? stores[0].id : null;
        const assignedSeller = row.id_tienda ?? defaultSeller;
        const storeOptions = stores.map(store => `<option value="${store.id}"${store.id === assignedSeller ? ' selected' : ''}>${escape(store.usuario)}</option>`).join('');
        const storeField = admin ? `<label for="id_tienda">Vendedor responsable</label>
            <select id="id_tienda" name="id_tienda"><option value="">Guardar como borrador</option>${storeOptions}</select>` : '';
        render(req, res, existing ? 'Editar producto' : 'Nuevo producto', content(`
            ${back(base + categoryQuery(categoryId), 'Volver al inventario')}
            <form class="form-card product-editor" method="post" action="${action}">
                <h1>${existing ? 'Editar producto' : 'Nuevo producto'}</h1>${csrf(req)}
                ${existing ? `<input type="hidden" name="inventario_original" value="${row.id_tienda ?? ''}:${row.stock ?? ''}">` : ''}
                ${input('Nombre', 'nombre', row.nombre, 'text', 'required maxlength="250"')}
                <label for="descripcion">Descripción</label>
                <textarea id="descripcion" name="descripcion" maxlength="2000" rows="4">${escape(row.descripcion || '')}</textarea>
                <label for="id_categoria">Categoría</label>
                <select id="id_categoria" name="id_categoria" required>${categoryOptions}</select>
                ${input('Imagen del producto (URL)', 'url_imagen', row.url_imagen, 'url', 'maxlength="2000" placeholder="https://…"')}
                ${input('Enlace del producto (URL)', 'url', row.url, 'url', 'maxlength="2000" placeholder="https://…"')}
                ${storeField}
                ${input('Precio (USD)', 'precio', row.precio_de_tienda ?? '', 'number', `${admin ? '' : 'required'} min="0.01" max="9999999" step="0.01"`)}
                ${input('Existencias (unidades)', 'stock', row.stock ?? 0, 'number', 'required min="0" max="2147483647" step="1"')}
                <button class="btn-offer">Guardar producto</button>
            </form>`));
    }

    function productData(body, storeId) {
        for (const field of ['nombre', 'descripcion', 'url_imagen', 'url', 'precio', 'stock']) {
            if (body[field] !== undefined && typeof body[field] !== 'string') {
                throw invalid('Formato de datos inválido.');
            }
        }
        const name = String(body.nombre || '').trim();
        const description = String(body.descripcion || '').trim();
        const image = String(body.url_imagen || '').trim();
        const url = String(body.url || '').trim();
        const price = String(body.precio || '');
        const stock = String(body.stock ?? '').trim();
        if (!name || name.length > 250 || description.length > 2000 || image.length > 2000 || url.length > 2000 || !positiveId(body.id_categoria)) throw invalid('Completa nombre y categoría con datos válidos.');
        if (!imageUrlIsValid(image)) throw invalid('La imagen del producto debe usar https.');
        if (!urlIsValid(url)) throw invalid('Las direcciones deben usar http o https.');
        const details = [name, description, Number(body.id_categoria), image, url];
        if (!storeId) return {details, offer: null};
        if (!positiveId(storeId)) throw invalid('Selecciona un vendedor válido.');
        if (!/^\d+(?:\.\d{1,2})?$/.test(price) || Number(price) <= 0 || Number(price) > 9999999) throw invalid('El precio debe ser positivo y tener hasta dos decimales.');
        if (!/^\d+$/.test(stock) || Number(stock) > 2147483647) throw invalid('Las existencias deben ser un entero positivo o cero.');
        return {details, offer: [Number(storeId), price, Number(stock)]};
    }

    for (const admin of [false, true]) {
        const base = admin ? '/panel/administrador/productos' : '/panel/vendedor/productos';
        const guard = admin ? administrator : seller;

        app.get(base, guard, async (req, res) => {
            try {
                const store = admin ? null : req.session.user.id;
                const {rows: categories} = await pool.query(`SELECT c.id,c.nombre,
                    (COUNT(p.id) FILTER (WHERE $1::int IS NULL OR o.id_tienda=$1))::int AS total
                    FROM categoria c LEFT JOIN producto p ON p.id_categoria=c.id
                    LEFT JOIN tiendaxproducto o ON o.id_producto=p.id
                    GROUP BY c.id ORDER BY c.id`, [store]);
                const requestedId = positiveId(req.query.categoria) ? Number(req.query.categoria) : null;
                const selected = categories.find(category => category.id === requestedId)
                    ?? categories.find(category => category.total > 0) ?? categories[0];
                const {rows} = await pool.query(`SELECT p.id,p.nombre,o.precio_de_tienda,o.stock,t.usuario AS vendedor
                    FROM producto p LEFT JOIN tiendaxproducto o ON o.id_producto=p.id
                    LEFT JOIN tienda t ON t.id=o.id_tienda
                    WHERE p.id_categoria=$1 AND ($2::int IS NULL OR o.id_tienda=$2) ORDER BY p.id DESC`,
                [selected?.id ?? null, store]);
                const categoryLinks = categories.map(category =>
                    `<a href="${base}${categoryQuery(category.id)}"${category.id === selected?.id ? ' aria-current="page"' : ''}>
                        ${escape(category.nombre)} (${category.total})
                    </a>`).join('');
                const products = rows.map(row => `<tr>
                    <td>${escape(row.nombre)}</td>${admin ? `<td>${escape(row.vendedor || 'Borrador')}</td>` : ''}
                    <td>${row.precio_de_tienda === null ? 'Sin precio' : euro(row.precio_de_tienda)}</td><td>${row.stock ?? '—'}</td>
                    <td><div class="table-actions"><a href="${base}/${row.id}/editar">Editar</a>
                        ${admin && row.stock !== null ? `<form method="post" action="${base}/${row.id}/retirar"
                            data-confirm="¿Retirar este producto del catálogo? Su ficha y el historial se conservarán.">
                            ${csrf(req)}<button class="text-button">Retirar del catálogo</button>
                        </form>` : ''}
                        <form method="post" action="${base}/${row.id}/eliminar" data-confirm="¿Eliminar ${admin ? 'este producto' : 'esta oferta'}? Las configuraciones asociadas pueden impedirlo.">
                            ${csrf(req)}<button class="text-button danger">Eliminar</button>
                        </form></div></td>
                </tr>`).join('');
                const table = wrapTable(`<table class="dashboard-table">
                    <caption class="sr-only">Inventario de ${escape(selected?.nombre)}</caption>
                    <thead><tr><th>Producto</th>${admin ? '<th>Vendedor</th>' : ''}<th>Precio</th><th>Stock</th><th>Acciones</th></tr></thead>
                    <tbody>${products}</tbody></table>`);
                render(req, res, admin ? 'Administrar inventario' : 'Mi inventario', content(`
                    <div class="dashboard-heading"><div><h1>${admin ? 'Administrar inventario' : 'Mi inventario'}</h1>
                    <p class="muted">Gestiona descripciones, imágenes, precios y existencias.</p></div>
                    <a class="btn-offer" href="${base}/nuevo${categoryQuery(selected?.id)}">Cargar producto</a></div>
                    ${back('/panel')}
                    ${categoryLinks ? `<nav class="catalog-filters" aria-label="Categorías del inventario">${categoryLinks}</nav>` : ''}
                    ${admin && req.query.retirado === '1' ? notice('Producto retirado del catálogo. La ficha sigue en el inventario como borrador.') : ''}
                    ${rows.length ? table : notice('Todavía no hay productos en esta categoría del inventario.')}`));
            } catch (error) { failed(req, res, error); }
        });

        app.get(`${base}/nuevo`, guard, async (req, res) => {
            try { await productForm(req, res, admin); } catch (error) { failed(req, res, error); }
        });

        app.get(`${base}/:id/editar`, guard, async (req, res) => {
            try {
                if (!positiveId(req.params.id)) throw invalid('Producto no encontrado.', 404);
                const store = admin ? null : req.session.user.id;
                const {rows} = await pool.query(`SELECT p.id,p.nombre,p.descripcion,p.id_categoria,p.url_imagen,p.url,
                    o.id_tienda,o.precio_de_tienda,o.stock
                    FROM producto p
                    ${admin ? 'LEFT' : 'INNER'} JOIN tiendaxproducto o ON o.id_producto=p.id AND ($2::int IS NULL OR o.id_tienda=$2)
                    WHERE p.id=$1`, [req.params.id, store]);
                if (!rows.length) throw invalid('Producto no encontrado.', 404);
                await productForm(req, res, admin, rows[0]);
            } catch (error) { failed(req, res, error); }
        });

        app.post(`${base}/nuevo`, guard, async (req, res) => {
            try {
                const {details, offer} = productData(req.body, admin ? req.body.id_tienda : req.session.user.id);
                await inTransaction(async client => {
                    const result = await client.query('INSERT INTO producto (nombre,descripcion,id_categoria,url_imagen,url) VALUES ($1,$2,$3,$4,$5) RETURNING id', details);
                    if (offer) await client.query('INSERT INTO tiendaxproducto (id_producto,id_tienda,precio_de_tienda,stock) VALUES ($1,$2,$3,$4)', [result.rows[0].id, ...offer]);
                });
                res.redirect(base + categoryQuery(req.body.id_categoria));
            } catch (error) { failed(req, res, error); }
        });

        app.post(`${base}/:id/editar`, guard, async (req, res) => {
            try {
                if (!positiveId(req.params.id)) throw invalid('Producto no encontrado.', 404);
                const {details, offer} = productData(req.body, admin ? req.body.id_tienda : req.session.user.id);
                await inTransaction(async client => {
                    const {rows: [current]} = await client.query('SELECT id FROM producto WHERE id=$1 FOR NO KEY UPDATE', [req.params.id]);
                    if (!current) throw invalid('Producto no encontrado.', 404);
                    const {rows: [inventory]} = await client.query(
                        'SELECT id_tienda,stock FROM tiendaxproducto WHERE id_producto=$1 FOR UPDATE', [req.params.id]);
                    if (!admin && inventory?.id_tienda !== req.session.user.id) {
                        throw invalid('Este producto no está asignado a tu cuenta.', 403);
                    }
                    const original = req.body.inventario_original;
                    if (typeof original !== 'string' || original !== `${inventory?.id_tienda ?? ''}:${inventory?.stock ?? ''}`) {
                        throw invalid('El inventario cambió. Vuelve a abrir el producto antes de editarlo.', 409);
                    }
                    await client.query('UPDATE producto SET nombre=$1,descripcion=$2,id_categoria=$3,url_imagen=$4,url=$5 WHERE id=$6', [...details, req.params.id]);
                    if (offer) {
                        await client.query(`INSERT INTO tiendaxproducto (id_producto,id_tienda,precio_de_tienda,stock) VALUES ($1,$2,$3,$4)
                            ON CONFLICT (id_producto) DO UPDATE SET id_tienda=EXCLUDED.id_tienda,
                                precio_de_tienda=EXCLUDED.precio_de_tienda,stock=EXCLUDED.stock`, [req.params.id, ...offer]);
                    } else if (inventory) {
                        await client.query('DELETE FROM tiendaxproducto WHERE id_producto=$1', [req.params.id]);
                    }
                });
                res.redirect(base + categoryQuery(req.body.id_categoria));
            } catch (error) { failed(req, res, error); }
        });

        app.post(`${base}/:id/eliminar`, guard, async (req, res) => {
            try {
                if (!positiveId(req.params.id)) throw invalid('Producto no encontrado.', 404);
                const categoryId = await inTransaction(async client => {
                    if (admin) {
                        const product = await client.query('SELECT id_categoria FROM producto WHERE id=$1 FOR UPDATE', [req.params.id]);
                        if (!product.rows.length) throw invalid('Producto no encontrado.', 404);
                        await client.query('DELETE FROM tiendaxproducto WHERE id_producto=$1', [req.params.id]);
                        await client.query('DELETE FROM producto WHERE id=$1', [req.params.id]);
                        return product.rows[0].id_categoria;
                    }
                    const result = await client.query(`DELETE FROM tiendaxproducto o USING producto p
                        WHERE o.id_producto=p.id AND p.id=$1 AND o.id_tienda=$2 RETURNING p.id_categoria`, [req.params.id, req.session.user.id]);
                    if (!result.rows.length) throw invalid('Esta oferta no pertenece a tu tienda.', 403);
                    return result.rows[0].id_categoria;
                });
                res.redirect(base + categoryQuery(categoryId));
            } catch (error) { failed(req, res, error); }
        });
    }

    app.post('/panel/administrador/productos/:id/retirar', administrator, async (req, res) => {
        try {
            if (!positiveId(req.params.id)) throw invalid('Producto no encontrado.', 404);
            const result = await pool.query(`DELETE FROM tiendaxproducto o USING producto p
                WHERE o.id_producto=p.id AND p.id=$1 RETURNING p.id_categoria`, [req.params.id]);
            if (!result.rows.length) throw invalid('El producto ya no está publicado.', 404);
            res.redirect(`/panel/administrador/productos${categoryQuery(result.rows[0].id_categoria)}&retirado=1`);
        } catch (error) { failed(req, res, error); }
    });

    async function userForm(req, res, role, user = null) {
        const row = user || {};
        const base = '/panel/administrador/usuarios';
        const roleField = user ? `<label for="rol">Rol</label><select id="rol" name="rol">
            <option value="cliente"${role === 'cliente' ? ' selected' : ''}>Comprador</option>
            <option value="tienda"${role === 'tienda' ? ' selected' : ''}>Vendedor</option>
        </select>` : '';
        render(req, res, user ? 'Editar usuario' : 'Crear usuario', content(`${back(base, 'Volver a usuarios')}<form class="form-card" method="post" action="${user ? `${base}/${role}/${row.id}/editar` : `${base}/${role}/nuevo`}"><h1>${user ? 'Editar' : 'Crear'} ${role === 'cliente' ? 'comprador' : 'vendedor'}</h1>${csrf(req)}${roleField}${input('Nombres', 'nombres', row.nombres, 'text', 'required maxlength="250"')}${input('Apellidos', 'apellidos', row.apellidos, 'text', 'required maxlength="250"')}${input('Usuario', 'usuario', row.usuario, 'text', 'required maxlength="250"')}${input('Correo electrónico', 'correo_electronico', row.correo_electronico, 'email', 'required maxlength="250"')}${input(user ? 'Nueva contraseña (vacío para conservarla)' : 'Contraseña', 'password', '', 'password', `${user ? '' : 'required'} minlength="8" maxlength="128" autocomplete="new-password"`)}<button class="btn-offer">Guardar usuario</button></form>`));
    }

    const userBase = '/panel/administrador/usuarios';
    app.get(userBase, administrator, async (req, res) => {
        try {
            const {rows} = await pool.query(`SELECT id,usuario,correo_electronico,activo,'cliente' AS rol FROM cliente
                UNION ALL SELECT id,usuario,correo_electronico,activo,'tienda' AS rol FROM tienda ORDER BY rol,usuario`);
            const users = rows.map(row => {
                const account = `${userBase}/${row.rol}/${row.id}`;
                return `<tr><td>${escape(row.usuario)}</td><td>${escape(row.correo_electronico)}</td>
                    <td>${row.rol === 'cliente' ? 'Comprador' : 'Vendedor'}</td><td>${row.activo ? 'Activa' : 'Inactiva'}</td>
                    <td><div class="table-actions">
                        <a href="${account}/editar">Editar</a>
                        <form method="post" action="${account}/acceso">
                            ${csrf(req)}<input type="hidden" name="activo" value="${row.activo ? '0' : '1'}">
                            <button class="text-button">${row.activo ? 'Desactivar' : 'Reactivar'}</button>
                        </form>
                        <form method="post" action="${account}/eliminar" data-confirm="¿Eliminar definitivamente esta cuenta?">
                            ${csrf(req)}<button class="text-button danger">Eliminar</button>
                        </form>
                    </div></td></tr>`;
            }).join('');
            render(req, res, 'Administrar usuarios', content(`
                <div class="dashboard-heading"><h1>Administrar usuarios</h1><div class="table-actions">
                    <a class="btn-offer" href="${userBase}/cliente/nuevo">Crear comprador</a>
                    <a class="btn-offer" href="${userBase}/tienda/nuevo">Crear vendedor</a>
                </div></div>
                ${back('/panel')}
                <p class="muted">Desactiva las cuentas con historial para conservar sus compras y configuraciones.</p>
                ${wrapTable(`<table class="dashboard-table">
                    <thead><tr><th>Usuario</th><th>Correo</th><th>Rol</th><th>Estado</th><th>Acciones</th></tr></thead>
                    <tbody>${users}</tbody></table>`)}
                <p class="muted">El administrador de la instalación se configura mediante variables de entorno.</p>`));
        } catch (error) { failed(req, res, error); }
    });

    app.get(`${userBase}/:role/nuevo`, administrator, async (req, res) => {
        try {
            if (!userTables.has(req.params.role)) throw invalid('Rol no válido.', 404);
            await userForm(req, res, req.params.role);
        } catch (error) { failed(req, res, error); }
    });

    app.get(`${userBase}/:role/:id/editar`, administrator, async (req, res) => {
        try {
            const table = userTables.get(req.params.role);
            if (!table || !positiveId(req.params.id)) throw invalid('Usuario no encontrado.', 404);
            const row = (await pool.query(`SELECT id,nombres,apellidos,usuario,correo_electronico FROM ${table} WHERE id=$1`, [req.params.id])).rows[0];
            if (!row) throw invalid('Usuario no encontrado.', 404);
            await userForm(req, res, req.params.role, row);
        } catch (error) { failed(req, res, error); }
    });

    async function hasUserHistory(client, role, userId) {
        const checks = role === 'cliente'
            ? 'SELECT EXISTS(SELECT 1 FROM factura WHERE id_cliente=$1) OR EXISTS(SELECT 1 FROM build WHERE id_cliente=$1) AS used'
            : 'SELECT EXISTS(SELECT 1 FROM tiendaxproducto WHERE id_tienda=$1) OR EXISTS(SELECT 1 FROM factura_detalle WHERE id_tienda=$1) AS used';
        return (await client.query(checks, [userId])).rows[0].used;
    }

    async function saveUser(req, res, editing) {
        try {
            const table = userTables.get(req.params.role);
            if (!table || editing && !positiveId(req.params.id)) throw invalid('Usuario no encontrado.', 404);
            const body = req.body;
            const targetRole = editing && body.rol !== undefined ? body.rol : req.params.role;
            if (typeof targetRole !== 'string' || !userTables.has(targetRole)) throw invalid('Selecciona un rol válido.');
            const targetTable = userTables.get(targetRole);
            const fields = ['nombres', 'apellidos', 'usuario', 'correo_electronico'];
            if (fields.some(name => typeof body[name] !== 'string' || !body[name].trim() || body[name].trim().length > 250)) throw invalid('Completa los datos del usuario con un máximo de 250 caracteres por campo.');
            const email = body.correo_electronico.trim();
            if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw invalid('Escribe un correo electrónico válido.');
            const normalizedEmail = email.toLowerCase();
            if (body.password !== undefined && typeof body.password !== 'string') throw invalid('Contraseña inválida.');
            const password = body.password ?? '';
            if ((!editing || password) && (!password.trim() || password.length < 8 || Buffer.byteLength(password) > 72)) throw invalid('La contraseña debe tener al menos 8 caracteres y ocupar hasta 72 bytes.');
            const otherTable = table === 'cliente' ? 'tienda' : 'cliente';
            if (adminEmails.has(normalizedEmail)
                || (await pool.query(`SELECT 1 FROM ${otherTable} WHERE lower(correo_electronico)=lower($1) LIMIT 1`, [normalizedEmail])).rows.length) {
                throw invalid('El usuario o correo ya está registrado. Elige otro valor.', 409);
            }
            const names = [...fields];
            const values = fields.map(name => body[name].trim());
            const hashedPassword = password ? await bcrypt.hash(password, 12) : '';
            if (editing && targetTable !== table) {
                const userId = Number(req.params.id);
                await inTransaction(async client => {
                    const source = (await client.query(`SELECT id,contrasena,activo FROM ${table} WHERE id=$1 FOR UPDATE`, [userId])).rows[0];
                    if (!source) throw invalid('Usuario no encontrado.', 404);
                    const duplicate = await client.query(`SELECT 1 FROM ${table} WHERE lower(correo_electronico)=lower($1) AND id<>$2 LIMIT 1`, [normalizedEmail, userId]);
                    if (duplicate.rows.length) throw invalid('El usuario o correo ya está registrado. Elige otro valor.', 409);
                    if (await hasUserHistory(client, req.params.role, userId)) {
                        throw invalid('No se puede cambiar el rol de una cuenta con productos, configuraciones o facturas asociados.', 409);
                    }
                    const insertNames = [...names, 'contrasena', 'activo'];
                    const insertValues = [...values, hashedPassword || source.contrasena, source.activo];
                    if (targetTable === 'tienda') {
                        insertNames.push('nombre_tienda', 'url_tienda');
                        insertValues.push('nPCs', '');
                    }
                    await client.query(`DELETE FROM ${table} WHERE id=$1`, [userId]);
                    await client.query(`INSERT INTO ${targetTable} (${insertNames.join(',')}) VALUES (${insertValues.map((_, index) => `$${index + 1}`).join(',')})`, insertValues);
                });
                revokeAccountSessions(req.params.role, userId);
            } else if (editing) {
                if (hashedPassword) { names.push('contrasena'); values.push(hashedPassword); }
                values.push(Number(req.params.id));
                const result = await pool.query(`UPDATE ${table} SET ${names.map((name, index) => `${name}=$${index + 1}`).join(',')} WHERE id=$${values.length} RETURNING id`, values);
                if (!result.rows.length) throw invalid('Usuario no encontrado.', 404);
                revokeAccountSessions(req.params.role, result.rows[0].id);
            } else {
                if (table === 'tienda') {
                    names.push('nombre_tienda', 'url_tienda');
                    values.push('nPCs', '');
                }
                if (hashedPassword) { names.push('contrasena'); values.push(hashedPassword); }
                await pool.query(`INSERT INTO ${table} (${names.join(',')}) VALUES (${values.map((_, index) => `$${index + 1}`).join(',')})`, values);
            }
            res.redirect(userBase);
        } catch (error) { failed(req, res, error); }
    }

    app.post(`${userBase}/:role/nuevo`, administrator, (req, res) => saveUser(req, res, false));
    app.post(`${userBase}/:role/:id/editar`, administrator, (req, res) => saveUser(req, res, true));
    app.post(`${userBase}/:role/:id/acceso`, administrator, async (req, res) => {
        try {
            const table = userTables.get(req.params.role);
            if (!table || !positiveId(req.params.id)) throw invalid('Usuario no encontrado.', 404);
            if (!['0', '1'].includes(req.body.activo)) throw invalid('Selecciona un estado de acceso válido.');
            const active = req.body.activo === '1';
            const result = await pool.query(`UPDATE ${table} SET activo=$1 WHERE id=$2 RETURNING id`, [active, req.params.id]);
            if (!result.rows.length) throw invalid('Usuario no encontrado.', 404);
            if (!active) revokeAccountSessions(req.params.role, result.rows[0].id);
            res.redirect(userBase);
        } catch (error) { failed(req, res, error); }
    });

    app.post(`${userBase}/:role/:id/eliminar`, administrator, async (req, res) => {
        try {
            const table = userTables.get(req.params.role);
            if (!table || !positiveId(req.params.id)) throw invalid('Usuario no encontrado.', 404);
            const result = await pool.query(`DELETE FROM ${table} WHERE id=$1 RETURNING id`, [req.params.id]);
            if (!result.rows.length) throw invalid('Usuario no encontrado.', 404);
            revokeAccountSessions(req.params.role, result.rows[0].id);
            res.redirect(userBase);
        } catch (error) {
            if (error.code === '23503') {
                return render(req, res, 'Cuenta con historial', content(`
                    <h1>Cuenta con historial</h1>
                    ${notice('Usa Desactivar para quitarle el acceso y conservar sus datos asociados.', true)}
                    ${back(userBase, 'Volver a usuarios')}`), 409);
            }
            failed(req, res, error);
        }
    });
}
