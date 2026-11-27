# nPCs — Playbook técnico del proyecto

**Seguridad en Entornos de Desarrollo · Laboratorio académico**

Guía técnica de instalación, configuración, operación y validación de seguridad de nPCs.

> **Alcance:** entorno de laboratorio aislado y autorizado, con cuentas y datos ficticios. No utilizar esta configuración en producción.

Aplicación web de demostración de una tienda de componentes para PC. Express genera HTML en español y consulta PostgreSQL con el driver `pg`. La tienda muestra existencias por producto y genera facturas académicas. El configurador permite estimar el costo de una PC.

| Rol | Flujo de demostración |
| --- | --- |
| Visitante | Inicio, catálogo, búsqueda, inicio de sesión y registro de comprador |
| Comprador | Compra de uno o varios componentes, factura imprimible e historial |
| Vendedor | Alta y edición de productos asignados, imagen, precio y existencias |
| Administrador | Alta, consulta, edición y baja de productos y usuarios, asignación de vendedores y gestión de inventario |

La factura es un comprobante académico. Conserva el nombre, la tienda, el precio y la cantidad de cada línea, incluso si cambia la oferta. La compra actualiza las existencias en una transacción y evita duplicados si se reenvía el mismo formulario. Las cuentas con actividad asociada se conservan para proteger el historial.

## Índice

- [Requerimientos técnicos y herramientas](#requerimientos-técnicos)
- [Ejecución local y cuentas de prueba](#ejecutar-en-local)
- [Gestión del catálogo](#ampliar-el-catálogo-y-completar-fotos)
- [Estructura del repositorio](#estructura-del-repositorio)
- [Pruebas funcionales](#verificación)
- [Infraestructura y despliegue](#infraestructura-y-despliegue-de-la-vm)
- [Modelo de datos](#modelo-de-datos)
- [Medidas de hardening](#medidas-de-hardening-y-límites)
- [Vulnerabilidades y validación](#vulnerabilidades-intencionales-playbook-de-validación)
- [Flujo de trabajo en GitHub](#flujo-de-trabajo-en-github)
- [Verificación operativa](#verificación-operativa)
- [Consideraciones finales](#consideraciones-finales)

## Requerimientos técnicos

| Herramienta o tecnología | Versión / función |
|---|---|
| VirtualBox | Hipervisor de la VM |
| Ubuntu Server | 26.04.1 LTS (resolute) |
| Nginx | 1.28.3 (Ubuntu) |
| Docker Engine | 29.10.0, build `fdd4b8e` |
| Docker Compose | Plugin para definir y operar PostgreSQL |
| PostgreSQL | Imagen `postgres:18-bookworm` |
| Node.js | >=22.15.0; se recomienda 24 LTS |
| npm | Gestor de paquetes de Node.js |
| Express | ^5.1.0 |
| pg | ^8.16.3 · Driver de PostgreSQL |
| bcrypt | ^6.0.0 · Hash de contraseñas |
| csv-parse | ^7.0.3 · Importación de catálogo |
| HTML5, CSS y JavaScript | Interfaz sin React; HTML generado por Express |
| systemd | Gestión del servicio `npcs` |
| UFW | Firewall de Ubuntu |
| Git / GitHub / GitHub Actions | Versionado, PR y CI |
| curl, OpenSSL, ca-certificates | Verificación HTTP, generación de secretos y certificados de confianza |

No se requiere instalar PostgreSQL de forma nativa en Ubuntu, un framework frontend ni plugins del navegador. Icecat y las herramientas de importación de imágenes son opcionales.

### Herramientas de evaluación de seguridad

| Herramienta | Uso en la práctica autorizada |
|---|---|
| Nmap | Inventario de puertos y detección del servicio PostgreSQL en TCP 55432. |
| `pgsql-brute` (script NSE de Nmap) | Evaluación de la resistencia de autenticación de PostgreSQL con cuentas de laboratorio. |
| Hydra | Alternativa para evaluar contraseñas de prueba en el entorno segregado; no usar cuentas reales ni realizar pruebas fuera del alcance acordado. |
| `psql` | Cliente PostgreSQL; comprobar autenticación, privilegios, consultas y exportación CSV de datos sintéticos. |
| `curl` | Inspección de estado HTTP, cabeceras y respuestas del buscador. |
| DevTools del navegador | Inspección de solicitudes y respuestas, pestaña Network y HTML renderizado. |
| `pg_isready`, `pg_dump`, `pg_restore` | Estado del motor y administración de respaldos. Disponibles dentro del contenedor. |
| `ss`, `ip`, `journalctl`, `systemctl` | Diagnóstico de puertos, red y servicios de Ubuntu. |
| UFW y Docker Compose | Comprobación de reglas de firewall y publicación de puertos. |

Nmap y Hydra se ejecutan en el equipo de pruebas. `pgsql-brute` es un script NSE de Nmap. DevTools está integrado en el navegador.

## Ejecutar en local

Requisitos: Node 22.15 o posterior, npm y Docker con Compose. Ejecuta desde `backend`.

1. En una instalación nueva, copia `.env.example` a `.env`. Define contraseñas distintas para el administrador de PostgreSQL (`POSTGRES_PASSWORD`) y para el rol de la aplicación (`DB_PASSWORD`). Define `SESSION_SECRET` y conserva `.env` fuera de Git.
2. Instala las dependencias e inicia PostgreSQL.

   ```powershell
   npm ci
   docker compose up -d --wait
   ```

3. En una base nueva ejecuta `npm run db:init` una vez. Si ya tiene los datos de nPCs, ejecuta `npm run db:upgrade`. La migración agrega el esquema de comercio y las categorías. Se puede repetir sin sobrescribir cuentas, ofertas ni builds.
4. Ejecuta `npm start` y abre [nPCs en local](http://127.0.0.1:5000).

Express usa `127.0.0.1:5000` por defecto. Compose publica PostgreSQL en `0.0.0.0:55432` (todas las interfaces) como **vulnerabilidad intencional de laboratorio**; en una instalación real debe volver a `127.0.0.1:55432`. `docker compose stop` conserva los datos del volumen `npcs_pgdata`.

### Cuentas y compra de prueba

- Comprador local: `comprador.prueba@npcs.test` / `CompraNPCs!2026`.
- Vendedor local: `vendedor.prueba@npcs.test` / `VentaNPCs!2026`.
- Administrador: el correo y el hash bcrypt se toman de `ADMIN_EMAIL` y `ADMIN_PASSWORD_HASH` en `.env`. Usa la contraseña asociada al hash. Guarda el hash entre comillas simples para que Compose trate sus signos de dólar como texto.

Las cuentas de comprador y vendedor son cuentas semilla para instalaciones nuevas. Verificar su disponibilidad después de restaurar una base de datos. Las credenciales del administrador se gestionan mediante el entorno privado; las pruebas automatizadas de CI utilizan una cuenta independiente.

| Cuenta técnica | Finalidad | Credencial |
|---|---|---|
| `npcs` | Administración de PostgreSQL | Privada, diferente de la cuenta de aplicación. |
| `npcs_app` | Conexión de Express, con permisos de aplicación | Privada y distinta de `npcs`. |
| `readonly` | Demostración controlada de pérdida de confidencialidad | Cuenta de práctica; entregar su clave de laboratorio por el canal autorizado. |
| SSH | Administración del servidor | Privada; acceso restringido por IP. |

No versionar contraseñas, secretos de sesión, hashes, tokens ni volcados de datos. Las credenciales administrativas y de laboratorio se gestionan por un canal privado autorizado.

El CSV original aporta 500 procesadores y 257 precios. Los 243 registros sin precio quedan como borradores y pueden publicarse desde el administrador asignando vendedor, precio y existencias. Cada producto publicado tiene un solo inventario en nPCs. El PoC usa precios de referencia y carga 10 unidades ficticias por cada pieza importada con precio. La migración conserva las cantidades ya registradas, incluidas las piezas agotadas.

Abre una ficha con existencias en el catálogo y pulsa **Comprar**. Si el sitio te pide iniciar sesión, entra como comprador para volver a la pieza seleccionada. Elige la cantidad y pulsa **Generar factura**. Para elegir varias piezas a la vez, abre **Seleccionar compra** desde tu panel. Consulta la factura en **Mis facturas** y comprueba que bajó el stock en el catálogo.

El registro público crea cuentas de comprador. En **Administrar usuarios**, el administrador puede crear, editar y eliminar cuentas sin historial. La opción **Desactivar** cierra sus sesiones y conserva sus compras y configuraciones. **Reactivar** vuelve a habilitar el acceso.

En **Administrar inventario**, el administrador puede crear una ficha con precio y existencias, cambiar el vendedor responsable o elegir **Retirar del catálogo** para volver a dejarla como borrador. La retirada conserva la ficha y el historial. El vendedor actualiza sus piezas asignadas desde **Gestionar inventario**.

## Ampliar el catálogo y completar fotos

Desde `backend`, ejecuta estos comandos después de inicializar PostgreSQL.

```powershell
npm run db:import-parts -- --dry-run
npm run db:import-parts
npm run db:sync-images
npm run db:sync-images -- --apply
```

- `db:import-parts` agrega hasta 15 piezas con precio por cada una de las seis categorías que faltaban. Puedes cambiar el límite con `--limit`. La transacción conserva los datos existentes y se puede repetir sin duplicar piezas ni sobrescribir precios o stock. Cada fila guarda la revisión, el archivo y las especificaciones de origen. Los CSV y su licencia están en `backend/data/pc-part-dataset`. [Fuente del dataset](https://github.com/docyx/pc-part-dataset/tree/c52a04ca9465c83997ed335f7767b09a2005dd26/data/csv)
- `db:sync-images` comprueba las coincidencias del manifiesto `data/component-photos.json`. Con `--apply` guarda las fotos en `frontend/assets/components` y asocia sus créditos a cada ficha en PostgreSQL. Las fotos existentes conservan prioridad.
- `npm run db:link-indexed-photos -- --file <ruta-al-jsonl>` revisa coincidencias por nombre y especificaciones de la variante. Agrega `--apply` para guardar los enlaces y créditos de las coincidencias inequívocas. Para la prueba local, las fotos de este índice cargan desde el servidor de imágenes de PCPartPicker. [Índice de fotos utilizado](https://huggingface.co/datasets/ThigasFS/pcpartpicker-parts-dataset/tree/f7d09e1371dd6e11f13c5220af1824e97f327f3b)
- Si falta la foto del modelo o su enlace falla, el catálogo muestra una imagen local marcada como «Imagen ilustrativa». Las siete imágenes de `frontend/assets/component-examples` se generaron con ImageGen como fotos de estudio de componentes genéricos, sin marcas, centrados sobre un fondo gris claro.
- Para buscar más candidatos en Commons, ejecuta `npm run db:sync-images -- --discover --limit 12`. Revisa que el archivo muestre el modelo y la variante exactos. Agrega los títulos aprobados al manifiesto con `productId`, `name`, `category` y `commons`. Usa `--offset` para continuar la búsqueda cuando mantienes el mismo conjunto de fichas pendientes. [Reutilización de fotos de Commons](https://commons.wikimedia.org/wiki/Commons:Reusing_content_outside_Wikimedia)
- Para Icecat, configura tu usuario de Open Icecat o su token en `backend/.env`. El archivo `data/icecat-photos.example.json` muestra cómo buscar por marca y MPN. Puedes usar `gtin` en su lugar. Ejecuta `npm run db:sync-images -- --manifest data/icecat-photos.example.json` para revisar las coincidencias y agrega `--apply` para guardar las fotos autorizadas. El contenido de Icecat se proporciona tal cual. [Manual de Icecat](https://iceclog.com/manual-for-icecat-json-product-requests/)

## Estructura del repositorio

```text
proyecto-sed-npcs/
├── .github/
│   ├── pull_request_template.md
│   └── workflows/ci.yml
├── backend/
│   ├── .env.example
│   ├── compose.yaml
│   ├── package.json
│   ├── package-lock.json
│   ├── server.js
│   ├── commerce.js
│   ├── database.js
│   ├── catalog-data.js
│   ├── schema.sql
│   ├── commerce-schema.sql
│   ├── catalog-schema.sql
│   ├── cpu_csv.csv
│   ├── data/
│   └── scripts/
├── deploy/
│   ├── GUIA-DESPLIEGUE-UBUNTU.md
│   ├── nginx/npcs-hardened-http.conf
│   └── systemd/npcs.service
├── frontend/
│   ├── assets/
│   ├── css/
│   └── js/
├── README.md
└── Playbook.md
```

```mermaid
flowchart LR
    A[Navegador] --> B[Express y HTML]
    B --> C[Catálogo, cuentas y builds]
    B --> D[Productos, existencias y facturas]
    C --> E[(PostgreSQL)]
    D --> E
```

- `backend/server.js` contiene el servidor, el catálogo, las sesiones, los roles y las vistas compartidas.
- `backend/commerce.js` contiene las rutas de compra, inventario y administración.
- `backend/schema.sql`, `backend/commerce-schema.sql` y `backend/catalog-schema.sql` definen las tablas y las extensiones de comercio y catálogo.
- `frontend` contiene estilos, recursos locales e interacciones del navegador.

## Verificación

Desde `backend`, ejecutar `npm run check`, `npm run test:integration` y `npm run test:commerce`. La prueba de integración utiliza los datos iniciales del CSV y la configuración de migración. La suite de comercio utiliza un administrador temporal y elimina sus datos de prueba. Comprobar la interfaz en resoluciones entre 320 y 1920 px.

La versión de laboratorio incluye **exactamente dos vulnerabilidades intencionales**: inyección SQL en la búsqueda y PostgreSQL expuesto en el puerto `55432`. El resto de la aplicación conserva consultas parametrizadas, escape de salida, CSRF, control de roles, límite de intentos de login y cabeceras de seguridad.

## Infraestructura y despliegue de la VM

La máquina virtual aloja Nginx, Express y PostgreSQL. Los parámetros de hardware y red se detallan a continuación.

| Parámetro | Configuración |
|---|---|
| Nombre de la VM | Proyecto Seguridad nPCs |
| Hipervisor | VirtualBox |
| Sistema operativo | Ubuntu 26.04.1 LTS (resolute) |
| Memoria RAM | 4096 MB (4 GB) |
| Procesador | 1 vCPU, límite de procesamiento 100 % |
| Almacenamiento | VDI normal, 25 GB virtuales; 6.20 GB ocupados por el archivo VDI en el host |
| Controlador de almacenamiento | SATA, puerto 0 |
| Arranque | BIOS, UEFI desactivado |
| Red | Adaptador puente; DHCP previsto |
| Interfaz del host | Realtek RTL8821CE 802.11ac PCIe Adapter (Wi-Fi) |
| Tarjeta virtual | Intel PRO/1000 MT Desktop (82540EM) |
| Modo promiscuo / cable virtual | Denegar / conectado |
| Nginx | 1.28.3 (Ubuntu); HTTP 80 |
| Express | `127.0.0.1:5000`, unidad `npcs.service` (configuración de despliegue) |
| Usuario de servicio | `npcs-web` |
| Directorio | `/opt/npcs` |
| Docker Engine | 29.10.0 (build `fdd4b8e`) |
| PostgreSQL | `postgres:18-bookworm`, `npcs-postgres`, saludable; 55432 → 5432 |
| Persistencia | Volumen `npcs_pgdata` |
| Firewall | UFW activo |

### Configuración efectiva de UFW

| Regla | Origen | Acción |
|---|---|---|
| `80/tcp` (IPv4) | Cualquiera | ALLOW IN |
| `22/tcp` (IPv4) | `192.168.1.7` | ALLOW IN |
| `80/tcp` (IPv6) | Cualquiera | ALLOW IN |

Políticas: denegar entrada, permitir salida y denegar tráfico enrutado; registro activo en nivel bajo. UFW no tiene una regla explícita para `55432/tcp`, pero Docker publica `0.0.0.0:55432->5432/tcp` y `[::]:55432->5432/tcp`. La publicación de puertos por Docker puede eludir las cadenas habituales de UFW. El enlace a todas las interfaces no garantiza conectividad remota: verificarla desde el segmento autorizado sin abrir reglas adicionales ni desactivar UFW.

La interfaz puente configurada es Wi-Fi. Para operar por cable RJ45, seleccionar en VirtualBox la interfaz Ethernet física o el adaptador USB–Ethernet conectado al segmento autorizado. Verificar DHCP y acceso HTTP antes de iniciar las pruebas.

```mermaid
flowchart LR
  A[Navegador en red aislada] -->|HTTP 80| N[Nginx]
  N -->|Loopback 5000| E[Express / HTML]
  E -->|Loopback 55432| P[(PostgreSQL Docker: 5432)]
  A -.->|TCP 55432: acceso directo por verificar| P
  P --> V[Volumen npcs_pgdata]
```

### Creación inicial de la máquina virtual

1. En VirtualBox, crear la VM `Proyecto Seguridad nPCs` de tipo Linux/Ubuntu de 64 bits y seleccionar la ISO correspondiente a Ubuntu Server.
2. Asignar 4096 MB de RAM y 1 vCPU al 100 %, con BIOS (UEFI desactivado).
3. Crear un disco VDI de 25 GB y conectarlo al controlador SATA. Los 6.20 GB observados son el tamaño del archivo VDI en el host, no una medida del espacio usado dentro de Ubuntu.
4. Iniciar el instalador de Ubuntu, elegir el idioma, teclado, almacenamiento virtual y una cuenta administrativa; usar DHCP. Completar instalación y retirar la ISO al reiniciar.
5. Preparar paquetes y dependencias en una red de instalación separada. Antes de las pruebas, conectar la VM al segmento aislado mediante adaptador puente sobre la interfaz Ethernet autorizada; modo promiscuo denegado y cable virtual conectado.
6. Comprobar la versión con `lsb_release -a` y los recursos con `nproc`, `free -h` y `lsblk`.

### Archivos de despliegue

Archivos de configuración: [guía de despliegue](deploy/GUIA-DESPLIEGUE-UBUNTU.md), [sitio Nginx](deploy/nginx/npcs-hardened-http.conf) y [unidad systemd](deploy/systemd/npcs.service). Los respaldos se almacenan fuera de Git.

### Despliegue y restauración en Ubuntu Server

#### Alcance operativo

Despliegue de nPCs sobre Ubuntu Server 26.04.1 con Express, PostgreSQL 18, Nginx HTTP y systemd.

**Entorno de operación:** VM y segmento de red aislados, con datos ficticios. Las vulnerabilidades deliberadas son la inyección SQL en `GET /search` y la publicación de PostgreSQL en `55432/tcp`. No exponer el servicio a redes públicas. HTTP no cifra credenciales ni cookies; limitar su uso al laboratorio.

#### Arquitectura y archivos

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

#### 1. Preparar el sistema

Preparar los paquetes, dependencias e imágenes de contenedor antes de conectar la VM al segmento aislado de laboratorio.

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

#### 2. Configurar el entorno privado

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

##### 2.1. Actualizar contraseñas en una base de datos existente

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

#### 3. Iniciar PostgreSQL

```bash
cd /opt/npcs/backend
sudo docker compose config --quiet
sudo docker compose up -d --wait
sudo docker compose ps
sudo docker compose logs --tail=30 postgres
```

Se espera que `postgres` aparezca en funcionamiento y con resultado de salud favorable. El volumen persistente está identificado como `npcs_pgdata`.

En la **red aislada y autorizada**, la configuración del proyecto publica el puerto `55432` deliberadamente. Para operar fuera del segmento de laboratorio, cambia solamente en la copia local de `backend/compose.yaml` la publicación a `127.0.0.1:55432:5432` y recrea el contenedor sin eliminar el volumen:

```bash
sudo docker compose up -d --force-recreate --wait
```

La publicación de Docker puede comportarse al margen de reglas habituales de UFW: la protección principal debe ser el aislamiento de red. No ejecutar `docker compose down -v` ni eliminar `npcs_pgdata` para reiniciar servicios.

#### 4. Restaurar la base de referencia o inicializar una base nueva

Estos procedimientos son **alternativos** y se ejecutan únicamente sobre una base vacía. Nunca restaurar encima de datos que quieras conservar.

##### 4.1. Comprobar el archivo de respaldo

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

##### 4.2. Escenario A: restaurar respaldo completo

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

##### 4.3. Escenario B: instalación nueva sin respaldo

En **otra base completamente vacía**:

```bash
cd /opt/npcs/backend
npm ci
sudo docker compose up -d --wait
npm run db:init
```

El script crea tablas, carga `backend/cpu_csv.csv`, genera las cuentas ficticias y asigna permisos a `npcs_app`. No repetirlo sobre una base ya poblada; para actualizaciones posteriores usar `npm run db:upgrade`.

##### 4.4. Verificar la base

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

##### 4.5. Rol de solo lectura para la práctica (puerto 55432)

Crear o actualizar el rol `readonly` después de restaurar o inicializar PostgreSQL. El rol permite demostrar que los permisos de solo lectura protegen contra modificaciones, pero no garantizan la confidencialidad. Las cuentas `npcs` y `npcs_app` mantienen claves privadas independientes.

| Configuración | Efecto |
|---|---|
| `LOGIN`, `NOSUPERUSER`, `NOCREATEDB`, `NOCREATEROLE`, `NOINHERIT`, `NOREPLICATION` | Rol de conexión, no administrador ni replicador. |
| `REVOKE CREATE ON SCHEMA public FROM PUBLIC` | Restringe creación de objetos por permisos públicos. |
| `REVOKE TEMP ON DATABASE npcs FROM PUBLIC` | Restringe creación de objetos temporales por permisos públicos. |
| `CONNECT` en `npcs`, `USAGE` en `public` | Permite conectar y acceder al esquema. |
| `SELECT ON ALL TABLES IN SCHEMA public` | Permite leer las tablas existentes; esto es deliberadamente amplio en la práctica. |
| `ALTER DEFAULT PRIVILEGES ... GRANT SELECT ON TABLES` | Aplica a las tablas futuras creadas por el rol que configura sus privilegios por defecto. |
| `default_transaction_read_only = on` | Las transacciones comienzan en solo lectura; no sustituye las restricciones de privilegios. |
| `statement_timeout = '5s'` | Límite temporal por sentencia para `readonly`; también se aplica a `npcs_app` cuando existe. |

Aprovisionar el rol mediante el procedimiento de la sección 4.5 de la [guía de despliegue](deploy/GUIA-DESPLIEGUE-UBUNTU.md), exclusivamente sobre una base ficticia en la VM aislada. Gestionar la clave de laboratorio fuera del repositorio.

Comprobación local con el administrador del contenedor (no muestra hashes ni contraseñas):

```bash
sudo docker exec -it npcs-postgres sh -c \
  'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
```

```sql
SELECT rolname, rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolreplication
FROM pg_roles WHERE rolname = 'readonly';
SELECT has_table_privilege('readonly', 'public.producto', 'SELECT') AS lectura,
       has_table_privilege('readonly', 'public.producto', 'INSERT') AS insercion,
       has_table_privilege('readonly', 'public.producto', 'UPDATE') AS actualizacion,
       has_table_privilege('readonly', 'public.producto', 'DELETE') AS borrado;
```

Resultado esperado: permiso de lectura concedido y permisos de escritura denegados. Si aparecen permisos adicionales, revisar roles, pertenencias, propiedad de objetos y privilegios efectivos. `default_transaction_read_only` no sustituye las restricciones de autorización.

#### 5. Instalar el servicio systemd de Express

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

#### 6. Instalar Nginx y aplicar endurecimiento HTTP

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

##### 6.1. Configurar y verificar el firewall UFW

El servidor nPCs utiliza **UFW (Uncomplicated Firewall)** para controlar las conexiones entrantes y reducir la exposición de servicios innecesarios.

El firewall se configura para permitir las conexiones HTTP hacia Nginx y restringir el acceso administrativo mediante SSH. La aplicación Express permanece accesible únicamente desde la interfaz local, mientras que PostgreSQL conserva su puerto publicado como parte de la vulnerabilidad intencional del laboratorio.

###### 6.1.1. Instalación y políticas predeterminadas

Instalar UFW si todavía no está disponible:

```bash
sudo apt update
sudo apt install -y ufw
```

Configurar las políticas predeterminadas:

```bash
sudo ufw default deny incoming
sudo ufw default allow outgoing
```

Estas reglas establecen que las conexiones entrantes se rechazan por defecto, mientras que las salientes están permitidas.

###### 6.1.2. Permitir conexiones HTTP

Nginx está configurado para recibir solicitudes HTTP mediante el puerto `80/TCP`.

Se habilita el acceso con:

```bash
sudo ufw allow 80/tcp
```

Esta regla permite conexiones HTTP desde cualquier dirección que pueda alcanzar la máquina virtual.

Se utiliza porque Ubuntu Server obtiene su dirección mediante DHCP y la subred puede cambiar al conectar la máquina virtual al laboratorio.

**Consideración:** la regla permite conexiones desde cualquier origen. Mantener la VM en una red aislada y autorizada. Si se dispone de una subred de laboratorio definida, restringir el acceso HTTP a ese segmento.

No se requiere habilitar el puerto `443`, ya que el despliegue utiliza exclusivamente HTTP.

###### 6.1.3. Restringir conexiones SSH

El servidor utiliza el usuario administrativo `ccruz`. El acceso SSH se limita a la dirección IP del equipo autorizado para administrar la máquina virtual.

En la configuración comprobada inicialmente, el equipo administrativo utiliza `192.168.1.7`.

```bash
sudo ufw allow from 192.168.1.7 to any port 22 proto tcp
```

Esta regla permite el acceso SSH desde esa dirección, sin abrir el puerto 22 a todas las computadoras de la red.

Debido a que las direcciones se asignan mediante DHCP, la dirección del equipo administrativo puede cambiar al utilizar otra red.

Antes de conectarse mediante SSH desde el laboratorio:

1. Consultar la dirección IPv4 del equipo administrativo.
2. Actualizar la regla UFW con la dirección autorizada.
3. Verificar que la nueva conexión SSH funciona.
4. Eliminar la regla correspondiente a la dirección anterior, si ya no es necesaria.

Para consultar y eliminar reglas:

```bash
sudo ufw status numbered
sudo ufw delete NUMERO_DE_REGLA
```

La modificación de las reglas SSH debe realizarse preferentemente desde la consola de VirtualBox, para evitar perder el acceso remoto.

El usuario `ccruz` es la cuenta administrativa interactiva del servidor. La aplicación Express utiliza el usuario de servicio restringido `npcs-web`, definido en `deploy/systemd/npcs.service`.

###### 6.1.4. Servicios que no requieren una regla de acceso externo

Los servicios utilizan los siguientes puertos:

| Puerto | Servicio | Configuración |
|---|---|---|
| `80/TCP` | Nginx | Permitido mediante UFW |
| `22/TCP` | SSH | Permitido desde la IP administrativa autorizada |
| `5000/TCP` | Express | Escucha únicamente en `127.0.0.1` |
| `55432/TCP` | PostgreSQL | Publicación intencional mediante Docker |
| `443/TCP` | HTTPS | No utilizado |

Express utiliza `HOST=127.0.0.1` y recibe las solicitudes externas a través del proxy inverso Nginx. No requiere una regla UFW para permitir conexiones externas al puerto `5000`.

PostgreSQL utiliza Docker Compose y mantiene la siguiente publicación:

```yaml
ports:
  - "55432:5432"
```

Esta exposición corresponde a la vulnerabilidad intencional a nivel de servidor del proyecto.

**Advertencia:** Docker puede gestionar reglas de red que permiten acceder a puertos publicados sin pasar por las reglas normales de entrada de UFW. Por tanto, la política `deny incoming` no garantiza el bloqueo del puerto `55432`.

La publicación de PostgreSQL solo debe mantenerse activa dentro del segmento aislado y autorizado del laboratorio. Fuera del segmento de laboratorio, se debe restringir la publicación a `127.0.0.1:55432:5432`, como se explica en la sección 3 de esta guía.

###### 6.1.5. Activación del firewall

Después de configurar las reglas necesarias, habilitar UFW:

```bash
sudo ufw logging low
sudo ufw enable
```

El nivel `low` permite registrar determinados eventos de firewall sin generar un volumen excesivo de registros.

Comprobar la configuración:

```bash
sudo ufw status verbose
```

La configuración comprobada en la máquina virtual fue:

```text
Status: active
Logging: on (low)
Default: deny (incoming), allow (outgoing), deny (routed)
New profiles: skip

To          Action       From
--          ------       ----
80/tcp      ALLOW IN     Anywhere
22/tcp      ALLOW IN     192.168.1.7
80/tcp (v6) ALLOW IN     Anywhere (v6)
```

La regla IPv6 para HTTP permite conexiones desde orígenes IPv6 que puedan alcanzar el servidor. Su necesidad debe evaluarse según la red del laboratorio.

###### 6.1.6. Comprobaciones de funcionamiento

Verificar que UFW esté activo:

```bash
sudo ufw status verbose
```

Verificar las reglas configuradas:

```bash
sudo ufw status numbered
```

Comprobar los servicios que están escuchando:

```bash
sudo ss -lntp
```

Desde un equipo Windows autorizado, comprobar el acceso a Nginx:

```powershell
Test-NetConnection IP_DEL_SERVIDOR -Port 80
```

El resultado esperado es:

```text
TcpTestSucceeded : True
```

Comprobar que Express no sea accesible directamente desde otro equipo:

```powershell
Test-NetConnection IP_DEL_SERVIDOR -Port 5000
```

El resultado esperado es:

```text
TcpTestSucceeded : False
```

Esta prueba verifica la restricción de escucha de Express y no constituye, por sí sola, una demostración de bloqueo por UFW.

Para demostrar una conexión bloqueada específicamente por el firewall, intentar acceder por SSH desde un segundo equipo autorizado cuya IP no esté incluida en las reglas del puerto 22.

Consultar los eventos registrados:

```bash
sudo journalctl -k --no-pager | grep 'UFW BLOCK'
```

Los eventos disponibles dependen del tráfico generado y del nivel de registro configurado.

###### 6.1.7. Persistencia del firewall

UFW debe conservar su configuración después de reiniciar Ubuntu Server.

Comprobar que el servicio esté habilitado:

```bash
sudo systemctl is-enabled ufw
```

El resultado esperado es:

```text
enabled
```

Reiniciar el servidor desde la consola de VirtualBox:

```bash
sudo reboot
```

Después del reinicio, comprobar:

```bash
sudo ufw status verbose
sudo systemctl is-active nginx
sudo systemctl is-active npcs
sudo docker compose -f /opt/npcs/backend/compose.yaml ps
```

Finalmente, verificar que la aplicación sigue siendo accesible desde un equipo autorizado y que las restricciones del firewall se mantienen.

###### 6.1.8. Alcance de la protección

La configuración de UFW complementa los mecanismos de endurecimiento de Nginx y systemd. En conjunto, permite:

- Denegar conexiones entrantes no autorizadas por defecto.
- Permitir el acceso HTTP a nPCs.
- Restringir SSH al equipo administrativo autorizado.
- Mantener Express fuera del acceso directo desde la red.
- Registrar eventos de firewall para facilitar el diagnóstico.
- Conservar las reglas durante los reinicios del servidor.

Esta configuración no garantiza el aislamiento del puerto de PostgreSQL publicado por Docker. La vulnerabilidad deliberada debe mantenerse dentro de los límites de la red del laboratorio y no exponerse a Internet.

#### 7. Red DHCP en VirtualBox y acceso desde Windows

Configurar VirtualBox en modo **Adaptador puente (Bridged)** sobre la interfaz física del segmento aislado y autorizado. Utilizar DHCP en Ubuntu, sin asignar una IP fija.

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

#### 8. Reinicio y funcionamiento completo

```bash
sudo systemctl is-enabled docker nginx npcs
sudo docker compose -f /opt/npcs/backend/compose.yaml ps
sudo systemctl status docker nginx npcs --no-pager
sudo journalctl -u npcs -n 50 --no-pager
sudo ufw status verbose
sudo systemctl is-enabled ufw
```

Reiniciar Ubuntu desde la consola controlada:

```bash
sudo reboot
```

Repetir las comprobaciones de estado, verificar HTTP desde otra computadora autorizada y realizar una compra de prueba con factura e inventario actualizado. Comprobar que el volumen `npcs_pgdata` conserva los datos.

La verificación funcional abarca inicio público, catálogo, autenticación, comprador con factura e historial, vendedor con inventario y administrador con CRUD. La prueba de seguridad de aplicación se ejecuta con datos sintéticos dentro de la VM aislada.

```bash
cd /opt/npcs/backend
npm run check
npm run test:integration
npm run test:commerce
npm run test:security
```

Estas pruebas pueden modificar registros temporales; ejecútalas solo sobre una base de laboratorio que pueda recuperarse, no sobre datos personales reales. No debe asumirse que pasaron si no se ejecutaron.

#### 9. Diagnóstico

| Síntoma | Comprobación | Posible corrección |
| --- | --- | --- |
| `no configuration file provided` en Docker | `pwd`, `ls compose.yaml` | Ejecutar desde `/opt/npcs/backend` o usar `-f` |
| `No such file or directory` en respaldo | `ls -lb "$RESPALDO"` | Confirmar ruta y nombre del archivo |
| `502 Bad Gateway` | `systemctl status npcs`; `curl -I http://127.0.0.1:5000` | Revisar logs y lectura de `.env` |
| El catálogo da `503` | `docker compose ps`; `journalctl -u npcs` | Confirmar salud y credenciales de PostgreSQL |
| HTTP redirige inesperadamente | `sudo nginx -T` | Detectar otro sitio activo y eliminar redirecciones incompatibles con esta plantilla |
| No hay IP en modo puente | `ip -br link`, `networkctl status`, `netplan get` | Verificar interfaz física, cable virtual y DHCP |
| El login no conserva sesión | `NODE_ENV`, cookies y `SESSION_SECRET` | Usar `development` únicamente en HTTP aislado y una clave estable |

#### 10. Registro de operación y seguridad

Registrar las versiones de los componentes, validación de Nginx, salud del contenedor, resultados de la migración, conteos de tablas, conectividad HTTP, factura de prueba y estado posterior al reinicio. Conservar las evidencias sin contraseñas, hashes ni otros datos sensibles.

Los comandos de esta guía indican **cómo verificar** el despliegue; no constituyen una afirmación de que se han ejecutado satisfactoriamente en una máquina concreta. Evitar exponer el puerto deliberado de PostgreSQL fuera de la red segregada del laboratorio y no publicar el respaldo `.dump` ni el `.env`.

## Modelo de datos

| Tabla | Función |
|---|---|
| cliente | Compradores |
| tienda | Vendedores |
| categoria | Categorías de piezas |
| producto | Fichas de componentes |
| tiendaxproducto | Oferta, vendedor, precio y stock |
| build | Configuraciones de PC |
| buildxproducto | Componentes de una configuración |
| factura | Cabecera de compra |
| factura_detalle | Líneas de factura |

El administrador se configura mediante variables de entorno, no mediante una cuenta seed en esas tablas. Las dependencias declaradas son Express ^5.1.0, pg ^8.16.3, bcrypt ^6.0.0 y csv-parse ^7.0.3. No se requiere React ni un plugin de navegador.

### Relaciones principales del sistema

```mermaid
flowchart LR
  C[Comprador] --> F[Factura]
  F --> FD[Detalle de factura]
  C --> B[Build]
  B --> BP[Componentes del build]
  T[Tienda] --> O[Oferta e inventario]
  P[Producto] --> O
  P --> BP
  P --> FD
  CAT[Categoría] --> P
```

El diagrama es conceptual, no un listado de todas las claves foráneas. Las definiciones de referencia están en los tres archivos SQL versionados.

## Medidas de hardening y límites

| Control | Implementación |
|---|---|
| Nginx | `server_tokens off`; 25 solicitudes/s por IP con ráfaga de 50; máximo 30 conexiones por IP; exceso 429 |
| Métodos | GET, HEAD, POST; otros reciben 405 |
| Cuerpo de solicitud | Máximo 128 KB en Nginx; Express impone 24 KB a formularios URL-encoded |
| Archivos ocultos | Nginx devuelve 404 |
| Tiempos de espera | Cabeceras y cuerpo 10 s; keepalive 15 s; proxy connect 5 s; proxy read 30 s |
| Backend | Loopback, usuario `npcs-web`, `NoNewPrivileges=true`, `PrivateTmp=true`, reinicio en fallo |
| UFW | Activo; HTTP permitido y SSH restringido a una IP de administración |
| Contraseñas y sesiones | bcrypt; cookies firmadas HttpOnly y SameSite=Lax; rotación y revocación de sesión |
| CSRF | Token `_csrf` en formularios POST |
| XSS | Escape de salida y CSP; `nosniff` |
| Control de acceso | Validaciones de rol y propiedad de inventario/facturas |
| Consultas SQL | Parametrización fuera de la búsqueda deliberadamente vulnerable |
| Intentos de autenticación | Límites de login y registro definidos en la aplicación |

Verificar la configuración efectiva de Nginx y systemd con `nginx -T` y `systemctl cat npcs`. HTTP no cifra el tráfico. Las medidas de endurecimiento no compensan las vulnerabilidades deliberadas ni hacen que la VM sea apta para producción.

## Vulnerabilidades intencionales: playbook de validación

**Alcance:** VM propia, segmento aislado y autorizado y datos ficticios. No realizar pruebas fuera del alcance autorizado ni publicar credenciales, hashes o respaldos.

| ID | Clasificación | Ubicación | Impacto | Prioridad de remediación |
|---|---|---|---|---|
| VULN-01 | Aplicación / CWE-89 | `backend/server.js`, `GET /search` | Exposición de usuarios, correos y hashes de cuentas mediante la búsqueda pública; pérdida de confidencialidad. | Alta |
| VULN-02 | Infraestructura / CWE-668 | `backend/compose.yaml`, puerto 55432; rol `readonly` | Acceso directo a PostgreSQL y exportación de tablas sin pasar por la aplicación. | Alta |

### VULN-01 — Inyección SQL (CWE-89)

**Ubicación y causa.** `backend/server.js`, ruta `GET /search`, alrededor de las líneas 360–373. La variable `q` del buscador se convierte en texto, recorta a 90 caracteres y se interpola dentro de los patrones `ILIKE` de la consulta. La entrada del navegador puede alterar la interpretación de SQL porque no está vinculada como un parámetro. La ruta es pública y el código contiene un comentario explícito que identifica la vulnerabilidad. El marcador `$1` utilizado para una constante no parametriza `q`.

**Herramientas:** navegador, DevTools (Network), curl y registro del backend (`journalctl`).

**Procedimiento de comprobación controlada.**

1. Abrir el sitio de la VM propia y realizar una búsqueda normal de un componente existente; registrar estado HTTP y tarjetas de productos.
2. Abrir DevTools, pestaña Network, y comprobar que el formulario envía `GET /search` con el parámetro `q`.
3. Enviar una comilla simple como término de búsqueda en la misma VM. El código captura errores y muestra «Búsqueda no disponible» (HTTP 503); registrar solamente el estado, mensaje y una captura sin datos sensibles.
4. Correlacionar el resultado con el fragmento de la consulta en el código y el registro local del servicio. La respuesta anómala acredita el tratamiento incorrecto de entrada, pero por sí sola no acredita extracción.
5. Registrar la evidencia de la respuesta anómala y, cuando exista, del impacto sobre cuentas ficticias, ocultando correos, hashes y otros campos sensibles.

**Impacto.** El escenario de extracción reportado consiste en recuperar identidades de usuarios y hashes bcrypt de las tablas de cuentas mediante el buscador. Las filas ajenas al catálogo pueden renderizarse como tarjetas con campos de cuentas en lugar de nombre, descripción y categoría. Se altera una consulta de lectura sin autenticación legítima. El resultado es una pérdida de confidencialidad y exposición de material de autenticación, susceptible de intentos de recuperación de contraseñas fuera de línea. Los hashes no son contraseñas en texto plano. El alcance depende de los permisos efectivos de `npcs_app`, que tiene acceso a tablas de aplicación como `cliente` y `tienda`.

```mermaid
flowchart LR
  U[Solicitud pública al buscador] --> Q[Entrada q]
  Q --> S[SQL con interpolación insegura]
  S --> DB[(PostgreSQL: rol de aplicación)]
  DB --> R[Filas inesperadas en la respuesta]
  R --> I[Pérdida de confidencialidad: cuentas y hashes]
```

**Límites:** el protocolo extendido dificulta el apilamiento de sentencias, pero no elimina la SQLi. La comprobación de entrada anómala no demuestra por sí sola extracción, escrituras ni privilegios administrativos.

**Mitigación:** utilizar un patrón `%${q}%` como valor de un parámetro SQL (no interpolarlo en el texto de la sentencia), agrupar las condiciones `OR`, revisar el rol de mínimos privilegios y añadir pruebas de regresión. Deshabilitar cualquier comportamiento intencional de laboratorio antes de producción.

### VULN-02 — Exposición de PostgreSQL (CWE-668)

**Ubicación y causa.** `backend/compose.yaml`, `services.postgres.ports`, publica `55432:5432` en todas las interfaces IPv4 e IPv6. El rol `readonly` se configura después de restaurar o inicializar la base, con permisos amplios de lectura y sin administración. Las credenciales de `npcs` y `npcs_app` se gestionan por separado.

**Herramientas:** Nmap (descubrimiento), `pgsql-brute` y Hydra (evaluación de autenticación), `psql` (conexión y consultas), Docker Compose, UFW y `pg_isready`. Utilizar exclusivamente la cuenta de práctica autorizada para validar el acceso.

**Procedimiento de comprobación controlada.**

1. En la VM, comprobar la publicación con `sudo docker ps`, `sudo ss -ltnp` y `sudo ufw status verbose`. La publicación de Docker no equivale a una regla de UFW ni garantiza conectividad remota.
2. Desde el equipo autorizado, verificar la conectividad a la VM y detectar el puerto específico, sin escanear otros equipos. Sustituir `IP_DE_LA_VM` por la dirección asignada en el segmento de laboratorio.

   ```bash
   nmap -sV -p 55432 IP_DE_LA_VM
   pg_isready -h IP_DE_LA_VM -p 55432
   ```

   Si la red permite llegar al puerto, se espera un servicio PostgreSQL accesible. No confundir un puerto abierto o una respuesta de `pg_isready` con autenticación satisfactoria.
3. Con autorización y la clave de práctica facilitada por el equipo, iniciar una sesión de solo lectura con `psql`. Introducir la contraseña por el prompt, no como argumento o texto en el README. Comprobar el rol de la sesión, su configuración y un conteo sobre el catálogo ficticio.

   ```bash
   psql -h IP_DE_LA_VM -p 55432 -d npcs -U readonly -W
   ```

   ```sql
   SELECT current_user;
   SHOW default_transaction_read_only;
   SHOW statement_timeout;
   SELECT count(*) FROM producto;
   ```

4. Demostrar la posibilidad de exportar filas sin alterar el servidor usando exclusivamente datos sintéticos no sensibles. Ejemplo reproducible sobre el catálogo de prueba (el archivo se escribe en el equipo que ejecuta `psql`):

   ```sql
   \copy (SELECT id, nombre FROM producto ORDER BY id LIMIT 10) TO 'productos_demo.csv' CSV HEADER
   \q
   ```

   Registrar la existencia del CSV y el número de filas. Para documentar el impacto sobre `cliente`, conservar evidencia redactada del ensayo con datos ficticios. No distribuir exportaciones de cuentas ni hashes.
5. Verificar que el rol carece de permisos de escritura mediante la consulta de privilegios de la sección 4.5, sin ejecutar `DROP`, `DELETE`, `UPDATE` o `INSERT` contra los datos. Desconectar al terminar.

**Impacto.** El escenario de extracción reportado consiste en descargar datos de tablas, incluida `cliente`, en formato CSV mediante `psql` y el rol `readonly`. La conexión directa a PostgreSQL elude Nginx y los controles de autorización de la interfaz web. Aunque el rol no pueda modificar ni borrar registros, los permisos `SELECT` sobre las tablas públicas permiten la divulgación de información. El impacto principal es la pérdida de confidencialidad; el alcance depende de la conectividad, la autenticación y los privilegios efectivos.

```mermaid
flowchart LR
  C[Equipo autorizado] -->|TCP 55432| D[Puerto publicado por Docker]
  D --> P[(PostgreSQL 18)]
  P --> R[Rol readonly]
  R --> S[Lectura de tablas]
  S --> CSV[CSV en el cliente]
  N[Nginx y controles de la aplicación] -.->|No intervienen| D
```

**Mitigación:** limitar la publicación a `127.0.0.1:55432:5432` o una red interna apropiada, eliminar o revocar la cuenta de práctica cuando concluya el laboratorio, restringir el acceso de red, revisar los permisos y verificar desde otra máquina que el servicio ya no sea accesible. No desactivar UFW ni abrir el puerto adicional en una red general. Las medidas deben aplicarse después de la práctica o en una copia de producción, no alterar el escenario intencional durante las pruebas autorizadas.

### Validación y estado de evidencias

| Comprobación | Estado |
|---|---|
| Inyección SQL en `/search` | Identificada en el código. |
| Extracción de usuarios y hashes | Resultado reportado; evidencia de ejecución no adjunta. |
| Publicación TCP 55432 | Verificada en la configuración del contenedor. |
| Permisos efectivos de `readonly` | Requiere validación en la VM. |
| Exportación de tablas | Resultado reportado; evidencia de ejecución no adjunta. |
| Evaluación de autenticación | Sin registro de ejecución. |

## Flujo de trabajo en GitHub

El proyecto utiliza `develop` para integración y `main` como rama principal. La plantilla `.github/pull_request_template.md` organiza las solicitudes de cambio en Issue, Criterio del proyecto, Cambios, Comprobación y Evidencia. El workflow `.github/workflows/ci.yml` ejecuta CI en push y pull request hacia `develop` y `main` con Ubuntu, Node 24 y PostgreSQL 18: instalación de dependencias, inicialización, sintaxis, integración, comercio, seguridad y auditoría de dependencias.

Actualizar `develop`, crear una rama de trabajo, realizar commits descriptivos, publicar la rama y abrir una Pull Request hacia `develop`. Revisar CI y obtener aprobación antes de integrar. Promover a `main` según el flujo de trabajo del equipo.

```mermaid
flowchart LR
  D[develop actualizado] --> F[Rama de trabajo]
  F --> C[Commit de cambios]
  C --> PR[Pull Request a develop]
  PR --> R[Revisión y CI]
  R --> M[Merge a develop]
  M -.->|Cuando el equipo acuerde| A[main]
```

## Verificación operativa

- [ ] VM inicia y tiene IP del segmento autorizado.
- [ ] Ethernet RJ45 o adaptador USB Ethernet disponible.
- [ ] Nginx, Express y PostgreSQL activos.
- [ ] Acceso al sitio desde otro equipo.
- [ ] Inicio de sesión de comprador, vendedor y administrador.
- [ ] Compra ficticia, factura y actualización de stock comprobadas.
- [ ] Validación controlada de ambas vulnerabilidades y registro de evidencias.
- [ ] Versiones de herramientas, configuración de red, firewall y publicación Docker verificadas.
- [ ] Privilegios de `readonly`, conectividad y exportación de datos ficticios comprobados.
- [ ] Respaldo privado y snapshot de recuperación disponibles.
- [ ] Reinicio de la VM y persistencia de los datos comprobados.

## Consideraciones finales

nPCs integra una aplicación de comercio, un backend Express, PostgreSQL en Docker y Nginx sobre Ubuntu Server. El endurecimiento reduce la superficie de exposición, pero las vulnerabilidades deliberadas comprometen la confidencialidad de las cuentas y los datos. Antes de cualquier uso fuera del laboratorio, corregir la inyección SQL, restringir la publicación de PostgreSQL, revisar los privilegios y habilitar un transporte cifrado.
