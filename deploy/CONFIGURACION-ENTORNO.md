# Configuración del entorno de nPCs en Ubuntu Server

> **PR 6 — Despliegue en Ubuntu Server y restauración**  
> Rama de trabajo: `feature/despliegue-ubuntu-server`  
> Aplicación: Express (Node.js), PostgreSQL 18 en Docker Compose y Nginx como proxy inverso.

## 1. Objetivo

Documentar la configuración reproducible de las variables de entorno para ejecutar nPCs en una máquina virtual Ubuntu Server. Esta guía utiliza las variables ya definidas en `backend/.env.example` de la rama `develop` y **no incorpora credenciales reales al repositorio**.

En el despliegue previsto, Nginx recibe las solicitudes HTTP/HTTPS del navegador, Express escucha solo en `127.0.0.1:5000` y el servidor Node se comunica con PostgreSQL mediante `127.0.0.1:55432`.

> **Alcance de laboratorio:** `backend/compose.yaml` publica deliberadamente PostgreSQL en el puerto TCP `55432` de todas las interfaces como una de las dos vulnerabilidades de la práctica. No conectar esa VM a Internet ni a una red institucional de uso general. Activar dicha exposición únicamente en la red aislada expresamente autorizada por el docente. Fuera del laboratorio, cambiar el mapeo por `127.0.0.1:55432:5432` y aplicar las mitigaciones documentadas en el README.

## 2. Requisitos previos

- Repositorio clonado en `/opt/npcs` (o ajustar las rutas de esta guía).
- Node.js **24 LTS**, acorde con el plan; el `package.json` requiere al menos Node.js `22.15.0`.
- `npm`, Docker Engine y complemento Docker Compose instalados.
- Docker puede leer `backend/compose.yaml` y el usuario que configura la aplicación tiene acceso al directorio `backend`.
- PostgreSQL 18 se proporciona mediante la imagen `postgres:18-bookworm` ya declarada en `backend/compose.yaml`.
- El respaldo original de PostgreSQL, si se va a restaurar, se almacena **fuera** del repositorio.

Este documento cubre la **configuración de variables**, no sustituye la guía de instalación de paquetes, restauración de datos ni configuración de Nginx/systemd que también debe prepararse para la PR 6.

## 3. Crear el archivo privado `.env`

Desde la VM:

```bash
cd /opt/npcs/backend
cp -n .env.example .env
chmod 600 .env
nano .env
```

`cp -n` evita sobrescribir un `.env` que ya exista. Si ya existe, revísalo y actualiza las variables necesarias sin borrar credenciales válidas.

El archivo `.env` **nunca** debe añadirse a Git. Se modifica únicamente en la máquina donde corre la aplicación.

### Configuración de referencia (sin secretos)

Estas son las variables que deben aparecer en `backend/.env`:

```dotenv
# Express
PORT=5000
HOST=127.0.0.1
NODE_ENV=development

# Conexion de Express a PostgreSQL
DB_HOST=127.0.0.1
DB_PORT=55432
DB_NAME=npcs
DB_USER=npcs_app
DB_PASSWORD=REEMPLAZAR_POR_CONTRASENA_ALEATORIA_DE_APP

# PostgreSQL en Docker Compose
POSTGRES_DB=npcs
POSTGRES_USER=npcs
POSTGRES_PASSWORD=REEMPLAZAR_POR_CONTRASENA_ALEATORIA_DISTINTA

# Sesiones y administrador web
SESSION_SECRET=REEMPLAZAR_POR_SECRETO_ALEATORIO_DE_AL_MENOS_32_CARACTERES
ADMIN_EMAIL=REEMPLAZAR_POR_CORREO_DE_ADMINISTRADOR
ADMIN_PASSWORD_HASH='REEMPLAZAR_POR_HASH_BCRYPT_COMPLETO'

# Acceso adicional de pruebas deshabilitado
ALLOW_TEST_ADMIN=0
ADMIN_TEST_EMAIL=
ADMIN_TEST_PASSWORD_HASH=''
```

**Advertencias:**

1. Los textos `REEMPLAZAR_...` son marcadores, **no contraseñas válidas**. No iniciar el servicio con ellos.
2. `DB_PASSWORD` y `POSTGRES_PASSWORD` deben ser **diferentes**: el usuario de aplicación `npcs_app` no debe ser el superusuario de PostgreSQL.
3. No incluir direcciones IP fijas del laboratorio. Nginx acepta las conexiones de la interfaz autorizada; Express y la base se conectan mediante loopback, independientemente de la dirección DHCP de la VM.
4. `ALLOW_TEST_ADMIN` debe permanecer en `0` durante el despliegue de laboratorio.
5. `ADMIN_PASSWORD_HASH` es el hash bcrypt, **no** la contraseña en texto plano. Conservar las comillas simples del valor.

## 4. Explicación de las variables

| Variable | Uso | Valor esperado en la VM |
| --- | --- | --- |
| `PORT` | Puerto HTTP interno de Express. | `5000` |
| `HOST` | Interfaz de escucha de Express. | `127.0.0.1` |
| `NODE_ENV` | Activa comportamientos específicos del entorno. | `development` mientras se verifica HTTP en red aislada; `production` solo después de configurar y comprobar HTTPS. |
| `DB_HOST` | Dirección a la que Node se conecta para acceder a PostgreSQL. | `127.0.0.1` |
| `DB_PORT` | Puerto publicado por Docker hacia el anfitrión Ubuntu. | `55432` |
| `DB_NAME` | Base de datos utilizada por Express. | `npcs` |
| `DB_USER` | Rol de PostgreSQL utilizado por la aplicación. | `npcs_app` |
| `DB_PASSWORD` | Contraseña del rol de aplicación. | Secreto propio, diferente de `POSTGRES_PASSWORD`. |
| `POSTGRES_DB` | Base que prepara el contenedor cuando el volumen es nuevo. | `npcs` |
| `POSTGRES_USER` | Rol administrador inicial del contenedor y utilizado por scripts de mantenimiento. | `npcs` |
| `POSTGRES_PASSWORD` | Contraseña del rol administrador de PostgreSQL. | Secreto propio y aleatorio. |
| `SESSION_SECRET` | Clave para firmar las cookies de sesión. | Cadena aleatoria de al menos 32 caracteres. |
| `ADMIN_EMAIL` | Correo de acceso al panel administrativo. | Correo de demostración elegido por el equipo. |
| `ADMIN_PASSWORD_HASH` | Verificador bcrypt del administrador web. | Hash generado para una contraseña distinta de las contraseñas de BD. |
| `ALLOW_TEST_ADMIN` | Permite una cuenta adicional solo para desarrollo local bajo condiciones específicas. | `0` |
| `ADMIN_TEST_EMAIL`, `ADMIN_TEST_PASSWORD_HASH` | Credenciales de esa cuenta opcional. | Vacíos. |

Las variables opcionales `ICECAT_USERNAME`, `ICECAT_API_TOKEN` e `ICECAT_CONTENT_TOKEN`, comentadas en `.env.example`, solo son necesarias si se usan funciones de búsqueda de imágenes de Icecat; **no son necesarias para arrancar la tienda**.

### Diferencia entre los dos usuarios de PostgreSQL

- **`POSTGRES_USER=npcs`**: usuario administrador inicial del contenedor, utilizado para crear o actualizar el esquema por medio de los scripts del repositorio.
- **`DB_USER=npcs_app`**: usuario de la aplicación Express. Los scripts `db:init` y `db:upgrade` crean o actualizan este rol con permisos sobre las tablas y secuencias sin otorgarle privilegios de superusuario.

El código responsable de esta separación está en `backend/database.js`, dentro de `ensureAppRole()`.

## 5. Generar secretos sin subirlos a Git

### 5.1. Contraseñas de PostgreSQL

Generar un secreto para `POSTGRES_PASSWORD` y **otro diferente** para `DB_PASSWORD`:

```bash
openssl rand -hex 24
openssl rand -hex 24
```

Copiar manualmente cada resultado en la variable correspondiente de `.env`. No incluir los resultados en capturas, commits, documentación ni mensajes de soporte.

### 5.2. Secreto de sesiones

```bash
openssl rand -hex 32
```

Copiar el valor en `SESSION_SECRET`. No utilizar el marcador de ejemplo. En modo `production`, `server.js` rechaza un secreto de menos de 32 caracteres o el valor de plantilla predeterminado.

### 5.3. Hash bcrypt de administrador

Primero instalar las dependencias en `backend`:

```bash
cd /opt/npcs/backend
npm ci
```

En **Bash** (Ubuntu Server), escribir la contraseña sin que se muestre en pantalla y generar su hash:

```bash
read -r -s -p 'Contraseña del administrador: ' ADMIN_PASS
echo
ADMIN_PASS="$ADMIN_PASS" node --input-type=module -e 'import bcrypt from "bcrypt"; console.log(await bcrypt.hash(process.env.ADMIN_PASS, 12));'
unset ADMIN_PASS
```

Copiar el resultado completo, que comienza normalmente con `$2b$12$`, dentro de `ADMIN_PASSWORD_HASH`:

```dotenv
ADMIN_EMAIL=admin@npcs.com
ADMIN_PASSWORD_HASH='$2b$12$HASH_GENERADO_AQUI'
```

El valor `'$2b$12$HASH_GENERADO_AQUI'` **no es un hash válido**, solo ilustra dónde debe pegarse el resultado real. Las comillas simples impiden tratar accidentalmente los signos `$` como interpolación al procesar archivos `.env`.

No almacenar la contraseña original en `.env`: solo se necesita para el inicio de sesión del administrador. Este método evita que la contraseña quede escrita literalmente en el historial de comandos o visible mientras se introduce; durante la ejecución se transmite temporalmente al proceso Node mediante una variable de entorno.

## 6. Verificación de configuración (sin imprimir secretos)

Desde el directorio `backend`:

```bash
cd /opt/npcs/backend
node --version
npm --version
sudo docker compose version
sudo docker compose config --quiet
npm run check
```

`docker compose config --quiet` verifica la estructura de Compose sin imprimir la configuración completa, que podría contener credenciales.

Para verificar que PostgreSQL está listo:

```bash
sudo docker compose up -d --wait
sudo docker compose ps
sudo docker compose exec -T postgres \
  sh -c 'pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
```

Los valores `DB_*` deben coincidir con la conexión real desde Express. Si la base está recién creada y vacía, el README prevé `npm run db:init` **una sola vez**. Si ya se restauró la base del ZIP, **no** usar `db:init`: seguir la guía de restauración y ejecutar `npm run db:upgrade` después de comprobar su compatibilidad.

> **Importante:** cambiar `POSTGRES_USER`, `POSTGRES_DB` o `POSTGRES_PASSWORD` en `.env` **no modifica automáticamente** las credenciales y roles de un volumen PostgreSQL que ya fue inicializado. No eliminar el volumen como solución rápida: podría contener datos que debes conservar.

## 7. Uso con systemd y Nginx

En el despliegue de la PR 6:

- **Nginx** recibe las peticiones en la interfaz y el puerto habilitados por la red autorizada.
- **Express** se mantiene en `HOST=127.0.0.1` y `PORT=5000`; Nginx reenvía allí las solicitudes.
- **PostgreSQL** escucha dentro del contenedor en el puerto `5432`. Docker lo publica como `55432` en el anfitrión Ubuntu según `compose.yaml`.
- El servicio `systemd` de Express debe ejecutar Node desde `/opt/npcs/backend` para que pueda leer `.env`.
- Después de restringir la propiedad de `.env`, el usuario de servicio debe tener permiso de lectura. Por ejemplo, para un servicio que corre como `npcs-web`:

```bash
sudo chown root:npcs-web /opt/npcs/backend/.env
sudo chmod 640 /opt/npcs/backend/.env
```

Esas instrucciones solo deben aplicarse **después de crear el usuario y grupo `npcs-web`**. El usuario que levanta Docker Compose necesitará acceso adecuado a las variables, o ejecutar Compose con `sudo`.

### Precaución con `NODE_ENV=production`

En la implementación actual de `server.js`, al establecer `NODE_ENV=production` la cookie de sesión se marca `Secure`. Por lo tanto, antes de usar ese modo, hay que configurar **HTTPS en Nginx**, verificar los encabezados de proxy y comprobar efectivamente el inicio de sesión desde el navegador.

Si aún se realizan pruebas HTTP sin TLS, solo deben ejecutarse dentro del segmento aislado autorizado; no exponer el servicio HTTP y sus credenciales a una red pública.

## 8. Protección de secretos y cambios que sí deben versionarse

El archivo `backend/.env` se encuentra excluido por los archivos `.gitignore` del repositorio. Verificarlo desde la raíz:

```bash
cd /opt/npcs
git check-ignore -v backend/.env
git status --short
```

**Sí se versiona:** este archivo `deploy/CONFIGURACION-ENTORNO.md` y, cuando corresponda, cambios necesarios en `backend/.env.example` sin secretos.

**No se versiona:** `backend/.env`, contraseñas, tokens, hashes utilizados en la VM, respaldos de base de datos, logs con información sensible ni archivos temporales.

Antes del commit, revisar la diferencia:

```bash
git diff --cached
```

## 9. Criterios de aceptación de esta parte de la PR 6

- [ ] Existe una guía reproducible de las variables de entorno usadas por Express y PostgreSQL.
- [ ] El equipo identifica correctamente las diferencias entre `DB_USER` y `POSTGRES_USER`.
- [ ] Las contraseñas y el secreto de sesión fueron sustituidos por valores propios.
- [ ] El hash del administrador funciona y no se expuso la contraseña en Git.
- [ ] `ALLOW_TEST_ADMIN=0` y las credenciales de prueba adicionales no están activadas.
- [ ] `sudo docker compose config --quiet` no muestra errores.
- [ ] `.env` aparece en `git check-ignore -v` y no se incorpora al commit.
- [ ] La configuración no depende de una dirección IP fija del laboratorio.
- [ ] La exposición intencional del puerto `55432` está restringida al entorno de prácticas autorizado.

## 10. Commit sugerido

Crear este archivo en `deploy/CONFIGURACION-ENTORNO.md` dentro de la rama `feature/despliegue-ubuntu-server`:

```bash
git switch feature/despliegue-ubuntu-server
git add deploy/CONFIGURACION-ENTORNO.md
git diff --cached
git commit -m "ops(env): documenta variables de despliegue"
git push -u origin feature/despliegue-ubuntu-server
```

Este commit documenta exclusivamente la configuración de entorno. Los archivos `deploy/systemd/npcs.service`, `deploy/nginx/npcs.conf` y la guía de restauración de PostgreSQL corresponderán a commits independientes de la misma PR 6.
