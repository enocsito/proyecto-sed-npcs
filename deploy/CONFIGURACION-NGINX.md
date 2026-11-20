# PR 6 · Configuración de Nginx como proxy inverso para nPCs

## 1. Objetivo y alcance

Documentar la instalación y configuración de **Nginx** en una máquina virtual **Ubuntu Server 26.04.1** para publicar la aplicación **nPCs** en el puerto HTTP `80`, reenviando las solicitudes a **Express** en `127.0.0.1:5000`.

Esta configuración forma parte de la PR 6, **«Despliegue en Ubuntu Server y restauración»**, cuya rama es `feature/despliegue-ubuntu-server`. El plan de implementación original propone Ubuntu Server 24.04 LTS; el uso de 26.04.1 debe anotarse en las evidencias y validarse con el docente.

**Alcance:** red de laboratorio aislada y autorizada. Esta plantilla es una **configuración HTTP de prueba** y **no incluye HTTPS/TLS** ni debe presentarse como un despliegue listo para Internet.

## 2. Arquitectura

```text
Navegador de equipo autorizado
       |
       | HTTP :80
       v
Nginx en Ubuntu Server (escucha sin IP fija)
       |
       | HTTP local
       v
Express / Node.js (127.0.0.1:5000, servicio systemd)
       |
       | Conexión TCP local a PostgreSQL :55432
       v
PostgreSQL 18 en Docker Compose (puerto interno 5432)
```

Nginx gestiona las solicitudes web y Express conserva la lógica de la aplicación, las sesiones, los formularios y los archivos estáticos. No se necesita un frontend separado.

**Nota de seguridad del proyecto:** `backend/compose.yaml` publica deliberadamente PostgreSQL en `0.0.0.0:55432` como **segunda vulnerabilidad de laboratorio**. Nginx no oculta ese puerto ni reemplaza el aislamiento de red. Solo activar esa exposición en el segmento autorizado por el docente, nunca en una LAN institucional general ni en Internet.

## 3. Archivos incorporados a Git

```text
deploy/
├── CONFIGURACION-ENTORNO.md
├── RESTAURACION-POSTGRESQL.md
├── CONFIGURACION-NGINX.md        # Esta guía
└── nginx/
    └── npcs.conf                # Sitio Nginx versionado
```

La configuración del sitio se instala desde el archivo `deploy/nginx/npcs.conf` mediante copia a `/etc/nginx/sites-available/npcs` y un enlace en `sites-enabled`. El archivo contiene **ninguna contraseña, token ni ruta a respaldos privados**.

## 4. Requisitos previos

- La aplicación clonada desde GitHub se encuentra en `/opt/npcs`.
- El servicio Express `npcs.service` está configurado y funcionando, o el backend está iniciado para la prueba con `npm start`.
- `backend/.env` está configurado, **no versionado**, con `HOST=127.0.0.1` y `PORT=5000`.
- PostgreSQL está en ejecución mediante Docker Compose y las consultas de la aplicación funcionan.
- La interfaz de la VM tiene conectividad con el equipo autorizado, según la configuración de red aprobada.
- La máquina está destinada al proyecto nPCs; si aloja otros sitios web, no se debe reemplazar el servidor predeterminado sin analizar su configuración.

Comprobar primero el backend en Ubuntu:

```bash
sudo systemctl status npcs --no-pager
curl -sS -o /dev/null -w 'HTTP %{http_code}\n' http://127.0.0.1:5000/
```

Si `npcs.service` aún no existe, iniciar la aplicación desde `/opt/npcs/backend` con `npm start` para una prueba temporal. Un `HTTP 200` en la página principal confirma que el proxy tendrá un backend al que conectarse.

## 5. Instalar y habilitar Nginx

```bash
sudo apt update
sudo apt install -y nginx
nginx -v
sudo systemctl enable --now nginx
sudo systemctl status nginx --no-pager
```

Comprobar que no haya un servicio distinto utilizando el puerto 80:

```bash
sudo ss -ltnp | grep ':80 '
```

## 6. Instalar la configuración versionada

Ejecutar los comandos **desde la raíz del repositorio**, por ejemplo `/opt/npcs` o el clon local equivalente:

```bash
cd /opt/npcs
sudo install -m 644 deploy/nginx/npcs.conf /etc/nginx/sites-available/npcs
sudo ln -sfn /etc/nginx/sites-available/npcs /etc/nginx/sites-enabled/npcs
```

El archivo usa `server_name _` y `listen 80 default_server` por lo que **no necesita una IP estática**. Si la VM cambia de dirección al conectarse a la red aislada de la universidad, Nginx seguirá atendiendo en el puerto 80.

**Solo si se trata de una VM dedicada exclusivamente a nPCs**, retirar el enlace al sitio predeterminado para evitar dos servidores `default_server` en el mismo puerto:

```bash
sudo rm -f /etc/nginx/sites-enabled/default
```

**Importante:** si existen otros archivos con `listen 80 default_server` (o `listen [::]:80 default_server`), deben revisarse antes; la duplicidad provocará un error de Nginx.

## 7. Validar, activar y comprobar el servicio

Primero validar la sintaxis **antes** de aplicar cualquier configuración:

```bash
sudo nginx -t
```

El resultado correcto debería terminar con mensajes equivalentes a `syntax is ok` y `test is successful`.

A continuación:

```bash
sudo systemctl reload nginx
sudo systemctl enable nginx
sudo systemctl status nginx --no-pager
```

Probar localmente la cadena Nginx → Express:

```bash
curl -sS -o /dev/null -w 'HTTP %{http_code}\n' http://127.0.0.1/
curl -I http://127.0.0.1/
```

La ruta `/` debe responder normalmente con **HTTP 200**, salvo que la aplicación tenga otra respuesta esperada. Comprueba también `/signin` y `/explorar/todos` desde el navegador: la última ruta requiere que PostgreSQL esté disponible.

Verificar dónde escucha cada proceso:

```bash
sudo ss -ltnp | grep -E ':80 |:5000 '
```

Se espera que Nginx atienda el puerto 80 y que Node/Express **solo escuche en `127.0.0.1:5000`**, sin publicar directamente el backend en toda la red.

## 8. Comprobar el acceso con DHCP desde otro equipo

En Ubuntu Server:

```bash
ip -4 -br addr
ip route
```

Localiza la IPv4 que DHCP asignó a la interfaz del **segmento aislado y autorizado**. En el equipo autorizado, abre:

```text
http://<IP_DHCP_DE_LA_VM>/
```

No sustituyas `HOST=127.0.0.1` por la IP de DHCP: la comunicación externa entra a Nginx, no directamente a Express. No debes editar `npcs.conf` si la IP cambia.

La conectividad entre equipos puede requerir autorización, configuración de VirtualBox en modo puente sobre un segmento privado y reglas de firewall específicas. **No expongas el puerto 55432 a la red universitaria general**. Las reglas y puertos deben ser aprobados por el docente; el acceso desde otro equipo no se asume hasta realizar una prueba real.

## 9. Consideración sobre HTTP, HTTPS y sesiones

En `backend/server.js` de `develop`, Express configura `trust proxy` para loopback y, cuando `NODE_ENV=production`, marca las cookies de sesión con `Secure`.

- **Pruebas HTTP en un laboratorio aislado:** pueden realizarse con `NODE_ENV=development` para verificar las sesiones sin HTTPS. Mantener esta modalidad confinada al entorno controlado, con datos ficticios.
- **Despliegue en modo production:** configurar previamente **HTTPS con certificado válido o confianza de laboratorio**, hacer que Nginx termine TLS y probar login y cookies desde el navegador. **Este commit no incluye configuración TLS**; no es suficiente cambiar solo `NODE_ENV=production` mientras se usa HTTP.
- Si se añade TLS, documentar por separado el origen, la instalación y la validación del certificado; no versionar llaves privadas.

La cabecera `X-Forwarded-For` se establece usando `$remote_addr` porque se prevé **un único proxy Nginx**. No usar directamente una cabecera arbitraria enviada por el cliente para decidir permisos o límites de peticiones.

## 10. Comprobación tras reiniciar Ubuntu

```bash
sudo reboot
```

Después del reinicio:

```bash
sudo systemctl is-active nginx
sudo systemctl is-active npcs
sudo systemctl is-active docker
sudo docker compose -f /opt/npcs/backend/compose.yaml ps
curl -sS -o /dev/null -w 'HTTP %{http_code}\n' http://127.0.0.1/
```

Confirmar desde un equipo autorizado que el sitio abre después de reiniciar y que una operación dependiente de PostgreSQL funciona. El `restart: unless-stopped` de Compose permite que el contenedor se inicie tras reinicios cuando Docker está habilitado.

## 11. Diagnóstico de errores frecuentes

| Problema | Comprobación | Acción |
| --- | --- | --- |
| `502 Bad Gateway` | `sudo systemctl status npcs` y `curl http://127.0.0.1:5000/` | Iniciar/corregir Express; comprobar puerto 5000 |
| `nginx -t` falla por `duplicate default server` | `grep -R 'default_server' /etc/nginx/sites-enabled/` | Revisar sitios habilitados; quitar el enlace predeterminado **solo** si es la VM dedicada |
| `connection refused` al puerto 80 | `sudo systemctl status nginx` y `sudo ss -ltnp` | Corregir el servicio o el enlace del sitio y repetir `nginx -t` |
| Nginx responde, pero el catálogo no funciona | `sudo docker compose -f /opt/npcs/backend/compose.yaml ps` y `sudo journalctl -u npcs -n 50` | Revisar el contenedor, las credenciales y la restauración de la base de datos |
| Funciona en la VM, no desde otro equipo | `ip -4 -br addr`, segmento autorizado y firewall | Comprobar conectividad del laboratorio y modo de red aprobado; no cambiar Express a `0.0.0.0` |
| Login no mantiene la sesión en HTTP | Revisar `NODE_ENV` y los atributos de la cookie | En `production`, configurar HTTPS; no intentar resolverlo exponiendo Express |

Logs útiles:

```bash
sudo journalctl -u nginx -n 50 --no-pager
sudo journalctl -u npcs -n 50 --no-pager
sudo tail -n 50 /var/log/nginx/error.log
sudo tail -n 50 /var/log/nginx/access.log
```

## 12. Evidencias de la PR 6

Registrar resultados **reales** de las pruebas, sin marcarlas como completadas por anticipado:

| Evidencia | Resultado / fecha / captura |
| --- | --- |
| Versión de Ubuntu y Nginx | Pendiente de registrar |
| Resultado de `sudo nginx -t` | Pendiente de registrar |
| Captura de `systemctl status nginx` | Pendiente de registrar |
| Estado de Express y PostgreSQL | Pendiente de registrar |
| `curl` desde la VM al puerto 80 | Pendiente de registrar |
| Acceso desde equipo autorizado por IP DHCP | Pendiente de registrar |
| Acceso al catálogo con base restaurada | Pendiente de registrar |
| Arranque automático tras reinicio | Pendiente de registrar |
| Confirmación de red y aprobación docente | Pendiente de registrar |

## 13. Commit y Pull Request

Con ambos archivos en `deploy/`, crear el commit en `feature/despliegue-ubuntu-server`:

```bash
git switch feature/despliegue-ubuntu-server
git add deploy/nginx/npcs.conf deploy/CONFIGURACION-NGINX.md
git diff --cached
git commit -m "ops(nginx): configura proxy inverso para npcs"
git push origin feature/despliegue-ubuntu-server
```

**No incluir** `.env`, claves, contraseñas, hashes reales, llaves TLS ni archivos `.dump` en Git.

### Fuentes internas consultadas

- `backend/server.js` de `develop`: escucha en `HOST` y `PORT`, `trust proxy` en loopback y cookies `Secure` en producción.
- `backend/.env.example` de `develop`: `HOST=127.0.0.1`, `PORT=5000`, `DB_PORT=55432`.
- `backend/compose.yaml` de `develop`: PostgreSQL 18 y publicación intencional del puerto `55432`.
- `PLAN-IMPLEMENTACION.md`: arquitectura Nginx → Express → PostgreSQL y criterios de la PR 6.
- `DefinicióndelProyecto.pdf`: despliegue local, red autorizada, GitFlow y requisito de instalación reproducible en 30 minutos.
