import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {parseEnv} from 'node:util';
import {pool} from '../database.js';
let original;try{original=parseEnv(await readFile(new URL('../.env.sqlserver.backup',import.meta.url),'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
if(original){assert.equal(process.env.ADMIN_EMAIL,original.ADMIN_EMAIL);assert.equal(process.env.ADMIN_PASSWORD_HASH,original.ADMIN_PASSWORD_HASH);}
const child=spawn(process.execPath,['server.js'],{cwd:new URL('..',import.meta.url),env:{...process.env,PORT:'5055',NODE_ENV:'development'},stdio:['ignore','pipe','pipe']});
let errors='';child.stderr.on('data',b=>errors+=b);
const base='http://127.0.0.1:5055'; let buildId;
async function ready(){for(let i=0;i<50;i++){try{if((await fetch(base)).ok)return;}catch{}await new Promise(r=>setTimeout(r,100));}throw Error('Servidor no inició: '+errors);}
function session(){let cookie='',token='';return {async get(path){const r=await fetch(base+path,{headers:{cookie},redirect:'manual'});const c=r.headers.getSetCookie()[0];if(c)cookie=c.split(';')[0];const body=await r.text();token=body.match(/name="_csrf" value="([^"]+)"/)?.[1]||token;return {r,body};},async post(path,data,csrf=true){const r=await fetch(base+path,{method:'POST',headers:{cookie,'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({...data,...(csrf?{_csrf:token}:{})}),redirect:'manual'});const c=r.headers.getSetCookie()[0];if(c)cookie=c.split(';')[0];return r;}};}
try{
 await ready();
 const counts=(await pool.query(`SELECT
     (SELECT count(*) FROM producto WHERE csv_source='cpu_csv.csv')::int AS products,
     (SELECT count(*) FROM tiendaxproducto o JOIN producto p ON p.id=o.id_producto
         JOIN tienda t ON t.id=o.id_tienda
         WHERE p.csv_source='cpu_csv.csv' AND t.usuario='vendedor_prueba')::int AS offers`)).rows[0];
 assert.deepEqual(counts,{products:500,offers:257});
 const source=(await pool.query("SELECT csv_data FROM producto WHERE csv_source='cpu_csv.csv' ORDER BY csv_row")).rows;
 assert.equal(source.length,500);
 const anonymous=session();assert.equal((await anonymous.get('/panel/comprador')).r.status,302);
 const {r: register, body: registration} = await anonymous.get('/register');
 assert.equal(register.status, 200);
 assert.match(registration, /action="\/signup\/cliente"/);
 assert.equal((await anonymous.post('/signup/tienda', {})).status, 404);
 for(const url of ['/explorar/cpu','/search?q=Ryzen','/armar-pc','/builds'])assert.equal((await anonymous.get(url)).r.status,200);
 const {rowCount: imported} = await pool.query("SELECT id FROM producto WHERE csv_source LIKE 'pc-part-dataset/%' LIMIT 1");
 if (imported) {
     const {body: builder} = await anonymous.get('/armar-pc');
     for (const slug of ['placas-madre','gpu','memorias-ram','almacenamiento','fuentes-poder','gabinetes']) {
         const {r,body} = await anonymous.get(`/explorar/${slug}`);
         assert.equal(r.status,200);
         assert.match(body,/class="product-card"/);
         assert.match(body,/class="product-specs"/);
         assert.match(body,/Los precios y las existencias son simulados/);
         assert.match(body,/unidades? en stock|Agotado/);
         assert.ok(builder.includes(`name="part_${slug}" data-part>`));
     }
 }
 const {rows: [photo]} = await pool.query("SELECT catalog_image->>'path' AS path FROM producto WHERE catalog_image->>'path' LIKE '/assets/components/%' LIMIT 1");
 if (photo) {
     const response = await fetch(base + photo.path);
     assert.equal(response.status,200);
     assert.match(response.headers.get('content-type'),/^image\/(?:jpeg|png|webp)/);
     await response.arrayBuffer();
 }
 const buyer=session();await buyer.get('/signin');
 assert.equal((await buyer.post('/signin',{email:'comprador.prueba@npcs.test',password:'incorrecta'})).status,401);
 assert.equal((await buyer.post('/signin',{email:'comprador.prueba@npcs.test',password:'CompraNPCs!2026'},false)).status,403);
 assert.equal((await buyer.post('/signin',{email:'comprador.prueba@npcs.test',password:'CompraNPCs!2026'})).status,302);
 const bp=await buyer.get('/panel/comprador');assert.equal(bp.r.status,200);assert.ok(!bp.body.includes('No se pudieron cargar'));
 assert.equal((await buyer.get('/panel/vendedor')).r.status,403);assert.equal((await buyer.get('/panel/administrador')).r.status,403);
 const seller=session();await seller.get('/signin');assert.equal((await seller.post('/signin',{email:'vendedor.prueba@npcs.test',password:'VentaNPCs!2026'})).status,302);
 const sellerTotal=(await pool.query(`SELECT count(*)::int AS count FROM tiendaxproducto o
     JOIN tienda t ON t.id=o.id_tienda WHERE t.usuario='vendedor_prueba'`)).rows[0].count;
 const sp=await seller.get('/panel/vendedor');assert.equal(sp.r.status,200);assert.ok(sp.body.includes(`${sellerTotal} productos`));assert.equal((await seller.get('/panel/comprador')).r.status,403);
 const offer=(await pool.query('SELECT * FROM tiendaxproducto ORDER BY id_producto LIMIT 1')).rows[0];
 assert.equal((await seller.post('/panel/vendedor/precio',{productId:offer.id_producto,precio:offer.precio_de_tienda})).status,302);
 assert.equal((await seller.post('/panel/vendedor/precio',{productId:2147483647,precio:'1.00'})).status,403);
 assert.equal((await buyer.post('/panel/vendedor/precio',{productId:offer.id_producto,precio:'1.00'})).status,403);
 const name='Verificacion migracion '+Date.now();await buyer.get('/armar-pc');
 assert.equal((await buyer.post('/builds',{nombre_build:name,descripcion:'Prueba temporal',part_cpu:offer.id_producto})).status,302);
 buildId=(await pool.query('SELECT id FROM build WHERE nombre_build=$1',[name])).rows[0].id;
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM buildxproducto WHERE id_build=$1',[buildId])).rows[0].n,1);
 assert.equal((await buyer.post('/logout',{})).status,302);assert.equal((await buyer.get('/panel/comprador')).r.status,302);
 assert.equal(errors,'');
 console.log('PASS: 500 CPU, 257 ofertas; catálogo, búsqueda, configurador, login comprador/vendedor, paneles, roles, CSRF, edición de precio, build transaccional y logout. Administrador y hash preservados; login admin no probado sin contraseña.');
}finally{if(buildId){await pool.query('DELETE FROM buildxproducto WHERE id_build=$1',[buildId]);await pool.query('DELETE FROM build WHERE id=$1',[buildId]);}child.kill();await pool.end();}
