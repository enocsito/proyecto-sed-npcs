# Restauración e inicialización de PostgreSQL — nPCs

> **PR 6 — Despliegue en Ubuntu Server y restauración**  
> Rama: `feature/despliegue-ubuntu-server`  
> Proyecto: nPCs / Node.js + Express + PostgreSQL 18 en Docker Compose  
> Entorno de ensayo: VM Ubuntu Server, red de laboratorio aislada y autorizada.

## 1. Objetivo y alcance

Documentar **dos procedimientos diferentes**, exigidos en el plan de implementación:

1. **Restaurar los datos de referencia** desde el respaldo de PostgreSQL incluido en el ZIP original, utilizando `pg_restore` y una base de datos vacía. Este es el escenario que se debe probar para la PR 6.
2. **Inicializar una instalación nueva** sin respaldo, mediante `npm run db:init`, para demostrar que el proyecto puede instalarse desde cero.

Los dos procedimientos **no deben ejecutarse consecutivamente sobre la misma base**. Si ya hay datos restaurados, se utiliza `npm run db:upgrade` para aplicar las migraciones disponibles, después de comprobar que el respaldo es compatible.

La validación requerida no termina cuando `pg_restore` finaliza: debe comprobarse el catálogo, las cuentas de los roles, el stock, las imágenes asociadas y una compra que genere una factura. El PDF *Definición del Proyecto* exige instalación local en una VM Linux Server, sin nube, dentro de la red autorizada y un ensayo de instalación de **30 minutos**.

> **Estado de la evidencia:** esta guía describe los comandos a ejecutar, pero no afirma que el respaldo se haya restaurado correctamente. El archivo mencionado más abajo es el nombre comunicado para la VM, no una copia incluida en Git. Los resultados deben registrarse después de probarlos.

## 2. Correspondencia con el repositorio

La rama `develop` contiene:

| Archivo | Función |
| --- | --- |
| `backend/compose.yaml` | Servicio `postgres` con `postgres:18-bookworm`, salud `pg_isready`, puerto `55432:5432` y volumen persistente `npcs_pgdata`. |
| `backend/.env.example` | Configuración de Express, la conexión del usuario de aplicación y la configuración del administrador de PostgreSQL. |
| `backend/database.js` | Conexiones `pg`, conexión administrativa y permisos del rol de aplicación `npcs_app`. |
| `backend/scripts/init-db.js` | Crea el esquema, carga el CSV inicial y crea cuentas de demostración; solo para una base nueva. |
| `backend/scripts/upgrade-db.js` | Aplica `commerce-schema.sql`, `catalog-schema.sql` y configura el rol de la aplicación. |
| `backend/schema.sql` | Esquema inicial. |
| `backend/commerce-schema.sql` | Extensiones de comercio. |
| `backend/catalog-schema.sql` | Extensiones del catálogo. |

**Importante:** el README y el código actual de `develop` utilizan **PostgreSQL**, no SQL Server. El servicio PostgreSQL se ejecuta en Docker; Express se conecta desde Ubuntu con `DB_HOST=127.0.0.1` y `DB_PORT=55432`.

## 3. Requisitos previos

- Docker Engine y el complemento `docker compose` instalados y operativos.
- Proyecto ubicado en `/opt/npcs` (ajustar la ruta si se clonó en otra carpeta).
- `backend/.env` creado desde `.env.example`, con credenciales **privadas y distintas** para `POSTGRES_PASSWORD` y `DB_PASSWORD`; nunca subir este archivo a Git.
- Node.js compatible y dependencias instaladas mediante `npm ci`.
- Respaldo del ZIP original disponible **fuera del repositorio**; en los ejemplos de esta VM: `/home/ccruz/npcs-demo-20261112-193709.dump`.
- Aprobación del docente para usar la VM en una red aislada: el puerto TCP `55432` está intencionalmente publicado por la práctica.

Trabajar desde el directorio del backend para que Docker Compose localice `compose.yaml` y `.env`:

```bash
cd /opt/npcs/backend
pwd
ls -l compose.yaml .env.example package.json
sudo docker compose config --quiet
```

Si el directorio es otro, sustituir `/opt/npcs/backend` en toda la guía. Los comandos con redirección `<` leen un archivo del **sistema Ubuntu anfitrión**, no del contenedor.

## 4. Identificar y comprobar el respaldo antes de restaurarlo

Definir una variable para evitar errores al copiar el nombre del archivo:

```bash
RESPALDO=/home/ccruz/npcs-demo-20261112-193709.dump
ls -lh "$RESPALDO"
file "$RESPALDO"
sha256sum "$RESPALDO"
```

Registrar tamaño, tipo y SHA-256 en las evidencias, sin publicar el archivo de respaldo. Comprobar que el contenedor está iniciado:

```bash
cd /opt/npcs/backend
sudo docker compose up -d --wait
sudo docker compose ps
sudo docker compose logs --tail=30 postgres
```

Para un respaldo PostgreSQL de formato personalizado o de directorio/tar, `pg_restore --list` permite inspeccionar su contenido sin modificar ninguna base:

```bash
sudo docker compose exec -T postgres \
  pg_restore --list < "$RESPALDO"
```

**Resultado esperado:** lista de objetos como esquemas, tablas, datos de tablas y secuencias. Esto confirma que `pg_restore` puede **leer la estructura** del archivo; **no demuestra** todavía compatibilidad de la restauración.

Si `file` identifica un **script SQL de texto plano**, no es el formato apropiado para `pg_restore`; usar la variante con `psql` de la sección 6.

### Problemas frecuentes en esta comprobación

- `No such file or directory`: comprobar el nombre exacto con `ls -lb /home/ccruz/*dump*`.
- `no configuration file provided: not found`: ejecutar el comando desde `/opt/npcs/backend` o añadir `-f /opt/npcs/backend/compose.yaml` a `sudo docker compose`.
- `service "postgres" is not running`: iniciar primero `sudo docker compose up -d --wait`.
- `input file does not appear to be a valid archive`: comprobar con `file` si es SQL plano, archivo comprimido de otra forma o un respaldo incompleto.

## 5. Elegir el escenario antes de ejecutar cambios

| Situación | Procedimiento correcto |
| --- | --- |
| VM/base recién creada, vacía, con el respaldo del ZIP | Restaurar el respaldo (sección 6), luego evaluar `db:upgrade`. **No ejecutar `db:init` antes.** |
| VM/base recién creada, vacía, sin respaldo | Ejecutar `npm run db:init` (sección 7). |
| Base con productos, cuentas o facturas ya existentes | **No restaurar encima ni reinicializar**. Hacer una copia de seguridad y usar otra base/VM para el ensayo. |
| Base restaurada correctamente, necesita extensiones actuales | Ejecutar `npm run db:upgrade`, revisar compatibilidad y verificar los datos. |

### Comprobar si la base está vacía

```bash
sudo docker compose exec -T postgres sh -c \
  'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "\dt public.*"'
```

Si aparecen tablas y datos del proyecto, considerar la base **existente**. En caso de duda, no continuar con una restauración sobre esa base. Es preferible ensayar con otra VM o una base separada.

### Salvaguarda de datos existentes

Antes de modificar una base que ya contenga información importante, generar un respaldo privado mediante:

```bash
mkdir -p /home/ccruz/npcs-backups
chmod 700 /home/ccruz/npcs-backups

sudo docker compose exec -T postgres sh -c \
  'pg_dump -Fc -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
  > /home/ccruz/npcs-backups/npcs-previo-pr6.dump

chmod 600 /home/ccruz/npcs-backups/npcs-previo-pr6.dump
```

Comprobar el nuevo archivo con `pg_restore --list` antes de considerarlo válido. Este paso **no autoriza** borrar el volumen original.

## 6. Escenario A: restaurar el respaldo original

Este procedimiento debe probarse sobre una **base vacía**, preferiblemente en una VM limpia o copia aislada de la VM. No utilizar `docker compose down -v` para conseguir una base vacía: esa opción elimina volúmenes y puede destruir datos del proyecto.

### 6.1. Detener temporalmente Express

Si existe el servicio de la PR 6:

```bash
sudo systemctl stop npcs
```

Esto evita escrituras nuevas mientras se restaura. No es necesario detener PostgreSQL.

### 6.2. Restaurar un archivo compatible con `pg_restore`

Después de confirmar que la base de destino está vacía:

```bash
cd /opt/npcs/backend
RESPALDO=/home/ccruz/npcs-demo-20261112-193709.dump

sudo docker compose exec -T postgres sh -c \
  'pg_restore --verbose --exit-on-error --single-transaction \
    --no-owner --no-acl \
    -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
  < "$RESPALDO"
```

- `--no-owner --no-acl` evita aplicar los propietarios y privilegios del servidor de origen.
- `--exit-on-error` detiene la operación ante fallos; `--single-transaction` intenta restaurar de forma atómica.
- **No** se usa `--clean` ni `--create`, para evitar modificar bases existentes o crear una base con nombre inesperado.
- No asumir éxito si aparecen errores: guardar el mensaje y revisar la compatibilidad del respaldo con el esquema del repositorio.

### 6.3. Variante para un respaldo `.sql` plano

Solo si `file` identifica un script SQL plano:

```bash
RESPALDO_SQL=/home/ccruz/respaldo.sql

sudo docker compose exec -T postgres sh -c \
  'psql -X -v ON_ERROR_STOP=1 \
    -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
  < "$RESPALDO_SQL"
```

**Nota:** la variante SQL plana no tiene la misma garantía de transacción única que la orden anterior. Verificar si el archivo contiene instrucciones propias `CREATE DATABASE`, `\connect` o transacciones antes de ejecutarlo.

### 6.4. Migrar/actualizar el esquema actual

Después de una restauración correcta y de comprobar que las tablas principales son compatibles con el código de nPCs:

```bash
cd /opt/npcs/backend
npm ci
npm run db:upgrade
```

El script aplica los esquemas de comercio y catálogo y configura los permisos de `DB_USER` mediante `ensureAppRole`. **No** se deben sobrescribir las cuentas, precios o existencias del respaldo.

Si `db:upgrade` falla, no continuar con `db:init` ni modificar tablas a ciegas: registrar el error y comparar el esquema restaurado con los archivos SQL del repositorio.

### 6.5. Verificar tablas y datos

```bash
sudo docker compose exec -T postgres sh -c \
  'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "\dt public.*"'
```

Una vez confirmados los nombres de las tablas, abrir `psql`:

```bash
sudo docker compose exec postgres sh -c \
  'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
```

En la consola `psql`, ejecutar estas consultas si las tablas existen:

```sql
SELECT COUNT(*) AS categorias FROM categoria;
SELECT COUNT(*) AS productos FROM producto;
SELECT COUNT(*) AS ofertas FROM tiendaxproducto;
SELECT COUNT(*) AS compradores FROM cliente;
SELECT COUNT(*) AS vendedores FROM tienda;
SELECT COUNT(*) AS facturas FROM factura;
```

Para confirmar inventario y precios:

```sql
SELECT COUNT(*) AS ofertas_con_stock
FROM tiendaxproducto
WHERE stock > 0 AND precio_de_tienda > 0;
```

Si el esquema restaurado no incluye una tabla o columna esperada, **registrar la diferencia** y no afirmar que la aplicación es compatible hasta resolverla. Salir con `\q`.

### 6.6. Comprobar el sitio con la base restaurada

```bash
sudo systemctl start npcs
sudo systemctl status npcs --no-pager
sudo journalctl -u npcs -n 40 --no-pager
curl -I http://127.0.0.1:5000
```

Cuando Nginx ya esté configurado, probar además:

```bash
curl -I http://127.0.0.1
```

Desde otra computadora **autorizada en la red aislada** se debe validar:

1. Inicio y catálogo (categorías, imágenes disponibles, precios y existencias).
2. Inicio de sesión de comprador; selección de una o varias piezas.
3. Generación de factura de prueba e historial de facturas.
4. Cambio de stock tras la compra, sin duplicar la compra al repetir una solicitud.
5. Accesos separados de vendedor y administrador, según los permisos de la aplicación.

No usar datos personales reales en el entorno con vulnerabilidades intencionales.

## 7. Escenario B: instalación nueva sin respaldo (`db:init`)

**Ejecutar únicamente sobre otra base vacía**, en un ensayo limpio y separado del escenario A:

```bash
cd /opt/npcs/backend
npm ci
sudo docker compose up -d --wait
npm run db:init
```

De acuerdo con `backend/scripts/init-db.js`, este comando:

- Crea el esquema inicial y las extensiones de comercio/catálogo.
- Carga procesadores del archivo `backend/cpu_csv.csv` y sus ofertas iniciales.
- Crea las cuentas ficticias de comprador y vendedor definidas por el script.
- Prepara los permisos del usuario `DB_USER`.

**No repetir `db:init`** sobre una base que ya fue inicializada: el script detecta cuentas existentes y no debe utilizarse para reestablecer datos.

Para una instalación ya existente que necesite las extensiones previstas por el repositorio:

```bash
npm run db:upgrade
```

La ampliación del catálogo con `npm run db:import-parts` y la sincronización de imágenes se documenta en el README; **no son un sustituto de la restauración del respaldo**.

## 8. Persistencia, reinicio y diagnóstico

`backend/compose.yaml` declara el volumen persistente `npcs_pgdata` y `restart: unless-stopped`. Al detener el contenedor normalmente, los datos deben conservarse.

```bash
sudo docker compose ps
sudo docker volume inspect npcs_pgdata
sudo systemctl is-enabled docker
sudo systemctl is-enabled nginx
sudo systemctl is-enabled npcs
```

Después de un reinicio controlado de Ubuntu, repetir las comprobaciones y realizar **una lectura real del catálogo**. La persistencia del volumen no basta si Express arranca antes de que PostgreSQL esté disponible; revisar el estado y los logs en caso de error:

```bash
sudo docker compose logs --tail=80 postgres
sudo journalctl -u npcs -n 80 --no-pager
sudo journalctl -u nginx -n 40 --no-pager
```

> **Nunca ejecutar sin copia de seguridad y autorización explícita:** `docker compose down -v`, `docker volume rm npcs_pgdata`, comandos `DROP DATABASE` ni restauraciones destructivas con `--clean`.

## 9. Registro de evidencia de la PR 6

| Evidencia | Resultado / archivo de evidencia |
| --- | --- |
| Fecha y versión exacta de Ubuntu Server | Pendiente |
| Versión de Docker / Compose y PostgreSQL | Pendiente |
| Commit/tag del código desplegado | Pendiente |
| Origen, tamaño y SHA-256 del respaldo del ZIP | Pendiente |
| `pg_restore --list` identifica objetos | Pendiente |
| Restauración en base vacía finaliza sin errores | Pendiente |
| `npm run db:upgrade` finaliza correctamente | Pendiente |
| Consultas verifican catálogo, cuentas, precios y stock | Pendiente |
| Compra y factura desde otro equipo autorizado | Pendiente |
| Persistencia después de reiniciar Ubuntu | Pendiente |
| Ensayo de instalación cronometrado (máximo 30 minutos) | Pendiente |

Para registrar comandos de verificación de manera segura pueden guardarse capturas o salidas **sin contraseñas, hashes, cookies, tokens ni datos personales reales**. No subir el `.dump`, el `.env`, volúmenes de Docker, ni volcados completos de las tablas.

## 10. Seguridad y limitaciones

El despliegue del curso conserva dos vulnerabilidades intencionales ya documentadas en el README: inyección SQL en `/search` y publicación del puerto de PostgreSQL `55432`. Esa publicación **no es adecuada para producción**. La VM de demostración debe mantenerse desconectada de Internet y limitada al segmento de laboratorio autorizado; usar datos ficticios.

La disponibilidad de una IP por DHCP **no protege** por sí sola la base expuesta. No conectar este servidor vulnerable por puente a la red universitaria general. En un entorno real, el puerto de PostgreSQL debe limitarse a `127.0.0.1` o a la red interna de Docker, según las mitigaciones del README.

## 11. Referencias internas

- `README.md` del repositorio nPCs (rama `develop`), apartados **Ejecutar en local**, **Verificación** y **Vulnerabilidades intencionales**.
- `PLAN-IMPLEMENTACION.md`, apartados **Cómo usar el ZIP de referencia**, **Entorno de entrega**, **PR 6** y **PostgreSQL y datos de referencia**.
- `DefinicióndelProyecto.pdf`, páginas 2 a 5: red y despliegue local, vulnerabilidades, GitFlow y ensayo de 30 minutos.
- `backend/compose.yaml`, `backend/scripts/init-db.js`, `backend/scripts/upgrade-db.js` y `backend/database.js` de `develop`.

Este documento es el entregable de documentación correspondiente al commit:

```text
docs(db): documenta restauracion de postgresql
```
