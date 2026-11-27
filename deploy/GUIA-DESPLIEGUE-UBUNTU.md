# Despliegue y restauración de nPCs en Ubuntu Server

## Propósito y alcance

Esta guía reúne la preparación de Ubuntu Server **26.04.1**, la configuración de Express, PostgreSQL 18, Nginx HTTP, el servicio systemd, la restauración de datos y las verificaciones del proyecto nPCs. Está basada en los archivos del repositorio `backend/` y `deploy/` de la rama de despliegue.

**Entorno permitido:** máquina virtual y segmento aislado autorizado por el docente, con datos y cuentas ficticios. El proyecto contiene dos vulnerabilidades deliberadas para el curso: inyección SQL en `GET /search` y publicación de PostgreSQL en `55432/tcp`. La segunda no se debe habilitar en una red pública, un hotspot ni la red general de la universidad. HTTP no cifra credenciales ni cookies: su uso se limita a esta práctica controlada y no es un despliegue seguro para producción.

El PDF de definición del proyecto establece un ensayo de instalación de **30 minutos**. El plan de implementación cita Ubuntu Server 24.04 como sistema propuesto; la VM utilizada en este proyecto es **26.04.1**, de modo que esa diferencia debe ser aceptada para la evaluación.

## Arquitectura y archivos

```text
Equipo autorizado --HTTP/80--> Nginx (VM Ubuntu, IP DHCP)
                                   |
                            127.0.0.1:5000
                                   |
                              Express/Node
                                   |
                            127.0.0.1:55432
                                   |
                           Docker PostgreSQL 18
                                   |
                        volumen persistente npcs_pgdata
```

- `backend/compose.yaml`: contenedor `postgres:18-bookworm`, volumen `npcs_pgdata`, publicación `55432:5432` y prueba de salud.
- `backend/.env.example`: variables públicas de ejemplo; `backend/.env` contiene credenciales privadas y no se versiona.
- `deploy/nginx/npcs-hardened-http.conf`: sitio HTTP con límites y proxy inverso.
- `deploy/systemd/npcs.service`: unidad systemd para Express.
- `backend/scripts/init-db.js`: crea datos iniciales en una base nueva.
- `backend/scripts/upgrade-db.js`: aplica extensiones de comercio/catálogo y configura el usuario de aplicación.

Las rutas indicadas suponen el repositorio en `/opt/npcs`. Si se instala en otra ubicación, el archivo systemd debe reflejar esa ubicación.

## 1. Preparar el sistema

Los comandos de instalación requieren conectividad de repositorios **antes de conectar la VM a la red de prácticas aislada**. Si la universidad no permite descargas durante el ensayo, instalar o preparar los paquetes e imágenes previamente siguiendo las condiciones autorizadas.

```bash
sudo apt update
sudo apt install -y git curl ca-certificates nginx openssl
lsb_release -a
node --version
npm --version
docker --version
sudo docker compose version
```

El backend exige **Node.js 22.15 o superior** según `backend/package.json`; el plan de implementación recomienda Node.js 24 LTS. Instalar Node.js y Docker Engine con Compose por sus procedimientos oficiales si no están presentes. Verificar que `node`, `npm` y `docker compose` funcionen antes de continuar. No se requiere PostgreSQL nativo en Ubuntu.

```bash
sudo systemctl enable --now docker
sudo systemctl enable --now nginx
```

Ubicar el clon en `/opt/npcs`. Para una copia recién descargada:

```bash
sudo mkdir -p /opt/npcs
sudo chown "$USER:$(id -gn)" /opt/npcs
git clone --branch develop https://github.com/enocsito/proyecto-sed-npcs.git /opt/npcs
cd /opt/npcs/backend
npm ci
```

El repositorio es privado; utilizar autenticación autorizada sin guardar tokens en los archivos versionados. El comando `git clone` anterior corresponde a una carpeta `/opt/npcs` vacía; si ya existe un clon, no lo repitas ni sobrescribas sus cambios.

## 2. Configurar el entorno privado

```bash
cd /opt/npcs/backend
cp .env.example .env
chmod 600 .env
nano .env
```

Las opciones no secretas para el servidor HTTP son:

```dotenv
PORT=5000
HOST=127.0.0.1
NODE_ENV=development
DB_HOST=127.0.0.1
DB_PORT=55432
DB_NAME=npcs
DB_USER=npcs_app
POSTGRES_DB=npcs
POSTGRES_USER=npcs
ALLOW_TEST_ADMIN=0
```

Conservar el resto de las entradas de `.env.example` y asignar valores privados a `DB_PASSWORD`, `POSTGRES_PASSWORD`, `SESSION_SECRET`, `ADMIN_EMAIL` y `ADMIN_PASSWORD_HASH`. La base usa **dos cuentas distintas**: `npcs`, administradora del esquema, y `npcs_app`, cuenta con permisos limitados que utiliza Express. Elegir **contraseñas diferentes**.

```bash
openssl rand -hex 24  # generar una contraseña aleatoria para un rol
openssl rand -hex 32  # generar SESSION_SECRET
```

El hash bcrypt del administrador se puede crear desde `/opt/npcs/backend` mediante un script temporal privado o una consola Node interactiva; usar bcrypt coste 12 y escribir en `ADMIN_PASSWORD_HASH` únicamente el hash entre comillas simples (`'$2b$...'`). No incluir contraseñas o hashes reales en comandos, capturas ni documentación compartida.

**Motivo del valor `NODE_ENV=development`:** el código `backend/server.js` marca las cookies de sesión como `Secure` cuando se utiliza `production`. En esta instalación controlada exclusivamente HTTP se utiliza `development` para permitir el inicio de sesión. Mantener una clave de sesión aleatoria fuerte, `ALLOW_TEST_ADMIN=0` y el servidor Express en loopback. Este ajuste no hace que HTTP sea seguro para información sensible.

**Persistencia de credenciales:** `POSTGRES_PASSWORD` se utiliza al **crear por primera vez** el volumen del contenedor. Cambiarlo después en `.env` no modifica la contraseña almacenada en PostgreSQL; los cambios de contraseñas existentes requieren sincronizarlas mediante la administración de PostgreSQL. Lo mismo aplica al rol `npcs_app`, cuyos permisos y contraseña se configuran durante `db:init` o `db:upgrade`.

Verificar que Git ignore el archivo sin revelar su contenido:

```bash
cd /opt/npcs
git check-ignore -v backend/.env
```
# 2.1. Actualizar contraseñas en una base de datos existente

### 2.1. Actualizar contraseñas en una base de datos existente

Cuando PostgreSQL ya dispone de un volumen persistente, modificar las variables `DB_PASSWORD` y `POSTGRES_PASSWORD` en `.env` no actualiza automáticamente las contraseñas almacenadas en la base de datos.

Para actualizar las credenciales sin eliminar los datos existentes:

**2.1.1. Actualizar las contraseñas en `.env`**

```bash
sudo nano /opt/npcs/backend/.env
```

Los valores de `POSTGRES_PASSWORD` y `DB_PASSWORD` deben coincidir con los de sus respectivos roles en PostgreSQL.

**2.1.2. Acceder a PostgreSQL**

```bash
cd /opt/npcs/backend

sudo docker compose exec postgres sh -c \
  'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
```

**2.1.3. Actualizar las contraseñas de los usuarios**

Desde la consola `psql`:

```sql
\password npcs
\password npcs_app
```

Cada comando solicitará la contraseña correspondiente. Se deben utilizar los mismos valores configurados en `.env`.

**2.1.4. Reiniciar la aplicación**

Salir de PostgreSQL mediante `\q` y ejecutar:

```bash
sudo systemctl restart npcs
```

**2.1.5. Verificar el funcionamiento**

```bash
sudo systemctl is-active npcs
sudo docker compose ps
sudo journalctl -u npcs -n 30 --no-pager
```

Comprobar finalmente que la aplicación pueda conectarse a PostgreSQL y permita iniciar sesión.

Este procedimiento se aplica a instalaciones existentes. En instalaciones nuevas, las contraseñas deben configurarse antes de inicializar PostgreSQL y crear el usuario de aplicación.

No es necesario eliminar el volumen de Docker ni restaurar nuevamente la base de datos para actualizar las contraseñas.

## 3. Iniciar PostgreSQL

```bash
cd /opt/npcs/backend
sudo docker compose config --quiet
sudo docker compose up -d --wait
sudo docker compose ps
sudo docker compose logs --tail=30 postgres
```

Se espera que `postgres` aparezca en funcionamiento y con resultado de salud favorable. El volumen persistente está identificado como `npcs_pgdata`.

En la **red aislada y autorizada**, la configuración del proyecto publica el puerto `55432` deliberadamente. Para ensayos sobre redes no autorizadas, cambia solamente en la copia local de `backend/compose.yaml` la publicación a `127.0.0.1:55432:5432` y recrea el contenedor sin eliminar el volumen:

```bash
sudo docker compose up -d --force-recreate --wait
```

La publicación de Docker puede comportarse al margen de reglas habituales de UFW: la protección principal debe ser el aislamiento de red. No ejecutar `docker compose down -v` ni eliminar `npcs_pgdata` para reiniciar servicios.

## 4. Restaurar la base de referencia o inicializar una base nueva

Estos procedimientos son **alternativos** y se ejecutan únicamente sobre una base vacía. Nunca restaurar encima de datos que quieras conservar.

### 4.1. Comprobar el archivo de respaldo

El respaldo usado para el proyecto se denomina `npcs-demo-20261112-193709.dump`; se guarda fuera del repositorio. En los comandos siguientes se localiza por una variable, sin asumir el nombre del usuario de Ubuntu:

```bash
RESPALDO="$HOME/npcs-demo-20261112-193709.dump"
ls -lh "$RESPALDO"
file "$RESPALDO"
sha256sum "$RESPALDO"
cd /opt/npcs/backend
sudo docker compose exec -T postgres pg_restore --list < "$RESPALDO"
```

`pg_restore --list` inspecciona un volcado de formato PostgreSQL compatible; **no restaura información**. Si `file` identifica texto SQL plano, no utilizar `pg_restore` y seguir la variante SQL de la siguiente sección.

Comprobar antes si ya existen tablas:

```bash
sudo docker compose exec -T postgres sh -c \
  'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "\\dt public.*"'
```

Si existen tablas o registros, detener el procedimiento: usar una copia limpia del volumen/VM, sin eliminar el original. Si necesitas conservar datos, generar previamente un respaldo privado:

```bash
mkdir -p "$HOME/npcs-backups"
chmod 700 "$HOME/npcs-backups"
sudo docker compose exec -T postgres sh -c \
  'pg_dump -Fc -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
  > "$HOME/npcs-backups/npcs-previo.dump"
chmod 600 "$HOME/npcs-backups/npcs-previo.dump"
```

### 4.2. Escenario A: restaurar respaldo completo

Con el contenedor iniciado y **la base de destino vacía**, detener temporalmente Express si está activo:

```bash
sudo systemctl stop npcs 2>/dev/null || true
cd /opt/npcs/backend
sudo docker compose exec -T postgres sh -c \
  'pg_restore --verbose --exit-on-error --single-transaction --no-owner --no-acl \
     -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < "$RESPALDO"
```

Si el respaldo es un script `.sql` de texto plano, en vez del comando anterior ejecutar:

```bash
RESPALDO_SQL="$HOME/respaldo.sql"
sudo docker compose exec -T postgres sh -c \
  'psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
  < "$RESPALDO_SQL"
```

Los volcados completos pueden incluir roles o convenciones de esquema distintas a las actuales. Inspeccionar los errores y comparar con `backend/schema.sql`; no suponer compatibilidad si `pg_restore` o las consultas fallan.

Una vez restaurado correctamente, instalar las dependencias y aplicar las extensiones del esquema y permisos de `npcs_app`:

```bash
cd /opt/npcs/backend
npm ci
npm run db:upgrade
```

`db:upgrade` incorpora `commerce-schema.sql` y `catalog-schema.sql`; no reemplaza un respaldo ni ejecuta la carga inicial.

### 4.3. Escenario B: instalación nueva sin respaldo

En **otra base completamente vacía**:

```bash
cd /opt/npcs/backend
npm ci
sudo docker compose up -d --wait
npm run db:init
```

El script crea tablas, carga `backend/cpu_csv.csv`, genera las cuentas ficticias y asigna permisos a `npcs_app`. No repetirlo sobre una base ya poblada; para actualizaciones posteriores usar `npm run db:upgrade`.

### 4.4. Verificar la base

```bash
sudo docker compose exec postgres sh -c \
  'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
```

Dentro de `psql`:

```sql
\dt
SELECT COUNT(*) AS productos FROM producto;
SELECT COUNT(*) AS ofertas FROM tiendaxproducto;
SELECT COUNT(*) AS compradores FROM cliente;
SELECT COUNT(*) AS vendedores FROM tienda;
SELECT COUNT(*) AS facturas FROM factura;
SELECT COUNT(*) AS ofertas_con_existencias FROM tiendaxproducto WHERE stock > 0;
```

Las tablas de factura existen después de una migración de comercio exitosa. Verificar catálogo, precios y stock con datos de la base usada, sin publicar cuentas o hashes. Salir con `\q`.

## 5. Instalar el servicio systemd de Express

Crear el usuario restringido si aún no existe:

```bash
id npcs-web >/dev/null 2>&1 || \
  sudo useradd --system --no-create-home --shell /usr/sbin/nologin npcs-web
```

La unidad versionada usa `/usr/bin/node` y `WorkingDirectory=/opt/npcs/backend`. Verificar `command -v node`: si Node se instaló en otra ruta, ajustar **la plantilla y la copia instalada** antes de habilitar el servicio.

```bash
command -v node
sudo chown root:npcs-web /opt/npcs/backend/.env
sudo chmod 640 /opt/npcs/backend/.env
sudo chmod -R a+rX /opt/npcs/backend/node_modules /opt/npcs/frontend
sudo install -m 644 /opt/npcs/deploy/systemd/npcs.service \
  /etc/systemd/system/npcs.service
sudo systemctl daemon-reload
sudo systemctl enable --now npcs
sudo systemctl status npcs --no-pager
sudo journalctl -u npcs -n 50 --no-pager
curl -I http://127.0.0.1:5000
```

El usuario `npcs-web` necesita permiso de lectura y recorrido de `/opt/npcs/backend`, `frontend/` y dependencias. No conceder escritura innecesaria ni ejecutar Express como root. La unidad utiliza `Restart=on-failure`.

**Orden de arranque:** `After=docker.service` ordena servicios pero **no garantiza** que PostgreSQL esté saludable. El contenedor cuenta con `restart: unless-stopped` y un `healthcheck`; Express no realiza la conexión a la base al comenzar a escuchar. Tras reiniciar se debe verificar `docker compose ps`, y ante errores en catálogo o facturas inspeccionar el estado de PostgreSQL y volver a probar. No se presenta el arranque de systemd como una garantía de base lista.

## 6. Instalar Nginx y aplicar endurecimiento HTTP

El repositorio contiene una sola plantilla de Nginx para el despliegue de laboratorio: `deploy/nginx/npcs-hardened-http.conf`. Nginx escucha en el puerto `80` y atiende cualquier dirección DHCP asignada a la VM (`server_name _`).

```bash
cd /opt/npcs
sudo apt install -y nginx
sudo install -m 644 deploy/nginx/npcs-hardened-http.conf \
  /etc/nginx/sites-available/npcs
sudo ln -sfn /etc/nginx/sites-available/npcs /etc/nginx/sites-enabled/npcs
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t
sudo systemctl enable --now nginx
sudo systemctl reload nginx
curl -I http://127.0.0.1/
```

La plantilla se incluye desde `sites-enabled`, dentro del contexto `http` de Nginx; así funcionan las directivas globales `limit_req_zone` y `limit_conn_zone` que declara al inicio del archivo.

Controles activos definidos por la plantilla:

| Control | Configuración |
| --- | --- |
| Versión oculta | `server_tokens off` |
| Tasa de solicitudes por IP | `25r/s` con ráfaga de 50 y respuesta `429` cuando se supera el límite |
| Conexiones simultáneas por IP | 30, respuesta `429` cuando se supera el límite |
| Métodos admitidos | `GET`, `HEAD`, `POST`; otros se rechazan con `405` |
| Tamaño máximo del cuerpo | `128k` |
| Tiempos de espera | Cabeceras 10 s; cuerpo 10 s; proxy de conexión 5 s, lectura 30 s |
| Archivos/rutas ocultas | Solicitudes a segmentos que comienzan con punto devuelven `404` |
| Proxy inverso | `127.0.0.1:5000`, sobrescritura de encabezados de IP del cliente |

Verificaciones no destructivas:

```bash
sudo nginx -t
sudo nginx -T 2>&1 | grep -E 'listen|server_name|limit_req|limit_conn|proxy_pass'
curl -I http://127.0.0.1/
curl -s -o /dev/null -w '%{http_code}\n' -X PUT http://127.0.0.1/
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1/.env
sudo ss -ltnp
```

Respuestas esperadas: la portada responde normalmente (habitualmente `200`), el método PUT recibe `405` y la ruta oculta recibe `404`. `5000` solamente debe estar accesible desde loopback. Los límites de carga se evalúan con pruebas controladas autorizadas, sin saturar la VM ni otros equipos.

## 7. Red DHCP en VirtualBox y acceso desde Windows

Para el ensayo universitario se utiliza **Adaptador puente (Bridged)** sobre la interfaz física que permita la red **aislada y autorizada** por el docente, y configuración DHCP en Ubuntu. No asignar una IP fija.

```bash
ip -4 -br addr
ip route
sudo netplan get
```

La IPv4 de la interfaz puente es la que utilizan los evaluadores, por ejemplo `http://IP_ASIGNADA_POR_DHCP` (la IP es variable, no forma parte de la configuración de Nginx).

Desde un Windows autorizado:

```powershell
Test-NetConnection -ComputerName IP_ASIGNADA_POR_DHCP -Port 80
curl.exe -I http://IP_ASIGNADA_POR_DHCP
```

Confirmar acceso al catálogo, inicio de sesión de prueba y generación de factura. La red puente no garantiza comunicación si el hotspot o la infraestructura aíslan clientes; la conectividad entre equipos debe estar permitida por el segmento de laboratorio.

## 8. Reinicio y funcionamiento completo

```bash
sudo systemctl is-enabled docker nginx npcs
sudo docker compose -f /opt/npcs/backend/compose.yaml ps
sudo systemctl status docker nginx npcs --no-pager
sudo journalctl -u npcs -n 50 --no-pager
```

Reiniciar Ubuntu desde la consola controlada:

```bash
sudo reboot
```

Repetir los comandos de estado, comprobar HTTP desde otra computadora autorizada y realizar una compra de demostración con factura e inventario actualizado. Comprobar que el volumen `npcs_pgdata` conserva los datos. El ensayo de 30 minutos empieza desde el estado inicial acordado con el docente.

La verificación funcional abarca inicio público, catálogo, autenticación, comprador con factura e historial, vendedor con inventario y administrador con CRUD. La prueba de seguridad de aplicación se ejecuta con datos sintéticos dentro de la VM aislada.

```bash
cd /opt/npcs/backend
npm run check
npm run test:integration
npm run test:commerce
npm run test:security
```

Estas pruebas pueden modificar registros temporales; ejecútalas solo sobre una base de laboratorio que pueda recuperarse, no sobre datos personales reales. No debe asumirse que pasaron si no se ejecutaron.

## 9. Diagnóstico

| Síntoma | Comprobación | Posible corrección |
| --- | --- | --- |
| `no configuration file provided` en Docker | `pwd`, `ls compose.yaml` | Ejecutar desde `/opt/npcs/backend` o usar `-f` |
| `No such file or directory` en respaldo | `ls -lb "$RESPALDO"` | Confirmar ruta y nombre del archivo |
| `502 Bad Gateway` | `systemctl status npcs`; `curl -I http://127.0.0.1:5000` | Revisar logs y lectura de `.env` |
| El catálogo da `503` | `docker compose ps`; `journalctl -u npcs` | Confirmar salud y credenciales de PostgreSQL |
| HTTP redirige inesperadamente | `sudo nginx -T` | Detectar otro sitio activo y eliminar redirecciones incompatibles con esta plantilla |
| No hay IP en modo puente | `ip -br link`, `networkctl status`, `netplan get` | Verificar interfaz física, cable virtual y DHCP |
| El login no conserva sesión | `NODE_ENV`, cookies y `SESSION_SECRET` | Usar `development` únicamente en HTTP aislado y una clave estable |

## 10. Seguridad y evidencia verificable

Mantener datos ficticios y limitar el alcance de red. Registrar fuera del repositorio privado de secretos: versiones observadas mediante `lsb_release -a`, `node --version`, `docker compose version` y `nginx -v`; salida de `nginx -t`; salud del contenedor; resultados de `db:upgrade`; conteos de tablas; evidencia del sitio abierto desde otro equipo; factura de demostración; y estado posterior al reinicio. Ocultar datos sensibles en capturas.

Los comandos de esta guía indican **cómo verificar** el despliegue; no constituyen una afirmación de que se han ejecutado satisfactoriamente en una máquina concreta. Evitar exponer el puerto deliberado de PostgreSQL fuera de la red segregada del laboratorio y no publicar el respaldo `.dump` ni el `.env`.
