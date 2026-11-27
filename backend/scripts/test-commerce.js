import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import bcrypt from 'bcrypt';
import {pool} from '../database.js';

const suffix = randomUUID().slice(0, 12);
const password = `Prueba-${suffix}`;
const adminEmail = `admin-${suffix}@npcs.test`;
const productsBase = '/panel/administrador/productos';
const usersBase = '/panel/administrador/usuarios';
const sellerBase = '/panel/vendedor/productos';
const port = process.env.COMMERCE_TEST_PORT || '5056';
const base = `http://127.0.0.1:${port}`;
const createdUsers = {cliente: [], tienda: []};
const createdProducts = [];
const {rows: [category, secondCategory]} = await pool.query('SELECT id FROM categoria ORDER BY id LIMIT 2');
assert.ok(secondCategory, 'Inicializa las categorías antes de comprobar comercio.');
await pool.query('SELECT id FROM factura LIMIT 0');
const server = spawn(process.execPath, ['server.js'], {
    cwd: new URL('..', import.meta.url),
    env: {...process.env, HOST: '127.0.0.1', PORT: port, NODE_ENV: 'development',
        ADMIN_EMAIL: adminEmail, ADMIN_PASSWORD_HASH: await bcrypt.hash(password, 12)},
    stdio: ['ignore', 'pipe', 'pipe'],
});

let startup = '';
let stderr = '';
server.stdout.on('data', chunk => { startup += chunk; });
server.stderr.on('data', chunk => { stderr += chunk; });

function session() {
    let cookie = '';
    let token = '';
    return async (path, fields) => {
        const headers = {cookie};
        if (fields) headers['content-type'] = 'application/x-www-form-urlencoded';
        const response = await fetch(base + path, {
            method: fields ? 'POST' : 'GET', headers, redirect: 'manual',
            body: fields ? new URLSearchParams({...fields, _csrf: token}) : undefined,
        });
        const setCookie = response.headers.getSetCookie()[0];
        if (setCookie) cookie = setCookie.split(';')[0];
        const html = await response.text();
        token = html.match(/name="_csrf" value="([^"]+)"/)?.[1] || token;
        return {status: response.status, location: response.headers.get('location'), html};
    };
}

async function login(email) {
    const request = session();
    assert.equal((await request('/signin')).status, 200);
    const result = await request('/signin', {email, password});
    assert.equal(result.status, 302, `Login de prueba falló con ${result.status}`);
    return request;
}

function userData(label) {
    return {
        nombres: 'Prueba', apellidos: 'Comercio', usuario: `${label}-${suffix}`,
        correo_electronico: `${label}-${suffix}@npcs.test`, password,
    };
}

async function createUser(admin, role, label) {
    const user = userData(label);
    const path = `${usersBase}/${role}/nuevo`;
    assert.equal((await admin(path)).status, 200);
    const result = await admin(path, user);
    assert.equal(result.status, 302);
    // The only callers pass literal test fixture roles.
    const {rows: [row]} = await pool.query(`SELECT id FROM ${role} WHERE correo_electronico=$1`, [user.correo_electronico]);
    createdUsers[role].push(row.id);
    return {...user, id: row.id};
}

async function addProduct(request, path, name, stock, sellerId, categoryId = category.id) {
    const data = {nombre: `${name}-${suffix}`, descripcion: 'Componente de prueba', id_categoria: categoryId,
        url_imagen: 'https://example.com/image.png', url: 'https://example.com/product', precio: '19.95', stock,
        ...(sellerId ? {id_tienda: sellerId} : {})};
    assert.equal((await request(path)).status, 200);
    assert.equal((await request(path, data)).status, 302);
    const {rows: [row]} = await pool.query('SELECT id FROM producto WHERE nombre=$1', [data.nombre]);
    createdProducts.push(row.id);
    return {...data, id: row.id};
}

async function checkout(request, store, product, quantity) {
    const page = await request('/comprar');
    assert.equal(page.status, 200);
    const key = page.html.match(/name="request_key" value="([^"]+)"/)?.[1];
    assert.ok(key, 'La página de compra genera una clave para reintentos.');
    return {request_key: key, [`quantity_${store}_${product}`]: quantity};
}

try {
    for (let attempt = 0; !startup.includes(`:${port}`) && attempt < 75; attempt++) {
        if (server.exitCode !== null) throw new Error(`Servidor de prueba detenido: ${stderr}`);
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(startup.includes(`:${port}`), `Servidor de prueba no disponible: ${stderr}`);
    const guest = session();
    assert.equal((await guest('/comprar')).location, '/signin');
    assert.equal((await guest(`${sellerBase}/nuevo`)).location, '/signin');
    assert.equal((await guest(usersBase)).location, '/signin');

    const admin = await login(adminEmail);
    assert.equal((await admin('/panel/administrador')).status, 200);
    assert.equal((await admin(usersBase)).status, 200);
    const buyerFixture = await createUser(admin, 'cliente', 'comprador');
    const buyer2Fixture = await createUser(admin, 'cliente', 'comprador2');
    const disposable = await createUser(admin, 'cliente', 'cuenta-temporal');
    const sellerFixture = await createUser(admin, 'tienda', 'vendedor');
    const seller2Fixture = await createUser(admin, 'tienda', 'vendedor2');
    const editUser = `${usersBase}/cliente/${disposable.id}/editar`;
    const editPage = await admin(editUser);
    assert.match(editPage.html, new RegExp(disposable.usuario));
    assert.match(editPage.html, /<select id="rol" name="rol">/);
    assert.equal((await admin(editUser, {...disposable, rol: 'admin', password: ''})).status, 400);
    assert.equal((await admin(editUser, {...disposable, nombres: 'Edición', password: ''})).status, 302);
    assert.equal((await pool.query('SELECT nombres FROM cliente WHERE id=$1', [disposable.id])).rows[0].nombres, 'Edición');
    const oldBuyerSession = await login(disposable.correo_electronico);
    assert.equal((await admin(editUser, {...disposable, nombres: 'Edición', rol: 'tienda', password: ''})).status, 302);
    assert.equal((await oldBuyerSession('/panel/comprador')).status, 302);
    assert.equal((await pool.query('SELECT id FROM cliente WHERE id=$1', [disposable.id])).rows.length, 0);
    const promoted = (await pool.query('SELECT id FROM tienda WHERE correo_electronico=$1', [disposable.correo_electronico])).rows[0];
    assert.ok(promoted);
    createdUsers.tienda.push(promoted.id);
    const promotedSellerSession = await login(disposable.correo_electronico);
    assert.equal((await promotedSellerSession(sellerBase)).status, 200);
    assert.equal((await promotedSellerSession('/panel/comprador')).status, 403);
    assert.equal((await admin(`${usersBase}/tienda/${promoted.id}/editar`, {...disposable, rol: 'cliente', password: ''})).status, 302);
    assert.equal((await promotedSellerSession(sellerBase)).status, 302);
    const demoted = (await pool.query('SELECT id FROM cliente WHERE correo_electronico=$1', [disposable.correo_electronico])).rows[0];
    assert.ok(demoted);
    const demotedBuyerSession = await login(disposable.correo_electronico);
    assert.equal((await demotedBuyerSession('/panel/comprador')).status, 200);
    assert.equal((await admin(`${usersBase}/cliente/${demoted.id}/eliminar`, {})).status, 302);
    assert.equal((await admin(`${usersBase}/cliente/${demoted.id}/editar`)).status, 404);

    const disposableSeller = await createUser(admin, 'tienda', 'vendedor-temporal');
    const sellerAccount = `${usersBase}/tienda/${disposableSeller.id}`;
    assert.match((await admin(`${sellerAccount}/editar`)).html, new RegExp(disposableSeller.usuario));
    const sellerSession = await login(disposableSeller.correo_electronico);
    assert.equal((await admin(`${sellerAccount}/editar`, {...disposableSeller, nombres: 'Edición'})).status, 302);
    assert.equal((await pool.query('SELECT nombres FROM tienda WHERE id=$1', [disposableSeller.id])).rows[0].nombres, 'Edición');
    assert.equal((await admin(`${sellerAccount}/eliminar`, {})).status, 302);
    assert.equal((await admin(`${sellerAccount}/editar`)).status, 404);
    assert.equal((await sellerSession(sellerBase)).location, '/signin');

    const seller = await login(sellerFixture.correo_electronico);
    const secondFilter = `?categoria=${secondCategory.id}`;
    const newFromCategory = `${productsBase}/nuevo${secondFilter}`;
    assert.match((await admin(newFromCategory)).html, new RegExp(`<option value="${secondCategory.id}" selected>`));
    const adminProduct = await addProduct(admin, newFromCategory, 'Pieza de inventario', '7', sellerFixture.id, secondCategory.id);
    const adminSearch = `/search?q=${encodeURIComponent(adminProduct.nombre)}`;
    const inventoryCategory = await admin(productsBase + secondFilter);
    assert.match(inventoryCategory.html, new RegExp(adminProduct.nombre));
    assert.ok(inventoryCategory.html.includes(`href="${productsBase}${secondFilter}" aria-current="page"`));
    assert.doesNotMatch((await admin(`${productsBase}?categoria=${category.id}`)).html, new RegExp(adminProduct.nombre));
    assert.match((await seller(sellerBase)).html, new RegExp(adminProduct.nombre));
    assert.match((await seller(`${sellerBase}?categoria=${category.id}`)).html, /Todavía no hay productos en esta categoría/);
    assert.match((await guest(adminSearch)).html, /7 unidades en stock/);
    const adminEdit = `${productsBase}/${adminProduct.id}/editar`;
    assert.equal((await admin(adminEdit)).status, 200);
    assert.equal((await admin(adminEdit, {...adminProduct, descripcion: 'Ficha editada', stock: '9', inventario_original: `${sellerFixture.id}:7`})).location, productsBase + secondFilter);
    assert.equal((await pool.query('SELECT descripcion FROM producto WHERE id=$1', [adminProduct.id])).rows[0].descripcion, 'Ficha editada');
    assert.match((await guest(adminSearch)).html, /9 unidades en stock/);
    const withdraw = `${productsBase}/${adminProduct.id}/retirar`;
    await guest('/signin');
    assert.equal((await guest(withdraw, {})).location, '/signin');
    assert.equal((await admin(withdraw, {})).location, `${productsBase}${secondFilter}&retirado=1`);
    assert.match((await guest(adminSearch)).html, /No se encontraron productos/);
    assert.equal((await admin(adminEdit)).status, 200);
    const moved = await admin(adminEdit, {...adminProduct, id_categoria: category.id, inventario_original: ':'});
    assert.equal(moved.location, `${productsBase}?categoria=${category.id}`);
    assert.doesNotMatch((await admin(productsBase + secondFilter)).html, new RegExp(adminProduct.nombre));
    assert.match((await guest(adminSearch)).html, /7 unidades en stock/);
    assert.equal((await admin(`${productsBase}/${adminProduct.id}/eliminar`, {})).status, 302);
    assert.equal((await admin(adminEdit)).status, 404);

    const buyer = await login(buyerFixture.correo_electronico);
    const buyer2 = await login(buyer2Fixture.correo_electronico);
    const seller2 = await login(seller2Fixture.correo_electronico);
    assert.equal((await buyer(usersBase)).status, 403);
    assert.equal((await buyer(sellerBase)).status, 403);
    assert.equal((await seller('/comprar')).status, 403);

    const product = await addProduct(seller, `${sellerBase}/nuevo`, 'Procesador de prueba', '3');
    const editProduct = `${sellerBase}/${product.id}/editar`;
    assert.match((await seller(sellerBase)).html, new RegExp(product.nombre));
    assert.equal((await seller2(editProduct)).status, 404);
    assert.equal((await seller2(editProduct, product)).status, 403);
    assert.equal((await seller(editProduct)).status, 200);
    assert.equal((await seller(editProduct, {...product, precio: '14.95'})).status, 409);
    assert.equal((await seller(editProduct, {...product, precio: '14.95', inventario_original: `${sellerFixture.id}:3`})).status, 302);

    const selection = `?tienda=${sellerFixture.id}&producto=${product.id}`;
    const directCheckout = `/comprar${selection}`;
    const signIn = `/signin${selection}`;
    const catalog = await guest(`/search?q=${encodeURIComponent(product.nombre)}`);
    const escapedSelection = selection.replace('&', '&amp;');
    assert.ok(catalog.html.includes(`href="/comprar${escapedSelection}"`));
    assert.equal((await guest(directCheckout)).location, signIn);
    assert.ok((await guest(signIn)).html.includes(`action="/signin${escapedSelection}"`));
    const resumed = await guest(signIn, {email: buyerFixture.correo_electronico, password});
    assert.equal(resumed.location, directCheckout);
    const selectedOffer = await guest(directCheckout);
    assert.equal(selectedOffer.status, 200);
    assert.match(selectedOffer.html, new RegExp(product.nombre));
    assert.match(selectedOffer.html, new RegExp(`name="quantity_${sellerFixture.id}_${product.id}"[^>]+value="1"`));
    assert.equal((await seller(directCheckout)).status, 403);

    const buyerCart = await checkout(buyer, sellerFixture.id, product.id, 2);
    const buyer2Cart = await checkout(buyer2, sellerFixture.id, product.id, 2);
    assert.match((await buyer('/comprar')).html, new RegExp(product.nombre));
    const outcomes = await Promise.all([buyer('/comprar', buyerCart), buyer2('/comprar', buyer2Cart)]);
    assert.deepEqual(outcomes.map(outcome => outcome.status).sort(), [302, 409]);
    const winnerIndex = outcomes.findIndex(outcome => outcome.status === 302);
    const [winner, loser] = winnerIndex === 0 ? [buyer, buyer2] : [buyer2, buyer];
    const winningCart = winnerIndex === 0 ? buyerCart : buyer2Cart;
    const invoice = outcomes[winnerIndex].location;
    assert.match(invoice, /^\/facturas\/\d+$/);
    assert.equal((await loser(invoice)).status, 404);
    assert.equal((await winner('/comprar', winningCart)).location, invoice);
    assert.match((await winner(invoice)).html, /\$29\.90/);
    assert.match((await winner('/facturas')).html, /\$29\.90/);
    const remaining = await pool.query('SELECT stock FROM tiendaxproducto WHERE id_producto=$1', [product.id]);
    assert.equal(remaining.rows[0].stock, 1);
    const staleEdit = await seller(editProduct, {...product, inventario_original: `${sellerFixture.id}:3`});
    assert.equal(staleEdit.status, 409);
    assert.equal((await pool.query('SELECT stock FROM tiendaxproducto WHERE id_producto=$1', [product.id])).rows[0].stock, 1);

    const invalidCart = await checkout(loser, sellerFixture.id, product.id, 1);
    invalidCart[`quantity_${sellerFixture.id}_2147483647`] = 1;
    assert.equal((await loser('/comprar', invalidCart)).status, 409);
    assert.equal((await pool.query('SELECT stock FROM tiendaxproducto WHERE id_producto=$1', [product.id])).rows[0].stock, 1);
    assert.match((await loser('/facturas')).html, /Todavía no has generado facturas/);

    assert.equal((await seller(editProduct, {...product, precio: '49.00', stock: '1', inventario_original: `${sellerFixture.id}:1`})).status, 302);
    assert.match((await winner(invoice)).html, /\$29\.90/);
    assert.equal((await seller(editProduct, {...product, precio: '49.00', stock: '0', inventario_original: `${sellerFixture.id}:1`})).status, 302);
    const soldOut = await buyer(`/search?q=${encodeURIComponent(product.nombre)}`);
    assert.match(soldOut.html, /Agotado/);
    assert.match(soldOut.html, /disabled>Comprar/);
    const unavailable = await buyer(directCheckout);
    assert.match(unavailable.html, /Esta oferta ya no tiene existencias/);
    assert.doesNotMatch(unavailable.html, /Generar factura/);
    const adminInventory = `${productsBase}/${product.id}/editar`;
    assert.match((await admin(adminInventory)).html, /name="stock" type="number" value="0"/);
    assert.equal((await admin(adminInventory, {...product, id_tienda: seller2Fixture.id, stock: '6',
        inventario_original: `${sellerFixture.id}:0`})).status, 302);
    const inventory = await pool.query('SELECT id_tienda,stock FROM tiendaxproducto WHERE id_producto=$1', [product.id]);
    assert.deepEqual(inventory.rows, [{id_tienda: seller2Fixture.id, stock: 6}]);
    assert.equal((await seller(editProduct)).status, 404);
    assert.equal((await seller2(editProduct)).status, 200);
    assert.equal((await admin(`${productsBase}/${product.id}/eliminar`, {})).status, 302);
    assert.match((await winner(invoice)).html, new RegExp(product.nombre));

    const account = winnerIndex === 0 ? buyerFixture : buyer2Fixture;
    const buyerAccount = `${usersBase}/cliente/${account.id}`;
    assert.equal((await admin(`${buyerAccount}/editar`, {...account, rol: 'tienda', password: ''})).status, 409);
    assert.equal((await admin(`${usersBase}/tienda/${sellerFixture.id}/editar`, {...sellerFixture, rol: 'cliente', password: ''})).status, 409);
    assert.equal((await admin(`${buyerAccount}/eliminar`, {})).status, 409);
    assert.equal((await admin(`${buyerAccount}/acceso`, {activo: '0'})).status, 302);
    assert.equal((await winner(invoice)).location, '/signin');
    const lockedOut = session();
    await lockedOut('/signin');
    assert.equal((await lockedOut('/signin', {email: account.correo_electronico, password})).status, 401);
    assert.equal((await admin(`${buyerAccount}/acceso`, {activo: '1'})).status, 302);
    const reactivated = await login(account.correo_electronico);
    assert.equal((await reactivated(invoice)).status, 200);
    console.log('PASS: CRUD administrativo de compradores, vendedores e inventario, baja y reactivación de cuentas, retirada del catálogo, permisos, compras e historial.');
} finally {
    server.kill();
    try {
        await pool.query('DELETE FROM factura WHERE id_cliente=ANY($1::int[])', [createdUsers.cliente]);
        await pool.query('DELETE FROM tiendaxproducto WHERE id_producto=ANY($1::int[])', [createdProducts]);
        await pool.query('DELETE FROM producto WHERE id=ANY($1::int[])', [createdProducts]);
        await pool.query('DELETE FROM cliente WHERE id=ANY($1::int[])', [createdUsers.cliente]);
        await pool.query('DELETE FROM tienda WHERE id=ANY($1::int[])', [createdUsers.tienda]);
    } finally {
        await pool.end();
    }
}
