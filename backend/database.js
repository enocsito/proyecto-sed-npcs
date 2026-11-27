import pg from 'pg';
export const dbReady = !!(process.env.DB_HOST && process.env.DB_USER && process.env.DB_PASSWORD);
export const pool = new pg.Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 5432),
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  max: 5,
  connectionTimeoutMillis: 5000,
  statement_timeout: 5000
});
pool.on('error', err => console.error('PostgreSQL pool:', err.message));
export function adminPool() {
  const admin = new pg.Pool({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 5432),
    database: process.env.DB_NAME,
    user: process.env.POSTGRES_USER || process.env.DB_USER,
    password: process.env.POSTGRES_PASSWORD || process.env.DB_PASSWORD,
    max: 3,
    connectionTimeoutMillis: 5000
  });
  admin.on('error', err => console.error('PostgreSQL admin pool:', err.message));
  return admin;
}
export async function ensureAppRole(client) {
  const appUser = process.env.DB_USER;
  const appPass = process.env.DB_PASSWORD;
  const adminUser = process.env.POSTGRES_USER;
  if (!appUser || !appPass || !adminUser || appUser === adminUser) return;
  await client.query("SELECT set_config('app.db_user', $1, true), set_config('app.db_password', $2, true)", [appUser, appPass]);
  await client.query(`DO $$
  DECLARE
    role_name text := current_setting('app.db_user');
    role_pass text := current_setting('app.db_password');
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('CREATE ROLE %I WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD %L', role_name, role_pass);
    ELSE
      EXECUTE format('ALTER ROLE %I WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD %L', role_name, role_pass);
    END IF;
    EXECUTE format('GRANT USAGE ON SCHEMA public TO %I', role_name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO %I', role_name);
    EXECUTE format('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO %I', role_name);
  END $$`);
}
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
