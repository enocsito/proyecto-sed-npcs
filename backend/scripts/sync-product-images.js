import {createHash, randomUUID} from 'node:crypto';
import {mkdir, readFile, rename, unlink, writeFile} from 'node:fs/promises';
import {setTimeout as pause} from 'node:timers/promises';
import {parseArgs} from 'node:util';
import {catalogVariant} from '../catalog-data.js';
import {pool} from '../database.js';

const commons = 'https://commons.wikimedia.org/w/api.php';
const directory = new URL('../../frontend/assets/components/', import.meta.url);
const seed = new URL('../data/component-photos.json', import.meta.url);
const userAgent = 'nPCs/1.0 (academic catalog PoC; local import)';
const imageLimit = 5 * 1024 * 1024;

async function request(address, parameters, headers = {}) {
    const url = new URL(address);
    url.search = new URLSearchParams(parameters);
    const response = await fetch(url, {
        headers: {'User-Agent': userAgent, ...headers},
        redirect: 'error',
        signal: AbortSignal.timeout(12000)
    });
    if (!response.ok) throw Object.assign(new Error(`Consulta HTTP ${response.status}`), {status: response.status});
    return response.json();
}

function hasExternalPhoto(value) {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    if (url.hostname === 'pcpartpicker.com' && url.pathname === '/favicon.ico') return false;
    return url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === 'cdna.pcpartpicker.com');
}

const text = value => String(value || '').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const sameText = (left, right) => text(left).toLowerCase() === text(right).toLowerCase();

async function commonsPhoto(title) {
    if (!/^File:.+/i.test(title)) throw new Error('Identifica la foto aprobada con su título File: de Commons.');
    const response = await request(commons, {
        action: 'query', format: 'json', formatversion: '2', titles: title,
        prop: 'imageinfo', iiprop: 'url|extmetadata', iiurlwidth: '500'
    });
    const image = response.query?.pages?.[0]?.imageinfo?.[0];
    if (!image?.thumburl) return null;
    const meta = image.extmetadata;
    const licenseUrl = meta?.LicenseUrl?.value?.replace(/^http:/, 'https:');
    const license = text(meta?.LicenseShortName?.value);
    const author = text(meta?.Attribution?.value || meta?.Artist?.value);
    if (!licenseUrl || !license || !author ||
        !/^https:\/\/creativecommons\.org\/(?:licenses\/(?:by|by-sa)\/[234]\.\d|publicdomain\/zero\/1\.0)(?:\/|$)/.test(licenseUrl)) {
        return null;
    }
    return {
        imageUrl: image.thumburl, imageHosts: ['upload.wikimedia.org', 'thumb.wikimedia.org'],
        source: image.descriptionurl, author, license, licenseUrl
    };
}

async function icecatPhoto({brand, mpn, gtin}, apply) {
    const token = process.env.ICECAT_API_TOKEN;
    const contentToken = process.env.ICECAT_CONTENT_TOKEN;
    const username = process.env.ICECAT_USERNAME;
    if (!username && !token) throw new Error('Configura ICECAT_USERNAME o ICECAT_API_TOKEN en backend/.env.');
    if (!gtin && !(brand && mpn)) throw new Error('Se requiere marca y MPN exactos o GTIN.');
    const params = {lang: 'EN', content: 'essentialinfo,gallery'};
    if (!token) params.shopname = username;
    if (gtin) params.GTIN = gtin;
    else Object.assign(params, {Brand: brand, ProductCode: mpn});
    const headers = {};
    if (token) headers['api-token'] = token;
    if (contentToken) headers['content-token'] = contentToken;
    const {data, msg} = await request('https://live.icecat.biz/api', params, headers);
    if (msg !== 'OK' || !data?.EssentialInfo) return null;
    if (apply && (data.DemoAccount || sameText(username, 'openicecat-live') && !token)) {
        throw new Error('Usa tu cuenta Icecat para guardar imágenes.');
    }
    const identity = data.EssentialInfo;
    const codes = [identity.GTIN, identity.GTINs].flat(2).filter(Boolean);
    const exact = gtin
        ? codes.some(code => String(code?.GTIN || code).replace(/^0+/, '') === String(gtin).replace(/^0+/, ''))
        : sameText(identity.Brand, brand) && sameText(identity.ProductCode || identity.BrandPartCode, mpn);
    if (!exact) return null;
    const available = (data.Gallery || []).filter(photo => photo.Type && photo.Type !== 'BrandLogo'
        && String(photo.IsPrivate) === '0' && !photo.TaxonomyName && (photo.Pic500x500 || photo.LowPic));
    const photo = available.find(item => item.IsMain === 'Y') || available[0];
    if (!photo) return null;
    return {
        imageUrl: photo.Pic500x500 || photo.LowPic, imageHosts: ['images.icecat.biz'],
        source: 'https://www.icecat.org/', author: `${identity.Brand || brand || 'Fabricante'}, vía Icecat`,
        license: 'Open Icecat', licenseUrl: 'https://iceclog.com/content-license-icecat/'
    };
}

function extension(bytes) {
    if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'jpg';
    if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png';
    if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp';
    throw new Error('Formato de imagen no admitido.');
}

async function download({imageUrl, imageHosts, ...credit}) {
    const url = new URL(imageUrl);
    if (url.protocol !== 'https:' || !imageHosts.includes(url.hostname) || url.port || url.username || url.password) {
        throw new Error('La foto no está en el servidor HTTPS del proveedor.');
    }
    const response = await fetch(url, {
        headers: {'User-Agent': userAgent}, redirect: 'error', signal: AbortSignal.timeout(15000)
    });
    const mime = response.headers.get('content-type')?.split(';')[0];
    if (!response.ok || !['image/jpeg', 'image/png', 'image/webp'].includes(mime)) {
        throw new Error(`Descarga de imagen no disponible (HTTP ${response.status}).`);
    }
    if (Number(response.headers.get('content-length')) > imageLimit) throw new Error('Imagen superior a 5 MB.');
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
        size += chunk.length;
        if (size > imageLimit) throw new Error('Imagen superior a 5 MB.');
        chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks);
    const filename = `${createHash('sha256').update(bytes).digest('hex')}.${extension(bytes)}`;
    await mkdir(directory, {recursive: true});
    const temporary = new URL(`${filename}.${randomUUID()}.tmp`, directory);
    try {
        await writeFile(temporary, bytes);
        await rename(temporary, new URL(filename, directory));
    } finally {
        await unlink(temporary).catch(() => {});
    }
    return {...credit, path: `/assets/components/${filename}`};
}

async function discover(limit, offset) {
    const {rows} = await pool.query(`SELECT * FROM (
        SELECT p.id, p.nombre, p.csv_source, p.csv_data, c.nombre AS categoria,
            row_number() OVER (PARTITION BY c.id ORDER BY p.id) AS category_row
        FROM producto p JOIN categoria c ON c.id=p.id_categoria
        WHERE p.catalog_image IS NULL
        AND (coalesce(p.url_imagen,'')='' OR p.url_imagen ~* '^https?://pcpartpicker[.]com/favicon[.]ico([?].*)?$')
        AND EXISTS (SELECT 1 FROM tiendaxproducto offer WHERE offer.id_producto=p.id)
    ) candidates ORDER BY category_row, categoria LIMIT $1 OFFSET $2`, [limit, offset]);
    const results = [];
    let rateLimited = false;
    for (const product of rows) {
        const name = product.nombre.replace(/["\\]/g, '');
        const variant = catalogVariant(product).replace(/["\\]/g, '');
        try {
            const response = await request(commons, {
                action: 'query', format: 'json', list: 'search', srnamespace: '6', srlimit: '3',
                srsearch: `intitle:"${name}" ${variant ? `"${variant}"` : ''}`
            });
            results.push({productId: product.id, name: product.nombre, category: product.categoria, variant,
                candidates: (response.query?.search || []).map(file => ({
                    commons: file.title, source: `https://commons.wikimedia.org/?curid=${file.pageid}`
                }))});
        } catch (error) {
            if (error.status === 429) {
                rateLimited = true;
                break;
            }
            results.push({productId: product.id, name: product.nombre, error: error.message});
        }
        await pause(1000);
    }
    console.log(JSON.stringify({offset, nextOffset: offset + results.length, rateLimited, results}, null, 2));
}

async function sync(entries, apply) {
    const counts = {ready: 0, applied: 0, skipped: 0, pending: 0};
    for (const entry of entries) {
        try {
            const {rows} = await pool.query(`SELECT p.id, p.url_imagen, p.catalog_image
                FROM producto p JOIN categoria c ON c.id=p.id_categoria
                WHERE lower(p.nombre)=lower($1) AND c.nombre=$2
                AND (p.csv_data @> $3::jsonb OR $3::jsonb='{}'::jsonb)
                AND ($4::int IS NULL OR p.id=$4)`,
            [entry.name, entry.category, entry.match || {}, entry.productId || null]);
            const candidates = rows.filter(row => !hasExternalPhoto(row.url_imagen) && !row.catalog_image);
            if (rows.length && !candidates.length) {
                counts.skipped++;
                console.log(`${entry.name}: ya tiene foto`);
                continue;
            }
            if (candidates.length !== 1) throw new Error('Identificador ausente o ambiguo. Usa productId o match.');
            const photo = entry.commons ? await commonsPhoto(entry.commons) : await icecatPhoto(entry.icecat || {}, apply);
            if (!photo) throw new Error('No hay una foto autorizada y verificable.');
            counts.ready++;
            if (apply) {
                const credit = await download(photo);
                const result = await pool.query(`UPDATE producto SET catalog_image=$1
                    WHERE id=$2 AND catalog_image IS NULL AND url_imagen IS NOT DISTINCT FROM $3`,
                [credit, candidates[0].id, candidates[0].url_imagen]);
                counts.applied += result.rowCount;
                console.log(`${entry.name}: ${result.rowCount ? 'foto guardada' : 'cambió durante la consulta'}`);
            } else {
                console.log(`${entry.name}: foto verificada (${photo.license})`);
            }
        } catch (error) {
            counts.pending++;
            console.log(`${entry.name}: pendiente (${error.message})`);
            if (error.status === 429) break;
        }
    }
    console.log(JSON.stringify(counts));
}

try {
    const {values} = parseArgs({options: {
        manifest: {type: 'string'}, apply: {type: 'boolean'},
        discover: {type: 'boolean'}, limit: {type: 'string', default: '12'}, offset: {type: 'string', default: '0'}
    }});
    if (values.discover) {
        if (values.apply || values.manifest) throw new Error('Ejecuta el descubrimiento por separado.');
        const limit = Number(values.limit);
        const offset = Number(values.offset);
        if (!Number.isInteger(limit) || limit < 1 || limit > 30) throw new Error('Usa --limit entre 1 y 30.');
        if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('Usa --offset con un entero no negativo.');
        await discover(limit, offset);
    } else {
        const entries = JSON.parse(await readFile(values.manifest || seed, 'utf8'));
        if (!Array.isArray(entries)) throw new Error('El manifiesto debe ser una lista JSON.');
        await sync(entries, values.apply);
    }
} catch (error) {
    console.error('Imágenes:', error.message);
    process.exitCode = 1;
} finally {
    await pool.end();
}
