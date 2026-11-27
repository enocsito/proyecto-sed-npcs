# nPCs — Playbook técnico del proyecto

**Seguridad en Entornos de Desarrollo · Laboratorio académico**

Documento de instalación, infraestructura, operación y validación de seguridad. Fuentes principales: `README.md` de la revisión indicada, [guía de Ubuntu](deploy/GUIA-DESPLIEGUE-UBUNTU.md), código fuente y capturas de la VM. Las observaciones de la actualización de seguridad comunicadas por el equipo se identifican como resultados reportados, no como pruebas ejecutadas durante la elaboración de este documento. La configuración se basa en la rama `develop` (ZIP del commit `1a102e2f55e301087a3e59ca30aa33e11aad578b`) y en las capturas de VirtualBox, UFW, Nginx, Docker y Ubuntu entregadas por el equipo. Se distingue la configuración observada de los procedimientos propuestos o todavía no comprobados.

> Uso exclusivo en la VM y la red aislada autorizadas por el docente, con cuentas y datos ficticios. Este documento no acredita la ejecución de pruebas que aún no se han realizado.

PoC local de una tienda de componentes para PC. Express genera HTML en español y consulta PostgreSQL con el driver `pg`. La tienda muestra existencias por producto y genera facturas académicas. El configurador permite estimar el costo de una PC.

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
- [Estructura del repositorio](#estructura-del-repositorio)
- [Infraestructura y despliegue](#infraestructura-y-despliegue-de-la-vm)
- [Modelo de datos](#modelo-de-datos)
- [Medidas de hardening](#medidas-de-hardening-y-límites)
- [Vulnerabilidades y validación](#vulnerabilidades-intencionales-playbook-de-validación)
- [Flujo de GitHub](#flujo-de-trabajo-en-github)
- [Evidencias y entrega](#evidencias-recibidas)

## Requerimientos técnicos

| Herramienta o tecnología | Versión / uso | Estado |
|---|---|---|
| VirtualBox | Hipervisor de la VM | Confirmado por captura; versión no indicada |
| Ubuntu Server | 26.04.1 LTS (resolute) | Confirmado |
| Nginx | 1.28.3 (Ubuntu) | Confirmado por `nginx -v` |
| Docker Engine | 29.10.0, build `fdd4b8e` | Confirmado por captura |
| Docker Compose | Plugin para definir y operar PostgreSQL | Requerido; versión instalada no indicada |
| PostgreSQL | Imagen `postgres:18-bookworm` | Contenedor activo y saludable en captura |
| Node.js | >=22.15.0; guía recomienda 24 LTS | Requisito del proyecto; versión instalada no indicada |
| npm | Gestor de paquetes de Node.js | Requerido; versión instalada no indicada |
| Express | ^5.1.0 | Declarado en `package.json` |
| pg | ^8.16.3 | Driver de PostgreSQL |
| bcrypt | ^6.0.0 | Hash de contraseñas |
| csv-parse | ^7.0.3 | Importación de catálogo |
| HTML5, CSS y JavaScript | Interfaz sin React; HTML generado por Express | Código fuente |
| systemd | Gestión del servicio `npcs` | Plantilla versionada |
| UFW | Firewall de Ubuntu | Activo en captura |
| Git / GitHub / GitHub Actions | Versionado, PR y CI | Configuración del repositorio |
| curl, OpenSSL, ca-certificates | Verificación HTTP, generación de secretos y certificados de confianza | Paquetes previstos por la guía |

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

La lista incluye las herramientas mencionadas por el equipo y en las fuentes, no una afirmación de que cada una se haya ejecutado o instalado. No se proporcionaron versiones de las herramientas de evaluación. Nmap y Hydra se instalan en el equipo de pruebas, no son dependencias de la aplicación. `pgsql-brute` es un script NSE, no un servicio del servidor. No se requieren plugins de navegador para DevTools.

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

Las credenciales anteriores de comprador y vendedor proceden del README original y corresponden a cuentas semilla; su funcionamiento con la base restaurada de la VM debe verificarse. El administrador real de laboratorio se define en el entorno privado. El correo y contraseña concretos de esa cuenta no fueron entregados; deben facilitarse al evaluador por un canal autorizado, sin publicar el `.env`. El workflow de CI utiliza un administrador independiente para pruebas automatizadas, no necesariamente el de la VM.

| Cuenta técnica | Finalidad | Credencial |
|---|---|---|
| `npcs` | Administración de PostgreSQL | Privada, diferente de la cuenta de aplicación. |
| `npcs_app` | Conexión de Express, con permisos de aplicación | Privada y distinta de `npcs`. |
| `readonly` | Demostración controlada de pérdida de confidencialidad | Cuenta de práctica; entregar su clave de laboratorio por el canal autorizado. |
| SSH | Administración del servidor | Privada; acceso restringido por IP. |

Nunca subir al repositorio contraseñas reales de `npcs`, `npcs_app`, administrador o SSH, ni valores reales de `SESSION_SECRET`, hashes, tokens o volcados. Los dos pares de comprador/vendedor anteriores son exclusivamente las cuentas ficticias que el README del proyecto documenta para la inicialización local.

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
└── README.md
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

Desde `backend`, ejecuta `npm run check`, `npm run test:integration` y `npm run test:commerce`. La prueba de integración espera los datos iniciales del CSV y la copia local de configuración de la migración. La suite de comercio usa un administrador temporal y elimina sus datos de prueba. El README original reporta comprobaciones del navegador entre 320 y 1920 px; las capturas no se incluyen en este ZIP.

La versión de laboratorio incluye **exactamente dos vulnerabilidades intencionales**: inyección SQL en la búsqueda y PostgreSQL expuesto en el puerto `55432`. El resto de la aplicación conserva consultas parametrizadas, escape de salida, CSRF, control de roles, límite de intentos de login y cabeceras de seguridad.


## Infraestructura y despliegue de la VM

Basado en la guía de la PR #6, las plantillas versionadas y las capturas de la VM. La tabla diferencia la evidencia observada de la configuración documentada en el repositorio.

| Parámetro | Valor | Fuente |
|---|---|---|
| Nombre de la VM | Proyecto Seguridad nPCs | VirtualBox |
| Hipervisor | VirtualBox | Captura |
| Sistema operativo | Ubuntu 26.04.1 LTS (resolute) | `lsb_release -a` |
| Memoria RAM | 4096 MB (4 GB) | VirtualBox |
| Procesador | 1 vCPU, límite de procesamiento 100 % | VirtualBox |
| Almacenamiento | VDI normal, 25 GB virtuales; 6.20 GB ocupados por el archivo VDI al momento de la captura | VirtualBox |
| Controlador de almacenamiento | SATA, puerto 0 | VirtualBox |
| Arranque | BIOS, UEFI desactivado | VirtualBox |
| Red | Adaptador puente; DHCP según guía | Captura / guía |
| Interfaz del host en la captura | Realtek RTL8821CE 802.11ac PCIe Adapter (Wi-Fi) | VirtualBox |
| Tarjeta virtual | Intel PRO/1000 MT Desktop (82540EM) | VirtualBox |
| Modo promiscuo / cable virtual | Denegar / conectado | VirtualBox |
| Nginx | 1.28.3 (Ubuntu); HTTP 80 según plantilla | Captura / configuración versionada |
| Express | `127.0.0.1:5000`, systemd (`npcs.service`) | Plantilla; estado real sin captura |
| Usuario de servicio | `npcs-web` | Plantilla |
| Directorio | `/opt/npcs` | Guía y unidad systemd |
| Docker Engine | 29.10.0 (build `fdd4b8e`) | `docker --version` |
| PostgreSQL | `postgres:18-bookworm`, `npcs-postgres`, saludable; 55432 → 5432 | `sudo docker ps` |
| Persistencia | Volumen `npcs_pgdata` | `backend/compose.yaml` |
| Firewall | UFW activo | `sudo ufw status verbose` |

### Configuración efectiva de UFW

| Regla | Origen | Acción |
|---|---|---|
| `80/tcp` (IPv4) | Cualquiera | ALLOW IN |
| `22/tcp` (IPv4) | `192.168.1.7` | ALLOW IN |
| `80/tcp` (IPv6) | Cualquiera | ALLOW IN |

Políticas observadas: denegar entrada, permitir salida, denegar tráfico enrutado; registro activo en nivel bajo. No aparece una regla explícita para `55432/tcp`. Sin embargo, Docker muestra `0.0.0.0:55432->5432/tcp` y `[::]:55432->5432/tcp`. La publicación de puertos por Docker puede eludir las cadenas que normalmente aplica UFW. **La captura demuestra el enlace a todas las interfaces, no demuestra que otro equipo pueda llegar al puerto.** Verificar desde el segmento autorizado sin abrir reglas adicionales ni desactivar UFW.

La captura muestra el adaptador puente sobre Wi-Fi, no Ethernet. Para la evaluación por cable RJ45 se debe seleccionar en VirtualBox la interfaz Ethernet física (o adaptador USB–Ethernet) conectada al segmento autorizado y comprobar DHCP y acceso HTTP. No se confirma que ese cambio ya se haya efectuado. Mantener aislada la VM.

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
4. Iniciar el instalador de Ubuntu, elegir el idioma, teclado, almacenamiento virtual y una cuenta administrativa; usar DHCP conforme a la guía. Completar instalación y retirar la ISO al reiniciar.
5. Preparar paquetes y dependencias en una red de instalación separada. Antes de las pruebas, conectar la VM al segmento aislado mediante adaptador puente sobre la interfaz Ethernet autorizada; modo promiscuo denegado y cable virtual conectado.
6. Comprobar la versión con `lsb_release -a` y los recursos con `nproc`, `free -h` y `lsblk`. Los detalles de las pantallas del instalador original no están disponibles; estos pasos permiten reproducir la configuración observada.

### Guía de instalación y despliegue

La fuente versionada de los pasos siguientes es [GUIA-DESPLIEGUE-UBUNTU.md](deploy/GUIA-DESPLIEGUE-UBUNTU.md). Las plantillas de [Nginx](deploy/nginx/npcs-hardened-http.conf) y [systemd](deploy/systemd/npcs.service) se mantienen en el repositorio. El respaldo mencionado se conserva fuera de Git y no está incluido en el ZIP.

### Despliegue y restauración de nPCs en Ubuntu Server

#### Propósito y alcance

Esta guía reúne la preparación de Ubuntu Server **26.04.1**, la configuración de Express, PostgreSQL 18, Nginx HTTP, el servicio systemd, la restauración de datos y las verificaciones del proyecto nPCs. Está basada en los archivos del repositorio `backend/` y `deploy/` de la rama de despliegue.

**Entorno permitido:** máquina virtual y segmento aislado autorizado por el docente, con datos y cuentas ficticios. El proyecto contiene dos vulnerabilidades deliberadas para el curso: inyección SQL en `GET /search` y publicación de PostgreSQL en `55432/tcp`. La segunda no se debe habilitar en una red pública, un hotspot ni la red general de la universidad. HTTP no cifra credenciales ni cookies: su uso se limita a esta práctica controlada y no es un despliegue seguro para producción.

El PDF de definición del proyecto establece un ensayo de instalación de **30 minutos**. El plan de implementación cita Ubuntu Server 24.04 como sistema propuesto; la VM utilizada en este proyecto es **26.04.1**, de modo que esa diferencia debe ser aceptada para la evaluación.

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

En la **red aislada y autorizada**, la configuración del proyecto publica el puerto `55432` deliberadamente. Para ensayos sobre redes no autorizadas, cambia solamente en la copia local de `backend/compose.yaml` la publicación a `127.0.0.1:55432:5432` y recrea el contenedor sin eliminar el volumen:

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

La sección 4.5 de la [guía de despliegue](deploy/GUIA-DESPLIEGUE-UBUNTU.md) incorpora el rol `readonly`, creado o actualizado **después** de restaurar o inicializar PostgreSQL. Su finalidad es demostrar que impedir modificaciones no impide la divulgación de datos cuando se concede acceso de lectura por la red. La cuenta administrativa `npcs` y la cuenta de aplicación `npcs_app` conservan claves privadas independientes.

| Configuración de la sección 4.5 | Efecto |
|---|---|
| `LOGIN`, `NOSUPERUSER`, `NOCREATEDB`, `NOCREATEROLE`, `NOINHERIT`, `NOREPLICATION` | Rol de conexión, no administrador ni replicador. |
| `REVOKE CREATE ON SCHEMA public FROM PUBLIC` | Restringe creación de objetos por permisos públicos. |
| `REVOKE TEMP ON DATABASE npcs FROM PUBLIC` | Restringe creación de objetos temporales por permisos públicos. |
| `CONNECT` en `npcs`, `USAGE` en `public` | Permite conectar y acceder al esquema. |
| `SELECT ON ALL TABLES IN SCHEMA public` | Permite leer las tablas existentes; esto es deliberadamente amplio en la práctica. |
| `ALTER DEFAULT PRIVILEGES ... GRANT SELECT ON TABLES` | Aplica a las tablas futuras creadas por el rol que configura sus privilegios por defecto. |
| `default_transaction_read_only = on` | Las transacciones comienzan en solo lectura; no sustituye las restricciones de privilegios. |
| `statement_timeout = '5s'` | Límite temporal por sentencia para `readonly`; la guía también lo aplica a `npcs_app` cuando existe. |

Para reproducir el despliegue, el administrador debe seguir el procedimiento de aprovisionamiento de la sección 4.5 de la guía versionada, exclusivamente en la VM aislada y con base ficticia. No se reproduce aquí la clave de demostración ni se ejecutan órdenes destructivas. La prueba documenta la configuración de permisos y la capacidad de lectura sin modificar filas.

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

Se espera lectura verdadera y privilegios de escritura falsos. Si aparecen permisos adicionales, detener la demostración y revisar roles, pertenencias, propiedad de objetos y permisos efectivos. La opción `default_transaction_read_only` por sí sola no constituye una barrera de autorización. La creación efectiva del rol y sus permisos no aparecen en las capturas suministradas; se sustentan en la guía y en el reporte del equipo, y deben validarse en la VM.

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

**Consideración:** esta regla no restringe el acceso a una red específica. Por ello, la máquina virtual debe mantenerse exclusivamente en una red aislada y autorizada durante las pruebas. Si el docente proporciona una subred administrativa o de laboratorio, se puede reemplazar por una regla restringida a dicha subred.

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

La publicación de PostgreSQL solo debe mantenerse activa dentro del segmento aislado y autorizado del laboratorio. Para ensayos en redes no autorizadas, se debe restringir la publicación a `127.0.0.1:55432:5432`, como se explica en la sección 3 de esta guía.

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

#### 10. Seguridad y evidencia verificable

Mantener datos ficticios y limitar el alcance de red. Registrar fuera del repositorio privado de secretos: versiones observadas mediante `lsb_release -a`, `node --version`, `docker compose version` y `nginx -v`; salida de `nginx -t`; salud del contenedor; resultados de `db:upgrade`; conteos de tablas; evidencia del sitio abierto desde otro equipo; factura de demostración; y estado posterior al reinicio. Ocultar datos sensibles en capturas.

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

| Control | Implementación documentada |
|---|---|
| Nginx | `server_tokens off`; 25 solicitudes/s por IP con ráfaga de 50; máximo 30 conexiones por IP; exceso 429 |
| Métodos | GET, HEAD, POST; otros reciben 405 |
| Cuerpo de solicitud | Máximo 128 KB en Nginx; Express impone 24 KB a formularios URL-encoded |
| Archivos ocultos | Nginx devuelve 404 |
| Tiempos de espera | Cabeceras y cuerpo 10 s; keepalive 15 s; proxy connect 5 s; proxy read 30 s |
| Backend | Loopback, usuario `npcs-web`, `NoNewPrivileges=true`, `PrivateTmp=true`, reinicio en fallo |
| UFW | Activo; HTTP permitido y SSH restringido a una IP de administración (captura) |
| Contraseñas y sesiones | bcrypt; cookies firmadas HttpOnly y SameSite=Lax; rotación y revocación de sesión |
| CSRF | Token `_csrf` en formularios POST |
| XSS | Escape de salida y CSP; `nosniff` |
| Control de acceso | Validaciones de rol y propiedad de inventario/facturas |
| Consultas SQL | Parametrización fuera de la búsqueda deliberadamente vulnerable |
| Intentos de autenticación | Límites de login y registro definidos en la aplicación |

Las medidas de Nginx y systemd se identificaron en archivos versionados; su aplicación efectiva debe verificarse con `nginx -T` y `systemctl cat npcs`. HTTP no cifra el tráfico. Las medidas no convierten esta VM deliberadamente vulnerable en un entorno apto para producción.

## Vulnerabilidades intencionales: playbook de validación

**Alcance:** Laboratorio 4, VM propia, red aislada autorizada por el docente y datos ficticios. No ejecutar pruebas de fuerza bruta contra sistemas externos, no modificar datos del equipo contrario fuera de la autorización, ni publicar credenciales, hashes o respaldos. Las dos vulnerabilidades se encuentran documentadas en el README de la revisión analizada. Los impactos de extracción descritos a continuación fueron comunicados por el equipo; no se aportaron capturas de extracción ni se ejecutaron ataques durante la redacción.

| ID | Nivel | Ubicación | Golpe sobre el sistema | Prioridad de remediación fuera del laboratorio |
|---|---|---|---|---|
| VULN-01 | Aplicación / CWE-89 | `backend/server.js`, `GET /search` | Exposición de usuarios, correos y hashes de cuentas mediante la búsqueda pública; pérdida de confidencialidad. | Alta |
| VULN-02 | Infraestructura / CWE-668 | `backend/compose.yaml`, puerto 55432; guía §4.5 | Acceso directo a PostgreSQL y exportación de tablas con `readonly`, sin pasar por la aplicación. | Alta |

### VULN-01 — Inyección SQL (CWE-89)

**Ubicación e introducción.** `backend/server.js`, ruta `GET /search`, alrededor de las líneas 360–373. La variable `q` del buscador se convierte en texto, recorta a 90 caracteres y se interpola dentro de los patrones `ILIKE` de la consulta. La entrada del navegador puede alterar la interpretación de SQL porque no está vinculada como un parámetro. La ruta es pública y el código contiene un comentario explícito que identifica la vulnerabilidad. El marcador `$1` utilizado para una constante no parametriza `q`.

**Herramientas:** navegador, DevTools (Network), curl y registro del backend (`journalctl`).

**Procedimiento de comprobación controlada.**

1. Abrir el sitio de la VM propia y realizar una búsqueda normal de un componente existente; registrar estado HTTP y tarjetas de productos.
2. Abrir DevTools, pestaña Network, y comprobar que el formulario envía `GET /search` con el parámetro `q`.
3. Enviar una comilla simple como término de búsqueda en la misma VM. El código captura errores y muestra «Búsqueda no disponible» (HTTP 503 según el README); registrar solamente el estado, mensaje y una captura sin datos sensibles.
4. Correlacionar el resultado con el fragmento de la consulta en el código y el registro local del servicio. La respuesta anómala acredita el tratamiento incorrecto de entrada, pero por sí sola no acredita extracción.
5. Para documentar el golpe reportado, incorporar una captura del ensayo del equipo realizado con cuentas ficticias, mostrando la salida no prevista en el catálogo y ocultando correos, hashes y otros campos sensibles. No reutilizar datos de usuarios reales ni publicar la cadena de extracción de credenciales.

**Impacto concreto reportado por el equipo.** La búsqueda se utilizó para devolver información de las tablas de cuentas, incluidas identidades de usuarios y hashes bcrypt. El README actualizado explica que las filas ajenas al catálogo pueden aparecer como tarjetas, con campos de cuentas en lugar de nombre, descripción y categoría. El mecanismo es una alteración de la estructura de una consulta de lectura, no una autenticación legítima. Esto supone divulgación de datos y exposición de material de autenticación, susceptible de intentos de recuperación de contraseñas fuera de línea. Los hashes no son contraseñas en texto plano. El alcance depende de los permisos efectivos de `npcs_app`, que por diseño dispone de acceso a tablas de aplicación, incluidas `cliente` y `tienda`.

```mermaid
flowchart LR
  U[Solicitud pública al buscador] --> Q[Entrada q]
  Q --> S[SQL con interpolación insegura]
  S --> DB[(PostgreSQL: rol de aplicación)]
  DB --> R[Filas inesperadas en la respuesta]
  R --> I[Pérdida de confidencialidad: cuentas y hashes]
```

**Límites:** el protocolo extendido dificulta el apilamiento de sentencias; no elimina la SQLi ni garantiza ausencia de otros efectos. No se afirma que se hayan obtenido privilegios de administración de PostgreSQL o ejecutado escrituras. El código demuestra la causa, el README describe la explotación y el equipo reporta el impacto; la evidencia de ejecución debe aportarse con campos sensibles cubiertos.

**Mitigación:** utilizar un patrón `%${q}%` como valor de un parámetro SQL (no interpolarlo en el texto de la sentencia), agrupar las condiciones `OR`, revisar el rol de mínimos privilegios y añadir pruebas de regresión. Deshabilitar cualquier comportamiento intencional de laboratorio antes de producción.

### VULN-02 — Exposición de PostgreSQL (CWE-668)

**Ubicación e introducción.** En `backend/compose.yaml`, `services.postgres.ports` publica `55432:5432` sin restringir la dirección de enlace. La captura de `sudo docker ps` confirma la publicación para IPv4 e IPv6 y un contenedor saludable. La sección 4.5 de la guía añade `readonly` después de la restauración o inicialización, con permisos de lectura amplios y sin administración. El equipo mantiene separadas las credenciales de `npcs` y `npcs_app`.

**Herramientas:** Nmap (descubrimiento), `pgsql-brute` y Hydra (herramientas de evaluación de autenticación mencionadas por el equipo), `psql` (conexión y consultas), Docker Compose, UFW y `pg_isready`. No se aportó evidencia de ejecución de fuerza bruta y no se incluye una secuencia de intentos automatizados de contraseñas. Usar la cuenta de práctica autorizada para validar acceso, sin intentar recuperar claves de administración.

**Procedimiento de comprobación controlada.**

1. En la VM, comprobar la publicación con `sudo docker ps`, `sudo ss -ltnp` y `sudo ufw status verbose`. La regla UFW para 55432 no aparece en la captura; la publicación gestionada por Docker no equivale a una regla de UFW ni garantiza por sí sola alcance remoto.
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

   Registrar la existencia del CSV y el número de filas. Para evidenciar el golpe sobre la tabla `cliente` comunicado por el equipo, adjuntar una captura redactada del resultado del ensayo con datos ficticios, sin distribuir una copia de cuentas, contraseñas ni hashes. Las exportaciones de tablas completas pueden incluir esos campos y no deben subirse a GitHub.
5. Verificar que el rol carece de permisos de escritura mediante la consulta de privilegios de la sección 4.5, sin ejecutar `DROP`, `DELETE`, `UPDATE` o `INSERT` contra los datos. Desconectar al terminar.

**Impacto concreto reportado por el equipo.** El acceso remoto con `readonly` permite descargar datos de tablas en formato CSV mediante el cliente PostgreSQL (`\copy`); el equipo menciona concretamente la tabla `cliente`. El acceso elude Nginx y los controles de autorización de la interfaz web porque el cliente se comunica directamente con PostgreSQL. Aunque el rol no pueda modificar o borrar registros, sus permisos `SELECT` sobre las tablas públicas permiten extraer información. La pérdida de confidencialidad es el golpe principal; no es necesario afectar la integridad ni la disponibilidad para demostrarlo. El alcance real depende de conectividad, autenticación y privilegios efectivos. No se ha verificado independientemente el archivo CSV ni la extracción de tablas en la VM.

```mermaid
flowchart LR
  C[Equipo autorizado] -->|TCP 55432| D[Puerto publicado por Docker]
  D --> P[(PostgreSQL 18)]
  P --> R[Rol readonly]
  R --> S[Lectura de tablas]
  S --> CSV[CSV en el cliente]
  N[Nginx y controles de la aplicación] -.->|No intervienen| D
```

**Mitigación:** limitar la publicación a `127.0.0.1:55432:5432` o una red interna apropiada, eliminar o revocar la cuenta de práctica cuando concluya el laboratorio, restringir el acceso de red, revisar los permisos y verificar desde otra máquina que el servicio ya no sea accesible. No desactivar UFW ni abrir el puerto adicional en una red general. Las medidas deben aplicarse después de la práctica o en una copia de producción, no alterar el escenario intencional durante la evaluación.

### Resumen de evidencias de seguridad

| Elemento | Estado | Evidencia |
|---|---|---|
| SQLi en `/search` | Confirmada por inspección | `backend/server.js`, README de la revisión analizada. |
| Extracción de usuarios y hashes | Reportada por el equipo | Pendiente captura redactada del ensayo; no se incluyen hashes ni cadenas de extracción. |
| Publicación TCP 55432 | Observada | `backend/compose.yaml` y captura de Docker. |
| Rol `readonly` y sus permisos | Documentados | Sección 4.5 de la guía; pendiente verificación efectiva de la VM. |
| Descarga de tablas desde PostgreSQL | Reportada por el equipo | Pendiente captura redactada y recuento de filas del ensayo. |
| Fuerza bruta | Herramientas identificadas | No hay registro de ejecución ni resultados facilitados. |

## Flujo de trabajo en GitHub

La rama `develop` contiene la implementación analizada y los archivos de despliegue incorporados en la actualización que el equipo identifica con la PR #6. La plantilla de PR y el workflow de CI están presentes en el ZIP. La rama `main` existe según la entrega anterior. `.github/pull_request_template.md` pide Issue, Criterio del proyecto, Cambios, Comprobación y Evidencia. `.github/workflows/ci.yml` ejecuta CI en push y pull request hacia develop y main: Ubuntu, Node 24, PostgreSQL 18, npm ci, inicialización, sintaxis, integración, comercio, seguridad y auditoría de dependencias.

Flujo para la documentación: actualizar `develop`, crear una rama `docs/playbook`, realizar un commit descriptivo, subir la rama, abrir una PR con base `develop`, revisar los controles de CI y solicitar aprobación. Integrar a `main` solo cuando el equipo lo acuerde. El ZIP no contiene historial Git, por lo que no se pueden acreditar autores ni revisiones individuales. Se puede consultar el historial del clon con `git log --graph --oneline --all` y `git branch -a`.

```mermaid
flowchart LR
  D[develop actualizado] --> F[docs/playbook]
  F --> C[Commit de README]
  C --> PR[Pull Request a develop]
  PR --> R[Revisión y CI]
  R --> M[Merge a develop]
  M -.->|Cuando el equipo acuerde| A[main]
```

El flujo de documentación anterior es el propuesto para esta entrega; no implica que la PR ya se haya creado o aprobado. La revisión de origen es `1a102e2f55e301087a3e59ca30aa33e11aad578b`.

## Evidencias recibidas

| Evidencia | Resultado observado |
|---|---|
| Captura de UFW | Activo; políticas y reglas detalladas en infraestructura |
| Captura de terminal | Ubuntu 26.04.1 LTS, Nginx 1.28.3, Docker 29.10.0 |
| `sudo docker ps` | PostgreSQL saludable; publicación en 55432 para IPv4 e IPv6 |
| `docker ps` sin sudo | Permiso denegado para la cuenta de terminal observada; no generaliza a todos los usuarios |
| VirtualBox: placa base | RAM 4096 MB; UEFI desactivado |
| VirtualBox: procesador | 1 vCPU, límite 100 % |
| VirtualBox: almacenamiento | VDI 25 GB virtuales, 6.20 GB de tamaño actual en host |
| VirtualBox: red | Puente sobre interfaz Wi-Fi; cable virtual conectado; promiscuo denegado |

Los resultados de las capturas se transcriben en este documento. Los archivos de imagen originales no están incluidos en este Markdown. Para adjuntarlos a GitHub, guardar copias revisadas y sin secretos en un directorio de evidencias y enlazarlas desde aquí.

## Checklist de entrega (30 minutos)

- [ ] VM inicia y tiene IP del segmento autorizado.
- [ ] Ethernet RJ45 o adaptador USB Ethernet disponible.
- [ ] Nginx, Express y PostgreSQL activos.
- [ ] Acceso al sitio desde otro equipo.
- [ ] Inicio de sesión de comprador, vendedor y administrador.
- [ ] Compra ficticia, factura y actualización de stock comprobadas.
- [ ] Ambas vulnerabilidades verificadas sin afectar otros equipos.
- [x] Recursos de VM, UFW, versiones observadas y publicación Docker documentados a partir de capturas.
- [ ] Evidencia de pruebas funcionales y de seguridad completada.
- [ ] Snapshot de recuperación disponible.

## Pendientes para la entrega definitiva

- Confirmar versiones instaladas de Node.js, npm y Docker Compose, y la versión de VirtualBox si se requiere.
- Confirmar la IP asignada por DHCP y el puente Ethernet para la evaluación.
- Validar la disponibilidad del respaldo privado y las cuentas de prueba en la base restaurada; entregar las credenciales ficticias del administrador mediante el canal autorizado.
- Comprobar configuración efectiva de Nginx y systemd, inicio de servicios y sitio desde otro equipo.
- Obtener evidencia redactada de la búsqueda normal, entrada anómala y extracción reportada; accesibilidad de PostgreSQL desde el segmento autorizado, privilegios efectivos de `readonly` y exportación de datos de laboratorio; factura, inventario y funcionamiento después de reiniciar.
- Revisar el historial de colaboración y las PR en GitHub.

Los comandos documentados son procedimientos reproducibles, no resultados de pruebas ejecutadas por quien redactó este playbook.

## Conclusión

nPCs combina una aplicación web de comercio académico, un backend Express, una base PostgreSQL en Docker y un proxy inverso Nginx en una VM Ubuntu. La configuración observada confirma los recursos de la VM, las reglas UFW y la publicación deliberada de PostgreSQL. Las dos vulnerabilidades identificadas se mantienen para el laboratorio autorizado; deben corregirse antes de cualquier uso fuera de ese entorno. El impacto reportado de ambas vulnerabilidades afecta la confidencialidad: la primera expone cuentas y hashes mediante la búsqueda; la segunda permite leer y exportar tablas directamente con un rol de solo lectura. La entrega técnica distingue los hechos verificados, los resultados reportados y las comprobaciones aún necesarias.
