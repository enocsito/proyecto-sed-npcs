import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {parseArgs} from 'node:util';
import {parse} from 'csv-parse/sync';
import {catalogFiles} from '../catalog-data.js';
import {adminPool, ensureAppRole} from '../database.js';

const pool = adminPool();

const dataset = new URL('../data/pc-part-dataset/', import.meta.url);
const referenceSeller = 'vendedor.prueba@npcs.test';

function parseParts(csv, filename, limit) {
    const rows = parse(csv, {columns: true, skip_empty_lines: true, bom: true, trim: true});
    const selected = new Map();
    for (const [index, row] of rows.entries()) {
        const {price, price_per_gb, ...identity} = row;
        if (!row.name || !/^\d+(?:\.\d+)?$/.test(price) || Number(price) <= 0) continue;
        if (row.name.length > 250 || Number(price) > 9999999999.99) {
            throw new Error(`Datos fuera de rango en ${filename}, fila ${index + 2}.`);
        }
        const normalized = Object.keys(identity).sort().map(key => [key, identity[key].toLowerCase().replace(/\s+/g, ' ')]);
        const key = createHash('sha256').update(JSON.stringify([filename, normalized])).digest('hex');
        if (!selected.has(key)) selected.set(key, {key, row, line: index + 2});
        if (selected.size === limit) break;
    }
    return [...selected.values()];
}

async function main() {
    const {values} = parseArgs({options: {limit: {type: 'string', default: '15'}, 'dry-run': {type: 'boolean'}}});
    const limit = Number(values.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('Usa --limit entre 1 y 100 por categoría.');
    const revision = (await readFile(new URL('REVISION', dataset), 'utf8')).trim();
    if (!/^[a-f0-9]{40}$/.test(revision)) throw new Error('La revisión del dataset no es válida.');
    const selections = await Promise.all(catalogFiles.map(async ([file, category]) => ({
        file, category, parts: parseParts(await readFile(new URL(file, dataset), 'utf8'), file, limit)
    })));
    if (values['dry-run']) {
        for (const {category, parts} of selections) console.log(`${category}: ${parts.length} candidatos con precio histórico`);
        return;
    }

    const client = await pool.connect();
    const summary = [];
    try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock($1)', [874336]);
        await client.query(await readFile(new URL('../catalog-schema.sql', import.meta.url), 'utf8'));
        const {rows: [store]} = await client.query('SELECT id FROM tienda WHERE lower(correo_electronico)=$1', [referenceSeller]);
        if (!store) throw new Error('Falta el vendedor de prueba. Inicializa nPCs antes de importar.');
        for (const {file, category, parts} of selections) {
            const {rows: [categoryRow]} = await client.query(`INSERT INTO categoria (nombre) VALUES ($1)
                ON CONFLICT (nombre) DO UPDATE SET nombre=EXCLUDED.nombre RETURNING id`, [category]);
            let added = 0;
            for (const {key, row, line} of parts) {
                const {rows: [product]} = await client.query(`INSERT INTO producto
                    (nombre, id_categoria, csv_source, csv_row, csv_data, catalog_key)
                    VALUES ($1, $2, $3, $4, $5, $6)
                    ON CONFLICT (catalog_key) DO NOTHING RETURNING id`,
                [row.name, categoryRow.id, `pc-part-dataset/${file}`, line, {...row, _dataset_revision: revision}, key]);
                if (!product) continue;
                await client.query(`INSERT INTO tiendaxproducto (id_tienda, id_producto, precio_de_tienda, stock)
                    VALUES ($1, $2, $3, 10)`, [store.id, product.id, row.price]);
                added++;
            }
            summary.push(`${category}: ${added} nuevos, ${parts.length - added} ya importados`);
        }
        await ensureAppRole(client);
        await client.query('COMMIT');
        for (const line of summary) console.log(line);
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
}

try {
    await main();
} catch (error) {
    console.error('Importación:', error.message);
    process.exitCode = 1;
} finally {
    await pool.end();
}
