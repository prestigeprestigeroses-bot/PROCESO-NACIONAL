# Flora · Inventario y remisiones

Aplicación web para controlar salidas nacionales de flor. Consulta existencias por variedad, genera remisiones imprimibles y descuenta ramos y tallos del inventario en una sola transacción.

## Funciones incluidas

- Inventario en tiempo real alimentado desde `public.scans`.
- Agrupación por fecha, variedad, grado y cantidad de tallos por ramo.
- Filtro para los grados `BAJAS`, `BAJAS GRANEL`, `NACIONAL` y `NACIONAL GRANEL`.
- Número de ramos calculado con `COUNT(*)` y total de tallos con `SUM(tallos)`.
- Selectores de fecha y grado sincronizados entre Resumen e Inventario.
- Creación completa en un solo paso con cliente, variedades, grados, precios y observaciones.
- Lista de precios independiente por variedad y grado, con precios generales o especiales por cliente.
- Para el cliente **PRESTIGIO PERSONAL** (usuario del portal **PRESTIGE**), Nacional bonchado se calcula a COP 5.000 por ramo. En las remisiones sin pedido se aplica primero el precio específico del cliente y luego el precio general de esta lista; si ninguno existe, se usan los valores base Nacional COP 10.500, Bajas COP 12.000, Nacional granel COP 7.500, Bajas granel COP 9.500 y Eucalipto COP 700. El precio del portal no interviene en esas remisiones. Al finalizar una remisión se crea en Lista de precios cualquier entrada faltante de ese cliente y variedad. Los pedidos del portal vinculados a una remisión conservan el precio guardado en el pedido. En Lista de precios, **Editar lista** permite cambiar los importes directamente y **Aplicar a todas** asigna un valor a todas las variedades del grado seleccionado. Exportación requiere un precio configurado.
- Al vincular un pedido del portal, la remisión debe cubrir exactamente sus colores, grados y cantidades. Usa los importes guardados en cada producto del pedido, incluso cuando haya colores surtidos o Eucalipto; el resumen muestra el total original del pedido. Si cambias el pedido seleccionado, vuelve a agregar las variedades para actualizar la vista de precios.
- Validación de existencias, generación del documento y descuento de inventario en una sola transacción.
- Toda la flor queda disponible inmediatamente, incluida la recibida el mismo día.
- Cálculo automático de tallos usando la cantidad de tallos por ramo registrada en el inventario.
- Anulación con motivo obligatorio, conservación del historial y devolución automática de la flor al inventario.
- Traslado de ramos de Bajas a Exportación con responsable, motivo e historial; se descuentan de la disponibilidad sin modificar los escaneos y pueden devolverse anulando el traslado.
- Alerta flotante cuando las reservas activas del portal superan la flor física por color y grado. Muestra los ramos por ingresar y enlaza con la sección Pedidos; se actualiza cada 10 segundos y después de registrar o anular desechos. Requiere que ambos servicios usen el mismo PostgreSQL.
- Sección **Pedidos** en el menú principal: muestra los pedidos pendientes y aprobados del portal por día de recogida, cliente, color y grado completo, junto con sus observaciones cuando existan. Destaca en verde los de hoy y en rojo los de otros días; presenta los ramos y el total estimado por pedido y por día, con los tallos de eucalipto aparte. Un pedido aprobado tiene el botón **Crear remisión para este pedido**.
- En **Nueva remisión**, el campo **Pedido del portal** permite asociar un pedido aprobado. La remisión debe cubrir sus colores, grados y cantidades. Al finalizarla se marca el pedido como **DESPACHADO** y su reserva deja de descontar disponibilidad; al anularla, el pedido vuelve a **APROBADO** y su reserva vuelve a estar activa. Si Bajas granel tiene una cantidad manual activa, la remisión descuenta de esa oferta los ramos despachados por color; la anulación devuelve exactamente lo descontado. También se aplica a remisiones sin pedido vinculado. Estos cambios se guardan en la misma transacción.
- Documento A4 listo para imprimir o guardar como PDF, con firma y sello de recibido.
- Historial de remisiones y reimpresión.
- Acceso protegido por usuario y contraseña.
- Diseño adaptable para computador, tableta y celular.

## Uso local

Requiere Node.js 20 o superior.

```bash
npm install
copy .env.example .env
npm start
```

Abra `http://localhost:3000`. Sin PostgreSQL, el modo local guarda la información en `.data/flor-data.json`. Las credenciales de desarrollo predeterminadas son `administrador` / `admin123`.

## Despliegue en Railway

1. Cree un proyecto en Railway desde este repositorio.
2. Agregue un servicio **PostgreSQL** al proyecto. Railway inyectará `DATABASE_URL`.
3. En las variables del servicio web, configure obligatoriamente:

   - `APP_USER`: usuario de acceso.
   - `APP_PASSWORD`: contraseña fuerte.
   - `SESSION_SECRET`: cadena aleatoria larga.
   - `COMPANY_NAME`: nombre que aparecerá en la remisión.

4. Opcionalmente configure `COMPANY_NIT`, `COMPANY_PHONE` y `COMPANY_ADDRESS`.
5. Despliegue y genere el dominio público desde **Settings → Networking**.

La aplicación crea sus tablas de remisiones automáticamente al iniciar y utiliza transacciones/bloqueos para evitar que dos remisiones descuenten el mismo grupo de inventario al mismo tiempo. Los registros originales de `scans` se conservan: la disponibilidad se calcula como entradas escaneadas menos ramos incluidos en remisiones.
En producción inicia sin variedades de ejemplo. Use `SEED_DEMO_DATA=true` únicamente si desea cargar los datos demostrativos.

## Variables

Use [.env.example](./.env.example) como referencia. No suba el archivo `.env` al repositorio.

## Origen de los datos

El sistema consulta la tabla PostgreSQL `public.scans` y utiliza:

- `ts`: fecha del inventario.
- `variedad_nombre`: nombre de la variedad.
- `grado_cm`: clasificación; solo se aceptan BAJAS, NACIONAL y NACIONAL GRANEL.
- `tallos`: cantidad de tallos del ramo.

Cada fila válida de `scans` se interpreta como un ramo. Los datos se agrupan sin modificar ni eliminar los escaneos originales.
