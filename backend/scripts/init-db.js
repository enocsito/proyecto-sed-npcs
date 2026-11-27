import {readFile} from 'node:fs/promises';
import {parse} from 'csv-parse/sync';
import bcrypt from 'bcrypt';
import {adminPool, ensureAppRole} from '../database.js';
const pool = adminPool();
const rows = parse(await readFile(new URL('../cpu_csv.csv', import.meta.url)), {columns:true, skip_empty_lines:true, bom:true});
const client = await pool.connect();
try {
  await client.query('BEGIN');
  await client.query(await readFile(new URL('../schema.sql', import.meta.url), 'utf8'));
  await client.query(await readFile(new URL('../commerce-schema.sql', import.meta.url), 'utf8'));
  await client.query(await readFile(new URL('../catalog-schema.sql', import.meta.url), 'utf8'));
  const users = [
    ['cliente','comprador.prueba@npcs.test','comprador_prueba','CompraNPCs!2026'],
    ['tienda','vendedor.prueba@npcs.test','vendedor_prueba','VentaNPCs!2026']
  ];
  let store;
  for(const [table,email,user,password] of users) {
    const existing = await client.query(`SELECT id FROM ${table} WHERE lower(correo_electronico)=lower($1) OR usuario=$2`,[email,user]);
    if(existing.rowCount) throw Error('Cuenta de prueba ya existe: no se sobrescribió. Usa npm run db:upgrade para actualizar una instalación existente.');
    const extra = table === 'tienda' ? ",nombre_tienda,url_tienda" : '';
    const vals = table === 'tienda' ? ",$6,$7" : '';
    const params = ['Prueba',table === 'tienda' ? 'Vendedor':'Comprador',email,user,await bcrypt.hash(password,12)];
    if(table === 'tienda') params.push('nPCs','');
    const result = await client.query(`INSERT INTO ${table}(nombres,apellidos,correo_electronico,usuario,contrasena${extra}) VALUES($1,$2,$3,$4,$5${vals}) RETURNING id`,params);
    if(table === 'tienda') store=result.rows[0].id;
  }
  const category = (await client.query("INSERT INTO categoria(nombre) VALUES('CPU') ON CONFLICT(nombre) DO UPDATE SET nombre=excluded.nombre RETURNING id")).rows[0].id;
  let prices=0, missing=0;
  const numeric = v => v === '' ? null : Number(v);
  for(const [index,r] of rows.entries()) {
    if(!r.name) throw Error(`Nombre faltante en fila ${index+2}`);
    const price = numeric(r.price);
    if(price!==null && (!Number.isFinite(price)||price<0)) throw Error(`Precio inválido en fila ${index+2}`);
    const result = await client.query('INSERT INTO producto(nombre,id_categoria,url_imagen,url,core_count,core_clock,boost_clock,microarchitecture,tdp,graphics,csv_source,csv_row,csv_data) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id', [r.name,category,r.image||null,r.amazon_link||null,numeric(r.core_count),numeric(r.core_clock),numeric(r.boost_clock),r.microarchitecture||null,numeric(r.tdp),r.graphics||null,'cpu_csv.csv',index+2,r]);
    if(price !== null) { await client.query('INSERT INTO tiendaxproducto(id_tienda,id_producto,precio_de_tienda,stock) VALUES($1,$2,$3,10)',[store,result.rows[0].id,price]); prices++; } else missing++;
  }
  await ensureAppRole(client);
  await client.query('COMMIT');
  console.log(JSON.stringify({imported:rows.length,priced:prices,withoutPrice:missing,accounts:2}));
} catch(e) { await client.query('ROLLBACK'); console.error(e.message); process.exitCode=1; }
finally { client.release(); await pool.end(); }
