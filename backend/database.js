import pg from 'pg';
export const dbReady = !!(process.env.DB_HOST && process.env.DB_USER && process.env.DB_PASSWORD);
export const pool = new pg.Pool({host:process.env.DB_HOST, port:Number(process.env.DB_PORT || 5432), database:process.env.DB_NAME, user:process.env.DB_USER, password:process.env.DB_PASSWORD, max:5, connectionTimeoutMillis:5000});
// Named parameters keep values separate from SQL; route table names are internal constants.
export class PgRequest {
  constructor(connection = pool) { this.connection = connection; this.params = new Map(); }
  input(name, value) { this.params.set(name, value); return this; }
  async query(text) {
    const values = [], indexes = new Map();
    const query = text.replace(/@([a-zA-Z][a-zA-Z0-9_]*)/g, (_, name) => {
      if (!this.params.has(name)) throw Error('Missing query parameter');
      if (!indexes.has(name)) { values.push(this.params.get(name)); indexes.set(name, values.length); }
      return '$' + indexes.get(name);
    });
    const result = await this.connection.query(query, values);
    return {recordset:result.rows, rowsAffected:[result.rowCount]};
  }
}
export class PgTransaction {
  async begin() { this.client = await pool.connect(); try { await this.client.query('BEGIN'); } catch(e) { this.client.release(); throw e; } }
  query(text, values) { return this.client.query(text, values); }
  async commit() { await this.client.query('COMMIT'); this.client.release(); this.client = null; }
  async rollback() { if(this.client) { try { await this.client.query('ROLLBACK'); } finally { this.client.release(); this.client = null; } } }
}
export async function db() { if(!dbReady) throw Error('Configure PostgreSQL en .env'); return {request:()=>new PgRequest()}; }
