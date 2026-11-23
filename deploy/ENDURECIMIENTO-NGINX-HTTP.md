# Endurecimiento HTTP de Nginx para nPCs

## Alcance

Nginx publica nPCs por HTTP en una **red de laboratorio aislada y autorizada**. El sitio se abre con la dirección IPv4 de la máquina virtual. Como las contraseñas y las cookies de sesión viajan sin cifrar, utiliza cuentas y datos ficticios.

## Arquitectura

Navegador HTTP `http://<IP_DHCP_VM>` → Nginx puerto 80 → Express `127.0.0.1:5000` → PostgreSQL local puerto `55432`. El puerto `55432` expuesto mediante Docker Compose constituye la vulnerabilidad intencional **solo en la red aislada autorizada**. Mientras se use un hotspot u otra red no autorizada, restringir la publicación de Docker a `127.0.0.1:55432:5432`.

## 1. Configurar Express

Editar `/opt/npcs/backend/.env` y mantener el resto de variables y secretos reales fuera de Git:

```dotenv
NODE_ENV=development
HOST=127.0.0.1
PORT=5000
DB_HOST=127.0.0.1
DB_PORT=55432
ALLOW_TEST_ADMIN=0
```

Express marca `Secure` en la cookie cuando `NODE_ENV=production`, lo que impide que el navegador envíe la cookie en HTTP normal. Por eso el modo HTTP de demostración usa `development`. Conservar un `SESSION_SECRET` fuerte y comprobar que no está publicado en el repositorio.

Reiniciar:

```bash
sudo systemctl restart npcs
sudo systemctl status npcs --no-pager
```

## 2. Instalar Nginx

Desde la raíz del repositorio en Ubuntu, instala Nginx y habilita el sitio con la plantilla `deploy/nginx/npcs-hardened-http.conf`. Los comandos deshabilitan el sitio de bienvenida en una máquina dedicada a nPCs.

```bash
cd /opt/npcs
sudo apt update
sudo apt install nginx curl
sudo install -m 644 deploy/nginx/npcs-hardened-http.conf /etc/nginx/sites-available/npcs &&
  sudo ln -sfn /etc/nginx/sites-available/npcs /etc/nginx/sites-enabled/npcs &&
  { [ ! -L /etc/nginx/sites-enabled/default ] || sudo unlink /etc/nginx/sites-enabled/default; } &&
  sudo nginx -t &&
  sudo systemctl reload nginx
```

Si la validación falla, corrige el error indicado por Nginx y vuelve a validar antes de recargar el servicio.

## 3. Comprobar desde Ubuntu

```bash
ip -4 -br addr
curl -I http://127.0.0.1:5000
curl -I http://127.0.0.1
sudo ss -lntp '( sport = :80 or sport = :5000 or sport = :55432 )'
sudo systemctl status nginx npcs --no-pager
```

Comprueba que Nginx escucha en el puerto `80` y que Express escucha únicamente en `127.0.0.1:5000`. La escucha de PostgreSQL debe corresponder a la publicación definida en Docker Compose.

## 4. Comprobar desde Windows

En la red aislada autorizada, sustituye `IP_VM` por la IPv4 de Ubuntu y ejecuta lo siguiente desde PowerShell.

```powershell
Test-NetConnection -ComputerName "IP_VM" -Port 80
```

Abrir `http://<IP_VM>` en el navegador, probar Inicio, registro/inicio de sesión con cuentas ficticias, catálogo y factura. La red Bridged requiere DHCP y conectividad permitida por la infraestructura del laboratorio.

## 5. Controles de seguridad

- Ocultación del número de versión de Nginx (`server_tokens off`).
- Limitación de tasas y conexiones por IP.
- Tamaño máximo de cuerpo de solicitud y tiempos de espera.
- Solo métodos GET, HEAD y POST.
- Restricción de rutas ocultas.
- No confía en cabeceras de IP reenviada suministradas por clientes; `X-Forwarded-For` se reemplaza por la IP del cliente vista por Nginx.
- Express mantiene loopback y sus protecciones de aplicación.