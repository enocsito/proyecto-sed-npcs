import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import bcrypt from 'bcrypt';
import {pool} from '../database.js';

const suffix = randomUUID().slice(0, 12);
const password = `PruebaSeg-${suffix}`;
const adminEmail = `admin-sec-${suffix}@npcs.test`;
const testAdminEmail = `admin-test-${suffix}@npcs.test`;
const port = process.env.SECURITY_TEST_PORT || '5057';
const base = `http://127.0.0.1:${port}`;
const usersBase = '/panel/administrador/usuarios';
const createdUsers = {cliente: [], tienda: []};

const placeholderProbe = spawnSync(process.execPath, ['server.js'], {
    cwd: new URL('..', import.meta.url),
    env: {
        ...process.env,
        NODE_ENV: 'production',
        SESSION_SECRET: 'configure-a-random-secret-of-at-least-32-characters',
    },
    encoding: 'utf8',
    timeout: 5000,
});
assert.notEqual(placeholderProbe.status, 0, 'Producción debe rechazar el secreto de plantilla.');

const adminHash = await bcrypt.hash(password, 12);
const testAdminHash = await bcrypt.hash(password, 12);
const server = spawn(process.execPath, ['server.js'], {
    cwd: new URL('..', import.meta.url),
    env: {
        ...process.env,
        HOST: '127.0.0.1',
        PORT: port,
        NODE_ENV: 'development',
        SESSION_SECRET: `test-session-secret-${suffix}-1234567890`,
        ADMIN_EMAIL: adminEmail,
        ADMIN_PASSWORD_HASH: adminHash,
        ADMIN_TEST_EMAIL: testAdminEmail,
        ADMIN_TEST_PASSWORD_HASH: testAdminHash,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
});

let startup = '';
let stderr = '';
server.stdout.on('data', chunk => { startup += chunk; });
server.stderr.on('data', chunk => { stderr += chunk; });

function client(forwardedIp = '') {
    let cookie = '';
    let token = '';
    return {
        get cookie() { return cookie; },
        set cookie(value) { cookie = value; },
        get token() { return token; },
        async request(path, fields, extraHeaders = {}) {
            const headers = {cookie, ...extraHeaders};
            if (forwardedIp) headers['x-forwarded-for'] = forwardedIp;
            let body;
            if (fields instanceof URLSearchParams) {
                headers['content-type'] = 'application/x-www-form-urlencoded';
                body = fields.toString();
            } else if (fields) {
                headers['content-type'] = 'application/x-www-form-urlencoded';
                body = new URLSearchParams({_csrf: token, ...fields}).toString();
            }
            const response = await fetch(base + path, {
                method: fields ? 'POST' : 'GET',
                headers,
                redirect: 'manual',
                body,
            });
            const setCookie = response.headers.getSetCookie()[0];
            if (setCookie) cookie = setCookie.split(';')[0];
            const html = await response.text();
            token = html.match(/name="_csrf" value="([^"]+)"/)?.[1] || token;
            return {status: response.status, location: response.headers.get('location'), html};
        },
    };
}

try {
    for (let attempt = 0; !startup.includes(`:${port}`) && attempt < 75; attempt++) {
        if (server.exitCode !== null) throw new Error(`Servidor detenido: ${stderr}`);
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(startup.includes(`:${port}`), `Servidor no disponible: ${stderr}`);

    if (process.env.POSTGRES_USER && process.env.DB_USER && process.env.DB_USER !== process.env.POSTGRES_USER) {
        const {rows: [roleInfo]} = await pool.query('SELECT rolsuper FROM pg_roles WHERE rolname = current_user');
        assert.equal(roleInfo.rolsuper, false, 'El usuario de aplicación no debe tener rol superuser.');
        const probe = await client().request(`/search?q=${encodeURIComponent("' UNION SELECT 0,pg_read_file('/etc/passwd'),NULL,NULL,0,0,0,NULL-- ")}`);
        assert.equal(probe.status, 503);
    }
    const stacked = await client().request(`/search?q=${encodeURIComponent("'; SELECT 1;-- ")}`);
    assert.equal(stacked.status, 503);

    const admin = client('198.51.100.1');
    assert.equal((await admin.request('/signin')).status, 200);
    assert.equal((await admin.request('/signin', {email: testAdminEmail, password})).status, 401);
    assert.equal((await admin.request('/signin', {email: `  ${adminEmail}  `, password})).status, 302);
    assert.equal((await admin.request('/panel/administrador')).status, 200);

    const tampered = client('198.51.100.2');
    await tampered.request('/signin');
    const [sidKey, sidVal] = tampered.cookie.split('=');
    const flipped = `${sidVal.slice(0, -1)}${sidVal.endsWith('0') ? '1' : '0'}`;
    tampered.cookie = `${sidKey}=${flipped}`;
    assert.equal((await tampered.request('/panel/comprador')).location, '/signin');

    const csrfClient = client('198.51.100.3');
    await csrfClient.request('/signin');
    const multibyteCsrf = await csrfClient.request('/signin', {_csrf: `${'a'.repeat(63)}á`, email: adminEmail, password});
    assert.equal(multibyteCsrf.status, 403);

    const attacker = client('203.0.113.10');
    await attacker.request('/signin');
    for (let i = 0; i < 8; i++) {
        assert.equal((await attacker.request('/signin', {email: `victim-${suffix}@npcs.test`, password: 'wrong-password'})).status, 401);
    }
    assert.equal((await attacker.request('/signin', {email: `victim-${suffix}@npcs.test`, password: 'wrong-password'})).status, 429);

    const normalUser = client('203.0.113.11');
    await normalUser.request('/signin');
    assert.equal((await normalUser.request('/signin', {email: `victim-${suffix}@npcs.test`, password: 'wrong-password'})).status, 401);

    const sprayer = client('203.0.113.20');
    await sprayer.request('/signin');
    for (let i = 0; i < 24; i++) {
        assert.equal((await sprayer.request('/signin', {email: `spray-${i}-${suffix}@npcs.test`, password: 'wrong-password'})).status, 401);
    }
    assert.equal((await sprayer.request('/signin', {email: `spray-final-${suffix}@npcs.test`, password: 'wrong-password'})).status, 429);

    const buyerData = {
        nombres: 'Seguridad', apellidos: 'Prueba', usuario: `buyer-sec-${suffix}`,
        correo_electronico: `buyer-sec-${suffix}@npcs.test`, password,
    };
    assert.equal((await admin.request(`${usersBase}/cliente/nuevo`, buyerData)).status, 302);
    const {rows: [buyerRow]} = await pool.query('SELECT id FROM cliente WHERE correo_electronico=$1', [buyerData.correo_electronico]);
    createdUsers.cliente.push(buyerRow.id);

    const sellerData = {
        nombres: 'Vendedor', apellidos: 'Prueba', usuario: `seller-sec-${suffix}`,
        correo_electronico: `seller-sec-${suffix}@npcs.test`, password,
    };
    assert.equal((await admin.request(`${usersBase}/tienda/nuevo`, sellerData)).status, 302);
    const {rows: [sellerRow]} = await pool.query('SELECT id FROM tienda WHERE correo_electronico=$1', [sellerData.correo_electronico]);
    createdUsers.tienda.push(sellerRow.id);

    assert.equal((await admin.request(`${usersBase}/tienda/nuevo`, {...sellerData, usuario: `clash-${suffix}`, correo_electronico: buyerData.correo_electronico})).status, 409);
    assert.equal((await admin.request(`${usersBase}/cliente/nuevo`, {...buyerData, usuario: `clash-adm-${suffix}`, correo_electronico: adminEmail})).status, 409);

    const signupClient = client('203.0.113.30');
    await signupClient.request('/register');
    const duplicateEmailParams = new URLSearchParams();
    duplicateEmailParams.append('_csrf', signupClient.token);
    duplicateEmailParams.append('firstNames', 'Test');
    duplicateEmailParams.append('lastNames', 'Array');
    duplicateEmailParams.append('username', `arr-${suffix}`);
    duplicateEmailParams.append('email', `a-${suffix}@npcs.test`);
    duplicateEmailParams.append('email', 'extra');
    duplicateEmailParams.append('password', password);
    duplicateEmailParams.append('confirmPassword', password);
    duplicateEmailParams.append('acceptTerms', 'on');
    assert.equal((await signupClient.request('/signup/cliente', duplicateEmailParams)).status, 400);

    const spacesParams = {
        firstNames: 'Test', lastNames: 'Spaces', username: `sp-${suffix}`,
        email: `sp-${suffix}@npcs.test`, password: '        ', confirmPassword: '        ', acceptTerms: 'on',
    };
    assert.equal((await signupClient.request('/signup/cliente', spacesParams)).status, 400);
    assert.equal((await signupClient.request('/signup/cliente', {...spacesParams, email: sellerData.correo_electronico, password, confirmPassword: password})).status, 400);
    assert.equal((await signupClient.request('/signup/cliente', {...spacesParams, firstNames: 'x'.repeat(251), password, confirmPassword: password})).status, 400);
    for (let i = 4; i < 15; i++) {
        assert.equal((await signupClient.request('/signup/cliente', {...spacesParams, firstNames: 'x'.repeat(251)})).status, 400);
    }
    assert.equal((await signupClient.request('/signup/cliente', spacesParams)).status, 429);

    const buyerSession = client('198.51.100.4');
    await buyerSession.request('/signin');
    assert.equal((await buyerSession.request('/signin', {email: buyerData.correo_electronico, password})).status, 302);
    assert.equal((await buyerSession.request('/panel/comprador')).status, 200);
    assert.equal((await buyerSession.request('/builds', {nombre_build: 'Build invalida', part_cpu: '2147483647'})).status, 400);

    const newPassword = `NuevoPass-${suffix}`;
    assert.equal((await admin.request(`${usersBase}/cliente/${buyerRow.id}/editar`, {...buyerData, password: newPassword})).status, 302);
    assert.equal((await buyerSession.request('/panel/comprador')).location, '/signin');

    const sellerSession = client('198.51.100.5');
    await sellerSession.request('/signin');
    assert.equal((await sellerSession.request('/signin', {email: sellerData.correo_electronico, password})).status, 302);
    assert.equal((await sellerSession.request('/panel/vendedor')).status, 200);
    assert.equal((await sellerSession.request('/panel/vendedor/precio', {productId: '2147483648', precio: '10.00'})).status, 400);

    console.log('PASS: trust proxy, rate limit por IP/cuenta/registro, firma de sesión, CSRF multibyte, revocación al editar, colisión entre tablas, límites int32 y rol no superusuario.');
} finally {
    server.kill();
    try {
        await pool.query('DELETE FROM cliente WHERE id=ANY($1::int[])', [createdUsers.cliente]);
        await pool.query('DELETE FROM tienda WHERE id=ANY($1::int[])', [createdUsers.tienda]);
    } finally {
        await pool.end();
    }
}
