# Publicador

Tu app personal para programar videos en **Instagram, TikTok y YouTube**, ver en un calendario qué está programado, qué está pendiente y qué ya salió, y comparar el alcance de cada red. Claude se conecta a ella y te puede mandar las publicaciones directamente.

Es gratis: usa las APIs oficiales de cada red, sin intermediarios ni suscripciones. Todo queda guardado en tu compu (carpeta `data/`).

> **Importante:** la app publica mientras está abierta. Si a la hora programada la compu está apagada, la publicación sale apenas la vuelvas a abrir. Para no olvidarte, configurá que arranque sola (ver al final).

---

## 1. Instalar (una sola vez)

1. Instalá **Node.js** (versión 20 o más nueva) desde https://nodejs.org → botón "LTS".
2. Descomprimí esta carpeta donde quieras (por ejemplo en Documentos).
3. Abrila:
   - **Windows:** doble clic en `iniciar-windows.bat`
   - **Mac:** clic derecho en `iniciar-mac.command` → Abrir
4. Se abre el navegador en **http://localhost:3000**. Dejá la ventana negra abierta: esa es la app funcionando.

La primera vez se crea un archivo `.env`. Ahí van las claves de cada red (abrilo con el Bloc de notas). Después de cambiarlo, cerrá la ventana negra y volvé a abrir la app.

---

## 2. Conectar Instagram (el más fácil, ~10 min)

Tu cuenta tiene que ser **profesional** (Creador o Empresa).

1. Entrá a https://developers.facebook.com con tu Facebook → **Mis apps → Crear app**.
2. Caso de uso: **"Administrar mensajes y contenido en Instagram"**. Tipo: Empresa. Ponele cualquier nombre.
3. En el panel de la app: **Instagram → Configuración de la API con inicio de sesión de Instagram**.
4. En **"Generar tokens de acceso"** tocá **Agregar cuenta**, iniciá sesión con tu Instagram y aceptá.
   - Si te pide ser "evaluador": en Instagram andá a *Configuración → Apps y sitios web → Invitaciones de evaluador* y aceptá.
5. Tocá **Generar token**, copiá el texto largo (empieza con `IGAA…`).
6. En la app: **Cuentas → Instagram → pegá el token → Guardar**. Listo.

El token dura 60 días y la app lo renueva sola mientras la abras al menos una vez cada ~50 días.
No hace falta publicar ni hacer revisar la app de Meta: como es para tu propia cuenta, funciona en modo desarrollo.

## 3. Conectar YouTube (~15 min)

1. Entrá a https://console.cloud.google.com → creá un proyecto nuevo.
2. **APIs y servicios → Biblioteca** → buscá **YouTube Data API v3** → Habilitar.
3. **Pantalla de consentimiento de OAuth** (o "Google Auth Platform"): tipo **Externo**, completá nombre y tu mail. En "Usuarios de prueba" agregá tu mail.
4. **Credenciales → Crear credenciales → ID de cliente de OAuth** → tipo **Aplicación web**.
   En "URI de redireccionamiento autorizados" poné exactamente:
   `http://localhost:3000/api/auth/youtube/callback`
5. Copiá el **ID de cliente** y el **Secreto** al `.env` (`YT_CLIENT_ID` y `YT_CLIENT_SECRET`). Reiniciá la app.
6. En la app: **Cuentas → YouTube → Conectar**. Google te va a avisar que la app "no está verificada": tocá *Avanzado → Ir a …* (es tu propia app).
7. Recomendado: en la pantalla de consentimiento tocá **Publicar app** (pasar a producción). Si la dejás en "Prueba", Google te desconecta cada 7 días.

**Límites de YouTube:**
- Gratis hasta **unas 6 subidas por día** (cuota de 10.000 unidades).
- Mientras Google no "audite" tu proyecto, puede dejar los videos subidos como **privados**. La auditoría es gratis: formulario *"YouTube API Services - Audit and Quota Extension"* en https://support.google.com/youtube/contact/yt_api_form. Hasta que la aprueben, podés pasar el video a Público a mano desde YouTube Studio.

## 4. Conectar TikTok (~20 min)

1. Entrá a https://developers.tiktok.com → **Manage apps → Connect an app**.
2. Agregá los productos **Login Kit** y **Content Posting API** (activá "Direct Post").
3. Permisos (scopes): `user.info.basic`, `video.publish`, `video.upload`, `video.list`.
4. TikTok **exige https** en la dirección de redirección, así que para conectar usás un túnel gratis una sola vez:
   - Instalá **cloudflared** (https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) y con la app abierta ejecutá:
     ```
     cloudflared tunnel --url http://localhost:3000
     ```
   - Te da una dirección tipo `https://algo-algo.trycloudflare.com`. Ponela en el `.env` como `BASE_URL=` y reiniciá la app.
   - En TikTok registrá como Redirect URI: `https://algo-algo.trycloudflare.com/api/auth/tiktok/callback`
5. Copiá **Client key** y **Client secret** al `.env`. Reiniciá la app.
6. En TikTok Developers usá el modo **Sandbox** y agregá tu cuenta de TikTok como "Target user".
7. Abrí la app **desde la dirección del túnel** → Cuentas → TikTok → Conectar.
8. Una vez conectado, volvé a poner `BASE_URL=http://localhost:3000` y cerrá el túnel. La conexión dura un año.

**Límite de TikTok:** mientras TikTok no audite tu app, los videos publicados directo salen como **"Solo yo"** (privados). Dos opciones:
- `TIKTOK_MODE=inbox` en el `.env`: el video te llega a la **bandeja de TikTok** y lo publicás con un toque desde el celular (público, con tu música, etc.).
- Pedir la auditoría (gratis) en el panel de TikTok Developers para que salgan públicos directamente.

---

## 5. Conectar con Claude

La app trae un **conector** (`mcp-server.js`) que le da a Claude estas herramientas: crear publicación, listar publicaciones, reprogramar, publicar ahora, borrar, ver análisis y ver cuentas.

**Claude Desktop (la app de escritorio):**
1. Claude → Configuración → **Desarrollador → Editar configuración**.
2. En el archivo `claude_desktop_config.json` poné (cambiando la ruta por la de tu carpeta):
   ```json
   {
     "mcpServers": {
       "publicador": {
         "command": "node",
         "args": ["C:\\Users\\TU_USUARIO\\Documents\\publicador\\mcp-server.js"]
       }
     }
   }
   ```
   En Mac la ruta sería algo como `/Users/tu_usuario/Documents/publicador/mcp-server.js`.
3. Cerrá y volvé a abrir Claude Desktop.

**Claude Code (terminal):**
```
claude mcp add publicador -- node /ruta/a/publicador/mcp-server.js
```

Después le podés decir a Claude, por ejemplo:
- *"Programá el video C:\Videos\luffy.mp4 para mañana a las 18 en Instagram, TikTok y YouTube con este texto: …"*
- *"Guardá este video como pendiente, después le pongo fecha."*
- *"¿Qué tengo programado esta semana? ¿Hay alguna con error?"*
- *"Pasá la de Zoro al jueves a las 20."*
- *"¿Qué red me está dando más alcance este mes? Actualizá las métricas primero."*

> La app tiene que estar abierta para que Claude pueda mandarle publicaciones.
> Claude en la web o en el celular no puede llegar a una app que corre en tu compu; usá Claude Desktop o Claude Code.

---

## 6. Usar la app

- **Calendario:** grilla mensual con cada publicación, a qué redes va y su estado. A la derecha, las pendientes sin fecha.
- **Publicaciones:** lista filtrable: Programadas, Pendientes, Publicadas, Con error. Tocá una para ver el video, cambiarle la fecha, publicarla ya, reintentar o borrarla.
- **Análisis:** alcance, vistas, interacciones y engagement por red, cuál rinde más y el ranking de publicaciones. Las métricas se actualizan solas cada 6 horas o con el botón.
- **Cuentas:** conectar y desconectar cada red.

Estados:
| Estado | Qué significa |
|---|---|
| Pendiente | Está cargada pero sin fecha. |
| Programada | Tiene fecha y espera su hora. |
| Publicando | Se está subiendo ahora. |
| Publicada | Salió en todas las redes elegidas. |
| Parcial / Error | Falló en alguna red. Abrila para ver el motivo y tocá **Reintentar**. |

Formatos: videos verticales MP4 (Reels/Shorts/TikTok) funcionan en las tres redes. Las fotos solo se publican en Instagram y requieren que la app sea accesible por https (BASE_URL con túnel).

## 6b. Biblioteca (videos y portadas en calidad original)

En la pestaña **Biblioteca** están todos tus videos e imágenes. La app los guarda **tal cual, sin recomprimir**. Tres formas de cargarlos:
- **Arrastrarlos** a la pestaña Biblioteca, o tocar **+ Agregar archivos**.
- **Guardarlos en la carpeta `biblioteca-entrada`** (dentro de la carpeta del Publicador): se importan solos en unos segundos.
- **Pedírselo a Claude:** *"Subí a la biblioteca los videos de C:\\Users\\Bautista\\Videos\\semana1"*.

Desde la Biblioteca podés **programar uno** (botón Programar) o **varios a la vez** (marcalos y tocá *Programar seleccionados*). Al crear una publicación también podés tocar **📚 Elegir de la biblioteca**.

**Carpetas:** a la izquierda de la Biblioteca podés crear carpetas (por ejemplo "29-11", "One Piece", "Pokémon"), renombrarlas, borrarlas (los archivos no se borran) y mover archivos arrastrándolos o con *Mover a…*. Lo que subas estando dentro de una carpeta queda ahí. En la carpeta `biblioteca-entrada`, si guardás algo dentro de una subcarpeta (por ejemplo `biblioteca-entrada\Pokémon\video.mp4`), entra a la carpeta de la biblioteca con ese nombre. Claude también puede crear carpetas, ordenar archivos y programar una carpeta entera.

Las **imágenes** sirven como **portada para YouTube** (requiere canal verificado con teléfono). Instagram y TikTok no aceptan portadas en imagen por su API: ahí se usa un cuadro del video.

## 7. Usarla como aplicación de escritorio

Hacé doble clic en **`crear-acceso-directo`** (una sola vez). Crea el ícono **Publicador** en el escritorio y en el menú Inicio, y te pregunta si querés que arranque sola con Windows.

- Al abrir el ícono, Publicador se abre en **su propia ventana** (sin pestañas ni barra del navegador) y la parte que publica queda funcionando **oculta en segundo plano**: no hay ventana negra.
- **Si cerrás la ventana, sigue publicando a horario.** Para apagarla del todo, usá el botón de encendido (⏻) arriba a la derecha.
- Si Claude necesita la app y está apagada, la arranca solo en segundo plano.
- Si algo falla al abrir, usá **`iniciar-windows`**, que muestra la ventana negra con el error. El registro también queda en `data\app.log`.

## 8. Que arranque sola al prender la compu

Lo más fácil: respondé **S** cuando `crear-acceso-directo` te lo pregunte. Si no:

- **Windows:** apretá `Win + R`, escribí `shell:startup`, Enter. Copiá ahí un acceso directo a `iniciar-windows.bat`.
- **Mac:** Configuración del Sistema → General → **Ítems de inicio** → agregá `iniciar-mac.command`.

## Copia de seguridad

Todo vive en la carpeta `data/` (`db.json` con publicaciones y conexiones, `media/` con los videos). Copiala para respaldar. No la compartas: tiene tus accesos a las redes.


## 9. Publicador en la nube (para publicar con la compu apagada)

1. Creá un servidor gratis en **Oracle Cloud Always Free** (Ubuntu 24.04) y abrí los puertos 80 y 443 en su "Security List".
2. Conectate al servidor y ejecutá:
   ```
   curl -fsSL https://bautista1997.github.io/instalar-publicador.sh | sudo bash
   ```
   Al terminar te muestra la **dirección** (`https://…sslip.io`) y la **contraseña**. Guardalas.
3. En el Publicador de tu compu: **Cuentas → Mudar a la nube**, poné la dirección y la contraseña, y tocá **Mudar ahora**. Copia videos, biblioteca, carpetas, publicaciones programadas, cuentas conectadas y claves. Desde que empieza, la compu deja de publicar (para que nada salga dos veces).
4. Entrá a la dirección de la nube (desde la compu o el celular) → **Cuentas → Conectar Claude con esta nube** y copiá esa configuración en Claude Desktop.

Para actualizar la app en la nube más adelante, volvé a ejecutar el mismo comando del paso 2: no toca tus datos ni tu contraseña.
