# Recepción de Proveedores

App para Android que ordena la recepción de mercadería en un local. El administrador carga qué se le pidió a cada proveedor y para qué día; cuando llega la entrega, el receptor la controla desde el celular producto por producto, saca foto de la factura y la app la compara con lo pedido y lo recibido.

La hice para la empresa donde trabajo, después de [Control de Stock](https://github.com/FabriLasas/control-de-stock). Este repositorio es una copia con datos de ejemplo.

<img src="capturas/01-login.jpg" width="220" alt="Inicio de sesión">

## Cómo funciona

1. **El administrador carga la entrega:** proveedor, fecha y productos con sus cantidades. Lo puede hacer desde el teléfono o desde la versión web.
2. **El receptor la controla:** marca cada producto como recibido o con un problema (faltante, cantidad distinta, mal estado, producto equivocado). Si hay un problema puede sacar una foto.
3. **Factura:** escanea la factura con la cámara. La app lee el código QR de ARCA y el texto de la factura, empareja cada renglón con lo pedido y le muestra al receptor solo lo que no coincide para que lo confirme.
4. **Cierre:** la entrega queda cerrada bien o con diferencias, y el administrador recibe un aviso en el celular.

## Qué tiene

- **Funciona sin señal:** lo que el receptor marca se guarda en una cola en el teléfono y se sube cuando vuelve la conexión. La lista del día y las entregas abiertas quedan guardadas para seguir trabajando.
- **Notificaciones push** con Firebase Cloud Messaging, enviadas desde una Edge Function de Supabase.
- **Permisos en la base:** el receptor solo puede leer y cambiar estados a través de funciones de PostgreSQL; todo lo demás lo bloquean las reglas RLS.
- **Historial** de entregas por día, con filtros por resultado y por proveedor.
- **Notas del administrador**, reapertura de entregas y cierre desde la administración.
- **Aviso de versión nueva** de la app, con descarga del APK desde Supabase Storage.

## Tecnologías

- **App:** Angular 18 y TypeScript, con Tailwind CSS
- **Android:** Capacitor, ML Kit (escaneo de documentos y códigos) y un plugin propio en Java para leer texto
- **Base de datos:** Supabase (PostgreSQL, Auth, Storage, Edge Functions en Deno)
- **Notificaciones:** Firebase Cloud Messaging
- **Pruebas:** Vitest y PGlite (PostgreSQL en memoria)

## Estructura

```
app/                          App Angular + proyecto Android (Capacitor)
  src/app/core/               Lógica (entregas, factura, caché sin señal, cola offline, sesión)
  src/app/features/admin/     Pantallas del administrador
  src/app/features/receptor/  Pantallas del receptor
supabase/
  migrations/                 Esquema, permisos (RLS) y funciones, en orden
  functions/notificar/        Edge Function que manda las notificaciones
  tests/                      Pruebas de la base sobre PostgreSQL en memoria
build-apk.ps1                 Compila el APK en un paso
```

## Cómo correrlo

1. Crear un proyecto en Supabase y aplicar las migraciones de `supabase/migrations` en orden.
2. Copiar `app/src/environments/environment.example.ts` como `environment.ts` y completar la URL y la clave publicable del proyecto.
3. Para las notificaciones push, agregar el `google-services.json` del proyecto de Firebase en `app/android/app/` y cargar los secretos de la Edge Function (`FCM_SERVICE_ACCOUNT` y `FCM_PROYECTO`).
4. Instalar y levantar la app:

```bash
npm install
cd app
npm install
npm start
```

En el navegador solo entra el administrador; las pantallas del receptor necesitan el teléfono por la cámara y el escáner.

Para generar el APK hacen falta Android Studio y su SDK:

```powershell
.\build-apk.ps1
```

## Pruebas

```bash
npm install
npm test
```

Corren las pruebas de la lógica de la app y las de la base (permisos, funciones y avisos) sobre PostgreSQL en memoria.

## Autor

Fabrizio Lasas, estudiante de la Tecnicatura en Programación de Sistemas (UCES). [LinkedIn](https://www.linkedin.com/in/fabriziolasas)
