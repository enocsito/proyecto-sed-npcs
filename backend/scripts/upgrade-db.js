import {readFile} from 'node:fs/promises';
import {adminPool, ensureAppRole} from '../database.js';

const pool = adminPool();
const client = await pool.connect();
try {
    await client.query('BEGIN');
    await client.query(await readFile(new URL('../commerce-schema.sql', import.meta.url), 'utf8'));
    await client.query(await readFile(new URL('../catalog-schema.sql', import.meta.url), 'utf8'));
    await ensureAppRole(client);
    await client.query('COMMIT');
    console.log('Esquema actualizado. Los productos, precios, cuentas y existencias ya registrados se conservaron.');
} catch (error) {
    await client.query('ROLLBACK');
    console.error('No se pudo actualizar el esquema:', error.message);
    process.exitCode = 1;
} finally {
    client.release();
    await pool.end();
}
