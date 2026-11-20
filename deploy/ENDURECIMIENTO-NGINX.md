# PR 6 · Endurecimiento de Nginx (nPCs)

## Objetivo

Disponer de una configuración de proxy inverso **con HTTPS** en la VM del laboratorio de seguridad. Las dos vulnerabilidades **intencionales** de nPCs siguen siendo la inyección SQL en la ruta `/search` (código) y la publicación de PostgreSQL en TCP `55432` (servidor). No se puede garantizar que no haya otras vulnerabilidades sin pruebas adicionales.

## Arquitectura y alcance

- Red de laboratorio **aislada y autorizada por el docente**, con datos ficticios.
- Nginx recibe HTTPS `443/tcp` y redirige HTTP `80/tcp` a HTTPS.
- Express escucha **solo** en `127.0.0.1:5000`; Nginx es el único proxy y establece los encabezados de IP y protocolo.
- PostgreSQL 18 corre con Docker Compose y publica **deliberadamente** `55432:5432` para la demostración aprobada. Nginx no debe intervenir en ese puerto.
- La VM obtiene IP mediante DHCP, sin fijarla en Ubuntu: se usa el nombre `npcs.test`, que debe resolverse a la IP actual mediante DNS interno o una entrada temporal `hosts` en cada equipo autorizado. Para probar HTTPS el certificado debe ser válido para **ese nombre** y estar confiado por el navegador cliente.

## Archivos del PR

- `deploy/nginx/npcs.conf`: configuración anterior, **solo HTTP**, útil únicamente para pruebas locales aisladas; no se debe presentar como completamente endurecida.
- `deploy/nginx/npcs-hardened-https.conf`: plantilla reforzada para el ensayo de HTTPS y uso de cookies `Secure`.
- `deploy/ENDURECIMIENTO-NGINX.md`: estas instrucciones.

## Controles en la configuración propuesta

1. TLS 1.2/1.3, tickets de sesión deshabilitados y redirección 80 → 443.
2. Versión de Nginx oculta mediante `server_tokens off` (no sustituye actualizaciones).
3. Rechazo de métodos distintos de GET, HEAD y POST, y de rutas con componentes ocultos.
4. Límites de cuerpos de solicitud, tiempos, frecuencia de solicitudes y conexiones por IP. Revisar los límites en pruebas con varias computadoras porque NAT podría hacer que varios usuarios compartan IP.
5. Protección contra la falsificación de `X-Forwarded-For` al forzar la IP real observada por Nginx. El backend usa `app.set('trust proxy','loopback')`.
6. Encabezado Host fijo y rechazo de otros nombres, para que los cambios de IP del DHCP no modifiquen la configuración HTTP de la aplicación.
7. Registro de accesos y errores. La aplicación ya emite `Content-Security-Policy`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy` y otras cabeceras: no duplicarlas sin revisar el efecto en los navegadores.

## Prerrequisitos de HTTPS

**Antes** de habilitar esta plantilla:

- Obtener del administrador del laboratorio un nombre DNS interno, por ejemplo `npcs.test` (nombre de ejemplo) y un certificado TLS cuyo `Subject Alternative Name` incluya ese nombre, firmado por una CA que los navegadores de los equipos de prueba confíen. Una CA institucional o de laboratorio es preferible a aceptar avisos de certificados no confiables. No registrar una IP fija en el certificado: la VM cambia de IP por DHCP.
- Si no se dispone de DNS, el instructor puede autorizar una entrada temporal en `hosts` para `npcs.test` que apunte a la IP DHCP vigente; actualizarla cuando cambie la IP. Esto **no** hace fija la IP del servidor.
- Colocar certificado y clave privada en `/etc/nginx/tls/npcs.crt` y `/etc/nginx/tls/npcs.key` (respectivamente), con acceso restringido para la clave privada y sin subirla a GitHub.
- Sustituir todas las apariciones de `npcs.test` en la plantilla si se acordó otro nombre.
- Poner `NODE_ENV=production`, `HOST=127.0.0.1` y `PORT=5000` en `/opt/npcs/backend/.env`, con `SESSION_SECRET` aleatorio de 32 caracteres o más. Reiniciar `npcs.service` y probar inicio de sesión HTTPS; en producción las cookies tienen `Secure`.

**No confundir cifrado con autenticación:** un certificado autofirmado que el navegador no confía no cumple el objetivo de impedir suplantación; no indicar a usuarios que ignoren permanentemente advertencias de TLS.

## Instalación

En la VM, tras instalar el certificado válido y copiar los archivos al clon del repositorio:

```bash
cd /opt/npcs
sudo install -m 644 deploy/nginx/npcs-hardened-https.conf /etc/nginx/sites-available/npcs
sudo ln -sfn /etc/nginx/sites-available/npcs /etc/nginx/sites-enabled/npcs
# Solo si esta VM está dedicada exclusivamente a nPCs:
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t
sudo systemctl reload nginx
sudo systemctl restart npcs
```

Si `nginx -t` falla, **no** reiniciar Nginx: revisar primero certificados, rutas, permisos y sintaxis. En una instalación anterior, copiar y conservar el `.conf` funcional antes de reemplazarlo para poder revertir.

## Validaciones

```bash
# El backend debe seguir limitado a loopback:
sudo ss -ltnp | grep -E ':80 |:443 |:5000 |:55432 '

# Verificar proxy local: Nginx responde al host aprobado.
curl -I http://127.0.0.1/                 # 308 hacia HTTPS
curl -k --resolve npcs.test:443:127.0.0.1 https://npcs.test/  # sólo diagnóstico local de conectividad

# Verificar con CA del laboratorio instalada en el cliente (SIN -k):
curl -I https://npcs.test/

# Confirmar servicio y estado tras reiniciar:
sudo nginx -t
sudo systemctl is-active nginx npcs docker
sudo docker compose -f /opt/npcs/backend/compose.yaml ps
```

`curl -k` sirve **exclusivamente** para diagnosticar conectividad TLS, pero no confirma la identidad del servidor: la prueba final debe funcionar sin `-k` y sin ignorar advertencias del navegador.

## Criterios de evaluación de puertos

| Puerto | Expectativa | Motivo |
|---|---|---|
| 80/tcp | Abierto en red de laboratorio, solo redirección 308 | Entrada de navegadores HTTP |
| 443/tcp | Abierto en red de laboratorio | Nginx HTTPS |
| 5000/tcp | Solo `127.0.0.1` | Express, no expuesto externamente |
| 55432/tcp | Expuesto intencionalmente **solo en el segmento aislado** | Vulnerabilidad de servidor documentada |
| 22/tcp | Solo administración autorizada o cerrado | SSH, sin exposición general |
| Otros | No publicar sin justificar | Reducir superficie de ataque |

Docker publica `55432` fuera del control normal de algunas reglas UFW: el aislamiento debe existir **a nivel de red** y revisarse con el docente, no asumir que `ufw deny 55432` será suficiente.

## Pruebas finales (evidencia real)

- [ ] `sudo nginx -t` exitoso.
- [ ] HTTPS con certificado **válido y confiable**, navegador sin advertencias.
- [ ] Cookie del login con `Secure`, `HttpOnly` y `SameSite=Lax`.
- [ ] Petición `PUT`/`DELETE` al sitio rechazada con `405`.
- [ ] Solicitudes grandes y excesivas rechazadas sin afectar la compra normal.
- [ ] `5000` no accesible desde otra computadora.
- [ ] `55432` accesible únicamente desde el segmento de prácticas autorizado.
- [ ] Solo los servicios documentados están expuestos; revisión de firewall/IPv6 y servicios de SSH.
- [ ] Después de reiniciar, Nginx, Express y PostgreSQL funcionan y puede completarse una factura.

**No marcar casillas sin evidencia.** Durante la PR 6 documentar las capturas y comandos reales; durante la etapa ofensiva del curso comprobar únicamente los objetivos y horarios autorizados.

## Commit recomendado

```bash
git switch feature/despliegue-ubuntu-server
git add deploy/nginx/npcs-hardened-https.conf deploy/ENDURECIMIENTO-NGINX.md
git diff --cached
git commit -m "ops(nginx): endurece proxy con tls y limites de solicitudes"
git push origin feature/despliegue-ubuntu-server
```
