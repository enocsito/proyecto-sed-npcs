import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import {parseArgs} from 'node:util';
import {indexedPhotoUrl} from '../catalog-data.js';
import {pool} from '../database.js';

const words = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const number = value => {
    const match = String(value ?? '').match(/\d+(?:\.\d+)?/);
    return match ? String(Number(match[0])) : '';
};
const capacity = value => {
    const amount = number(value);
    return amount && /\btb\b/i.test(value) ? String(Number(amount) * 1000) : amount;
};
const digits = value => String(value ?? '').match(/\d+(?:\.\d+)?/g)?.map(Number).join(',') || '';
const modular = value => ['false', 'no', 'none'].includes(words(value)) ? 'none' : words(value);
const efficiency = value => words(value) === '80' ? 'plus' : words(value).replace(/^80(?: plus)?\s*/, '');
const psu = value => number(value) || 'none';
const rules = {
    cpu: [
        ['core_count', 'Core Count', number], ['core_clock', 'Performance Core Clock', number],
        ['boost_clock', 'Performance Core Boost Clock', number], ['tdp', 'TDP', number],
        ['microarchitecture', 'Microarchitecture'], ['graphics', 'Integrated Graphics']
    ],
    motherboard: [
        ['socket', 'Socket / CPU'], ['form_factor', 'Form Factor'], ['max_memory', 'Memory Max', number],
        ['memory_slots', 'Memory Slots', number], ['color', 'Color']
    ],
    'video-card': [
        ['chipset', 'Chipset'], ['memory', 'Memory', number], ['length', 'Length', number],
        ['color', 'Color'], ['core_clock', 'Core Clock', number], ['boost_clock', 'Boost Clock', number]
    ],
    memory: [
        ['speed', 'Speed', digits], ['modules', 'Modules', digits], ['color', 'Color'],
        ['cas_latency', 'CAS Latency', number]
    ],
    'internal-hard-drive': [
        ['capacity', 'Capacity', capacity], ['form_factor', 'Form Factor'], ['interface', 'Interface'],
        ['type', 'Type', value => /^\d+$/.test(value) ? words(value) : number(value) || words(value)]
    ],
    'power-supply': [
        ['type', 'Type'], ['wattage', 'Wattage', number], ['efficiency', 'Efficiency Rating', efficiency],
        ['modular', 'Modular', modular], ['color', 'Color']
    ],
    case: [
        ['type', 'Type'], ['color', 'Color'], ['psu', 'Power Supply', psu], ['side_panel', 'Side Panel']
    ]
};

function partType(source) {
    if (source === 'cpu_csv.csv') return 'cpu';
    return source?.match(/^pc-part-dataset\/([a-z-]+)\.csv$/)?.[1];
}

function isPhoto(row) {
    if (!indexedPhotoUrl(row.image_url) || !URL.canParse(row.url)) return false;
    const product = new URL(row.url);
    return product.protocol === 'https:'
        && /(^|\.)pcpartpicker\.com$/.test(product.hostname)
        && product.pathname.startsWith('/product/');
}

function sameVariant(part, indexed, category) {
    return rules[category].every(([field, label, canonical = words]) => {
        const value = part.csv_data[field];
        if (!value && field !== 'psu') return true;
        return canonical(value) === canonical(indexed.specs[label]);
    });
}

async function main() {
    const {values} = parseArgs({options: {file: {type: 'string'}, apply: {type: 'boolean'}}});
    if (!values.file) throw new Error('Indica el índice JSONL con --file.');
    const {rows: products} = await pool.query(`SELECT id,nombre,csv_source,csv_data,url_imagen,
        EXISTS (SELECT 1 FROM tiendaxproducto o WHERE o.id_producto=p.id) AS visible
        FROM producto p WHERE catalog_image IS NULL AND csv_data IS NOT NULL
        AND (coalesce(url_imagen,'')='' OR url_imagen ~* '^https?://pcpartpicker[.]com/favicon[.]ico([?].*)?$')`);
    const byName = new Map();
    for (const part of products) {
        const category = partType(part.csv_source);
        if (!category || !Object.hasOwn(rules, category)) continue;
        const key = `${category}:${words(part.nombre)}`;
        if (!byName.has(key)) byName.set(key, []);
        byName.get(key).push(part);
    }

    const matches = new Map();
    const lines = createInterface({input: createReadStream(values.file, {encoding: 'utf8'}), crlfDelay: Infinity});
    for await (const line of lines) {
        if (!line.trim()) continue;
        const row = JSON.parse(line);
        const parts = byName.get(`${row.category}:${words(row.name)}`);
        if (!parts || !row.specs || !isPhoto(row)) continue;
        for (const part of parts) {
            if (!sameVariant(part, row, row.category)) continue;
            if (!matches.has(part.id)) matches.set(part.id, new Map());
            matches.get(part.id).set(indexedPhotoUrl(row.image_url), row.url);
        }
    }
    const selections = [];
    let ambiguous = 0;
    for (const part of products) {
        const options = matches.get(part.id);
        if (!options) continue;
        if (options.size !== 1) { ambiguous++; continue; }
        const [[path, source]] = options;
        selections.push({part, photo: {path, source, author: 'PCPartPicker'}});
    }
    const counts = {};
    for (const {part} of selections) {
        if (part.visible) {
            const category = partType(part.csv_source);
            counts[category] = (counts[category] || 0) + 1;
        }
    }
    console.log(JSON.stringify({matches: selections.length, visible: counts, ambiguous}, null, 2));
    if (!values.apply) return;
    const client = await pool.connect();
    let saved = 0;
    try {
        await client.query('BEGIN');
        for (const {part, photo} of selections) {
            const result = await client.query(`UPDATE producto SET catalog_image=$1
                WHERE id=$2 AND catalog_image IS NULL AND url_imagen IS NOT DISTINCT FROM $3`,
            [photo, part.id, part.url_imagen]);
            saved += result.rowCount;
        }
        await client.query('COMMIT');
        console.log(`Fotos enlazadas: ${saved}.`);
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
    console.error('Índice de fotos:', error.message);
    process.exitCode = 1;
} finally {
    await pool.end();
}
