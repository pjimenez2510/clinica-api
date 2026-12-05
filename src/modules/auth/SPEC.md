# SPEC — Módulo `auth`

**Estado:** borrador para revisión · **Fecha:** 12 de agosto de 2026
**Fase:** 0/1 — Cimientos y núcleo operativo · **Formato:** EARS, según ADR-010

Quién entra, quién es y qué puede hacer. El módulo existía desde Fase 0 con su
mitad de **sesión** construida y probada; lo que este `SPEC.md` añade es la
mitad de **administración**, que nunca se escribió y sin la cual un permiso
nuevo no puede concederse desde la aplicación (D-012).

> **Cómo se lee.** `CUANDO` = disparador · `MIENTRAS` = estado que dura ·
> `SI … ENTONCES` = comportamiento no deseado · `DONDE` = opcional · sin palabra
> clave = siempre activo. `DEBERÁ` es obligación; no existe «debería».

---

## Alcance

Este módulo **posee** la cuenta de usuario, la sesión (contraseña, segundo
factor, tokens), el **rol** y la **concesión de rol por sede**, y el catálogo de
permisos que el código comprueba.

**Fuera de alcance:** el **profesional** —cédula, ACESS, especialidades,
horarios— es de `staff`, aunque su cédula y su registro vivan hoy en la fila de
`app_user` por no duplicarlos (ver notas de esquema de `staff`). La cuenta y el
profesional son cosas distintas: hay cuentas sin perfil clínico (recepción,
caja) y la habilitación para firmar no es un permiso del sistema, es una
credencial del MSP.

**Depende de:** nada. Es la base sobre la que se apoya el resto.

## Vocabulario

| Término              | Significado exacto en este módulo                                                         |
| -------------------- | ----------------------------------------------------------------------------------------- |
| **Cuenta**           | `app_user`: quién inicia sesión. Puede tener o no perfil de profesional                   |
| **Rol**              | Nombre de un conjunto de permisos. Es **dato**: la clínica crea los suyos                 |
| **Rol del sistema**  | `is_system = true`: lo define el código y llega con la instalación. Editable, no borrable |
| **Permiso**          | Código que una ruta exige. Es **código**: inventarlo en una fila no protegería nada       |
| **Concesión**        | `user_role_grant`: este usuario tiene este rol, opcionalmente **en esta sede**            |
| **Alcance por sede** | `site_id` de la concesión. `NULL` = todas las sedes                                       |

---

## Entregas priorizadas

### A1 — Sesión _(P1, ya construida en Fase 0)_

Inicio de sesión con Argon2id, segundo factor TOTP, rotación de refresco con
detección de reutilización, bloqueo por intentos y cierre de sesión.

**Cubre:** AU-001 a AU-012, AU-039 a AU-041, AU-043, AU-044, AU-046.

**Solo servidor:** AU-001, AU-003, AU-012, AU-039, AU-041, AU-043. Cómo se hashea una
contraseña no se ve; el bloqueo por intentos responde a la pantalla lo MISMO
que una contraseña incorrecta —eso es AU-002, y contarlo aparte lo delataría—;
«por petición y no dentro del token» es una propiedad del servidor que un
navegador no puede observar. La gracia de AU-039 es **transparente** para la
interfaz por diseño: el cliente reintenta con la cookie que tenga y la sesión
sigue, así que lo único que una pantalla puede enseñar es que no pasó nada.
AU-041 es el orden de dos transacciones de la base, y un inicio de sesión que
pierde esa carrera responde lo mismo que una contraseña incorrecta (AU-002). AU-043
es la hora a la que el servidor fija la caducidad: un recorrido no controla
el reloj de la API, así que se prueba contra PostgreSQL con el reloj de la
aplicación controlado; la pantalla de esa caducidad es la de AU-040.

**Solo interfaz:** AU-044. Los 15 minutos del diálogo, limpiar la pantalla y
el aviso los cuenta y los hace el navegador: el servidor ya cortó la sesión en
AU-040 y AU-046 y no tiene nada más que observar.

### A2 — Administración de cuentas, roles y permisos _(P1)_

Un administrador da de alta a una persona, le asigna roles —con su sede— y
ajusta qué permisos lleva cada rol, sin desplegar código.

**Por qué es P1:** D-012 dejó la mitad del problema resuelto —un permiso nuevo
llega al administrador— pero moverlo a otro rol, o dar de alta a la recepcionista
que entra el lunes, sigue exigiendo tocar la base de datos a mano.
**Prueba independiente:** crear una cuenta, concederle un rol en una sede, y
comprobar que sus permisos efectivos cambian **sin reiniciar** y que la
concesión aparece en la bitácora.
**Cubre:** AU-020 a AU-034, AU-038, AU-042, AU-045, AU-047, AU-053.

**Solo servidor:** AU-025, AU-026, AU-027, AU-038, AU-042 y AU-053. Los dos primeros son
bitácora y el plazo de caducidad definido en un único sitio; AU-027 es un
índice único parcial. La pantalla no puede enseñar ninguno: por AU-028, un
enlace caducado, gastado o inventado responden lo mismo. AU-038 es alcance por
sede sobre una escritura, y quien escala privilegios no usa la pantalla.
AU-042 ocurre al desplegar, no desde una pantalla.

### A3 — Primera credencial por correo _(P1, 13-08-2026)_

Dar de alta a alguien funciona por fin **de extremo a extremo**: la persona
recibe un enlace de un solo uso en su correo institucional, elige su propia
contraseña y entra. El administrador nunca la conoce.

**Por qué es P1:** hasta esta entrega, `POST /auth/users` creaba una cuenta que
no podía iniciar sesión y no había ningún camino en software para que lo
hiciera. La cuenta existía, admitía roles, y era inútil.
**Prueba independiente:** crear una cuenta, abrir el enlace del correo, fijar
una contraseña y entrar con ella; y comprobar que el enlace ya no sirve una
segunda vez.
**Cubre:** AU-021, AU-026 a AU-029.

**Solo servidor:** AU-026, AU-027. Ver A2.

### A4 — Recuperar el segundo factor _(P1, 13-08-2026)_

Quien pierde el teléfono vuelve a entrar: con sus códigos de respaldo si los
guardó, y si no, pidiéndole a alguien con permiso explícito que le retire el
segundo factor para volver a matricularlo.

**Por qué es P1:** hoy no hay ninguna de las dos salidas más que un administrador
tocando la base a mano, y eso sobre un sistema que un médico usa para firmar es
una interrupción asistencial, no una incidencia de soporte.
**Prueba independiente:** reiniciar el segundo factor de una cuenta desde otra
que tenga el permiso, comprobar que la primera puede volver a matricularlo, que
sus sesiones se cerraron, y que el reinicio aparece en la bitácora con autor y
sujeto. Y, para AU-037: cambiar el propio segundo factor presentando un código
del actual, comprobar que el lote de respaldo se renueva, que las sesiones
**siguen abiertas**, y que dejar el cambio a medias deja el factor viejo
funcionando.
**Cubre:** AU-035, AU-036, AU-037.

**Solo servidor:** AU-036. Cerrar las sesiones de OTRA persona no se observa
desde la pantalla de quien reinicia; se comprueba contra la base.

### A5 — Administrar sin quitar y volver a poner _(P1, 06-10-2026)_

Las filas AD-1, AD-2, AD-8 y AD-10 del inventario de D-126 y D-127: lo que
tiene efecto pide una confirmación, y lo mal tecleado se corrige en el sitio.

**Prueba independiente:** como administrador, desactivar una cuenta y ver la
confirmación que dice que se cierran sus sesiones; retirar un rol y confirmar;
cambiar la sede de un rol concedido desde su fila; corregir el correo de una
cuenta que aún no entró y comprobar que la invitación viva se anuló y salió
otra al correo nuevo, y que el de una cuenta que ya entró no se cambia; y leer
en la bitácora el correo anterior.
**Cubre:** AU-048 a AU-052, AU-068, AU-074, AU-075.

**Solo interfaz:** AU-048, AU-049. **Solo servidor:** AU-052 (la bitácora no
tiene pantalla todavía).

### A6 — El canal de avisos en vivo _(P1, 08-10-2026)_

D-187, aceptada por el autor: las pantallas se enteran solas de lo que cambió,
en vez de preguntar cada minuto. Este paso abre el canal y lo protege como a
cualquier otra ruta; lo que viaja por él lo decide cada módulo (el primero,
los valores críticos de `orders`, ORD-164 a ORD-166).

**Prueba independiente:** con una sesión real del médico de la sede A, abrir
`GET /events` y registrar un valor crítico en la sede A: llega el aviso, con
su tipo y su sede y nada más; registrar otro en la sede B: no llega; cerrar la
sesión: el canal se corta en el latido siguiente.
**Cubre:** AU-054 a AU-058.

**Solo servidor:** AU-054 a AU-058. La pantalla que lo usa es la de ORD-165.

### A7 — Los avisos del asistente _(P1, 11-10-2026)_

`PLAN-ASISTENTE-IA.md` §4 y §7 A2: el asistente trabaja en segundo plano y
avisa a quien lo pidió cuando su borrador o su propuesta están listos. Este
paso declara los dos avisos; quién los publica llega con el asistente.

**Prueba independiente:** con el canal abierto por dos médicos de la misma
sede y por recepción, publicar «borrador listo» dirigido al primero: llega
sólo a él, con su tipo y su sede; sin destinatarios, no llega a nadie.
**Cubre:** AU-060.

**Solo servidor:** AU-060. La pantalla que lo escucha llega con el asistente.

### A8 — Ninguna respuesta en caché _(P1, 12-10-2026)_

Hallazgo de `fix/asistente-no-store-borrador`: el asistente pedía `no-store`
ruta por ruta y la nota, la historia o el token de acceso no. La política pasa
a ser común y cerrada por defecto, como el permiso (REQ-118).

**Prueba independiente:** con una sesión real, `GET /encounters/:id/notes`,
`GET /patients/:id/history` y `POST /auth/login` responden `Cache-Control:
no-store`; `GET /public/tariff` y `GET /events` responden `Cache-Control:
no-cache`.
**Cubre:** AU-061.

**Solo servidor:** AU-061.

### A9 — La API no se atasca _(P1, 23-11-2026)_

Auditoría de arquitectura del 22-11-2026 (A3, A4, A6, M10; anexos BT-01 a
BT-04, BT-13, BB-02, BC-06, BC-12) y ADR-016: ninguna consulta tenía tope en
la base, el pool era el de 10 por defecto, el corte de 15 s de la petición no
cortaba el trabajo y el límite de intentos vivía en la memoria de cada proceso.

**Prueba independiente:** contra PostgreSQL real, una sentencia que pasa su
tope se corta en la base y la API responde `503 DATABASE_BUSY` con
`Retry-After`; un bloqueo tomado por otra transacción da lo mismo; una
emisión que espera al punto de emisión más de su tope no deja factura; dos
procesos que comparten Redis suman sus intentos de entrar.
**Cubre:** AU-062 a AU-067.

**Solo servidor:** AU-062 a AU-067. Lo que cambia en pantalla es que la caja
y el asistente reciben «inténtelo de nuevo» en vez de «el sistema falló».

### A10 — El filtro por sede en un solo sitio _(P1, 24-11-2026)_

Auditoría de arquitectura del 22-11-2026 (M1; anexos BT-09, BA-6, BA-12,
BB-07) y D-361 §8: el filtro por sede estaba copiado en dieciséis
repositorios, algunos adaptadores ignoraban el `siteId` que recibían y
ninguna prueba comprobaba, ruta por ruta, que una sede no ve lo de otra.

**Prueba independiente:** contra PostgreSQL real, con dos sedes con datos en
cada una y una cuenta con permiso sólo en una, cada ruta `GET` registrada
por NestJS que devuelve una lista se llama y en ninguna respuesta aparece un
identificador de la otra sede; quitar el filtro de una de ellas pone la
prueba en rojo.
**Cubre:** AU-069 a AU-071.

**Solo servidor:** AU-069 a AU-071. Nada cambia en pantalla.

### A11 — Una ruta de objeto o una escritura con el id de otra sede _(P1, 24-11-2026)_

Seguimiento de A10 (OWASP API1:2023, BOLA): AU-070 recorre las listas, pero
no las rutas que reciben el id de una fila ni las escrituras, y no tenía
datos de facturación, caja, documentos, avisos ni privacidad.

**Prueba independiente:** contra PostgreSQL real, con dos sedes con datos en
cada una, cada ruta registrada por NestJS que recibe el id de un objeto se
llama con el id de una fila de la otra sede desde una cuenta con permiso sólo
en una: responde 403 o 404 y la base no cambia; la cuenta de toda la clínica,
con el mismo id, llega al objeto. Una tercera cuenta lee en las dos sedes y
escribe sólo en una.
**Cubre:** AU-072, AU-073.

**Solo servidor:** AU-072, AU-073. Nada cambia en pantalla.

### A12 — Quien administra una sede no obra sobre otra (D-375) _(P1, 25-11-2026)_

La prueba de objetos de dos sedes (A11) dejó rutas `global` a propósito con
las que quien tiene `user:manage` en una sede desactivaba cuentas de otra o
cambiaba los permisos de un rol que se tiene en otra. D-375 §2 y §4,
aprobadas por el autor el 25-11-2026.

**Prueba independiente:** contra PostgreSQL real, una cuenta con todos los
permisos sólo en Norte no desactiva, reactiva, edita ni reinvita una cuenta
con concesiones en Sur, ni crea, edita, borra o cambia los permisos de un
rol, y la base no cambia; la de toda la clínica sí. La lista de cuentas que
pide Norte no trae a la que sólo tiene concesiones en Sur, y la de toda la
clínica sí.
**Cubre:** AU-076, AU-077.

**Solo servidor:** ninguno. En pantalla, quien administra sólo algunas sedes
no ve lo que no alcanza y no se le ofrece lo que no puede hacer.

### A13 — El personal compartido y la cuenta que se queda sin roles (D-378) _(P1, 25-11-2026)_

Lo que la entrega de D-375 dejó al autor, aprobado el 25-11-2026 como D-378
§1, §2, §4 y §5.

**Prueba independiente:** contra PostgreSQL real, con una cuenta de permisos
repartidos: quitar el último rol de una cuenta la deja desactivada y sin
sesiones; el administrador de Norte quita el rol de Norte a quien también
tiene uno en Sur, y el de Sur sigue intacto, pero no le da uno nuevo en Norte
ni le quita el de Sur; reiniciar el segundo factor de una cuenta de Sur desde
Norte y editar el nombre de una cuenta cuya ficha atiende en Sur se rechazan
sin cambiar nada, y la de toda la clínica lo hace.
**Cubre:** AU-078, AU-079, AU-080, AU-081.

**Solo servidor:** AU-080. En pantalla, el diálogo que quita el último rol
avisa de que la cuenta queda desactivada, quien administra sólo una sede de
una cuenta compartida puede quitar los roles de su sede y no otros, y los
datos de una cuenta cuya ficha atiende fuera de su alcance no se ofrecen.

### A14 — La ficha que atiende en otra sede y el nombre de la sede de un rol (D-380) _(P1, 25-11-2026)_

Lo que la entrega de D-378 dejó al autor, aprobado el 25-11-2026 como D-380 §1
y §3.

**Prueba independiente:** contra PostgreSQL real, una cuenta con `user:manage`
y `user:reset-mfa` sólo en Norte no desactiva, no reinvita ni reinicia el
segundo factor de una cuenta con roles sólo en Norte cuya ficha profesional
atiende también en Sur, ni le quita su único rol, y la base no cambia; la de toda la clínica sí. Los
roles de una cuenta traen el nombre de su sede aunque quien los lee no lea esa
sede.
**Cubre:** AU-082, AU-083.

**Solo servidor:** ninguno. En pantalla, a quien administra sólo Norte no se le
ofrece desactivar, reenviar la invitación ni reiniciar el segundo factor de esa
cuenta, y el rol de Sur se lee «… · Sede Sur», no «Sede no listada».

### A15 — Reactivar a quien atiende en otra sede (D-381) _(P1, 26-11-2026)_

Lo que la entrega de D-380 dejó al autor, aprobado el 26-11-2026 como D-381 §1.

**Prueba independiente:** contra PostgreSQL real, una cuenta con `user:manage`
sólo en Norte no reactiva una cuenta desactivada con roles sólo en Norte cuya
ficha profesional atiende también en Sur, y la cuenta sigue desactivada; la de
toda la clínica sí, y Norte sí reactiva la de ficha sólo en Norte.
**Cubre:** AU-084.

**Solo servidor:** ninguno. En pantalla, a quien administra sólo Norte no se le
ofrece «Reactivar» en esa cuenta, y se le dice por qué sin decir dónde atiende.

### A16 — La latencia se mide (auditoría A6) _(P1, 30-11-2026)_

Auditoría de arquitectura del 22-11-2026 (A6; anexos BT-03 y BT-04): no había
medición de latencia por ruta ni de la ocupación del pool, así que no se podía
fijar ni vigilar un objetivo (SLO) ni ver qué empeora con los datos. Lo de las
consultas lentas en el log ya estaba (AU-066).

**Prueba independiente:** contra PostgreSQL real, tras pedir una ficha de
paciente por su id, `GET /api/v1/metrics` con su credencial devuelve el
histograma con la ruta como plantilla (`/api/v1/patients/:id`) y sin el id, la
ruta inexistente como `unmatched`, y el pool de la API; sin la credencial
responde 401, y sin `METRICS_TOKEN` configurado, 404. Una base que no carga
`pg_stat_statements` al arrancar aplica igual la migración que crea la extensión.
**Cubre:** AU-085 a AU-088.

**Solo servidor:** AU-085 a AU-088. Nada cambia en pantalla.

### A17 — Los secretos de la instalación, leídos de archivo (auditoría M11) _(P1, 30-11-2026)_

Auditoría de arquitectura del 22-11-2026 (M11; anexo BC-11): la clave privada
de las sesiones y la que cifra el segundo factor llegaban por variable de
entorno, en contra de ADR-004 §Custodia regla 1. Quien lea `docker inspect`, un
volcado de caída o un reporte de error se lleva la firma de cualquier sesión o
los secretos TOTP de todas las cuentas. La frase del certificado del SRI ya iba
por archivo (SRI-024).

**Prueba independiente:** la API arranca su `AppModule` contra PostgreSQL real
con la clave privada, la de MFA y las demás leídas de archivos `*_FILE`, firma
un token y lo verifica, y ninguno de esos valores queda en `process.env`; con
`NODE_ENV=production` y la clave en línea no arranca, y con la misma clave por
archivo sí.
**Cubre:** AU-089 a AU-092.

**Solo servidor:** AU-089 a AU-092. Nada cambia en pantalla.

### A18 — Ninguna petición propia en rojo al caducar el token (D-420 §2 A) _(P2, 03-12-2026)_

Con cada caducidad del token de acceso (15 min) el inspector se llenaba de rojo
sin que se perdiera nada (`investigacion/escucha-de-raiz.md` §2.2): el canal de
avisos reconectaba con el token caducado (401), la escucha pedía su vale nuevo
con él (401) y la atención cancelaba su propia lectura al repetirla
(`ERR_ABORTED`). El autor lo vio como «peticiones que regresan error».

**Prueba independiente:** `medico@` en la atención con la escucha abierta y la
API con un token de vida corta: pasadas dos caducidades, el HAR no tiene ni
un 401 ni un `ERR_ABORTED` de la pantalla, los avisos siguen llegando y la
escucha sigue.
**Cubre:** AU-093 a AU-096.

**Solo interfaz:** AU-093 a AU-096. La duración del token y la política de
sesión no cambian: la API no se toca.

### A19 — El aviso dice qué atención cambió sin decir cuál (D-361 §7) _(P2, 04-12-2026)_

Cada guardado en un consultorio hacía releer todas las atenciones abiertas de
la sede, cada una con su fila de bitácora (auditoría M20, FA-06): el aviso
`encounter` no decía cuál cambió (AU-055). `planes/feat-aviso-opaco-y-disponibilidad.md`.

**Prueba independiente:** con dos atenciones abiertas en la sede, el aviso de
una lleva una referencia que no es su identificador ni lo deja calcular, y es
la misma que lee quien abre esa atención; renovada la clave, la referencia
cambia; un tipo que no es `encounter` con referencia se rechaza.
**Cubre:** AU-097. **Solo servidor:** AU-097.

### A20 — La base tampoco deja ver lo de otra sede (D-361 §8) _(P1, 05-12-2026)_

D-361 §8, aprobada el 23-11-2026: antes del primer despliegue real, RLS en
`agenda_entry`, `invoice`, `payment`, `cash_session` y `document_render`,
sólo para el rol de la API. A10 y A11 dejaron el filtro de la aplicación en un
solo sitio; esto es la segunda pared. `planes/feat-rls-por-sede.md`.

**Prueba independiente:** contra PostgreSQL real, con filas de dos sedes en
las cinco tablas, el rol de la API con la sede de una ve sólo esa (el dueño, las
dos); sin sede no ve ninguna; no escribe en la otra ni mueve una fila a ella;
una conexión del pool no lleva a la siguiente transacción la sede de la
anterior; y a través del `PrismaService` de la aplicación, una consulta suelta,
SQL crudo y las dos clases de transacción ven sólo las sedes de la petición.
**Cubre:** AU-098 a AU-102. **Solo servidor:** AU-098 a AU-102.

---

## Requisitos

### Sesión (REQ-118, Fase 0)

- **AU-001** — El sistema DEBERÁ almacenar las contraseñas con Argon2id y NO
  DEBERÁ poder recuperarlas en claro.
- **AU-002** — SI las credenciales no corresponden a una cuenta activa,
  ENTONCES el sistema DEBERÁ responder lo mismo tanto si el correo no existe
  como si la cuenta está inactiva o bloqueada, sin revelar cuál es el caso.
- **AU-003** — El sistema DEBERÁ bloquear la cuenta tras un número de intentos
  fallidos y registrar el bloqueo.
- **AU-004** — El sistema DEBERÁ emitir tokens de acceso de vida corta y
  refrescos de un solo uso que rotan en cada renovación; y SI se presenta un
  refresco ya usado fuera de la excepción de AU-039, ENTONCES DEBERÁ invalidar
  toda la familia de ese refresco —la sesión entera de la que desciende, con
  motivo `REUSE`— y responder `REFRESH_TOKEN_REUSE_DETECTED`.

  > **Afinado el 30-09-2026** (`fix/auth-refresh-gracia`). Decía «SI un
  > refresco se reutiliza», sin excepción, y el código lo cumplía al pie de la
  > letra: una renovación cuya respuesta se perdía —recarga en el peor
  > momento, red que se cae— dejaba al navegador con el refresco viejo y el
  > siguiente intento cerraba la sesión de alguien que no había hecho nada. La
  > excepción es AU-039 y está escrita ahí, no escondida en el código.
  > «La familia» es **la de ese refresco**, no todas las sesiones de la cuenta:
  > las otras sesiones de la persona no tienen ninguna copia comprometida.

- **AU-039** — CUANDO se presente un refresco ya usado cuya familia siga
  abierta, que sea **el último usado de su familia**, que se usara hace
  **`JWT_REFRESH_REUSE_GRACE_SECONDS` segundos o menos** y que llegue con el
  **mismo agente de usuario** que lo recibió, el sistema DEBERÁ emitir un
  refresco nuevo de esa misma familia, **retirar con motivo `SUPERSEDED` el
  sucesor que emitió la renovación cuya respuesta se perdió**, y responder como
  una renovación normal; y NO DEBERÁ mover el instante de uso del refresco
  presentado, de modo que la ventana no se alargue repitiéndolo. SI falta
  cualquiera de esas cuatro condiciones, ENTONCES rige AU-004. SI después se
  presenta un sucesor retirado así, ENTONCES rige AU-004: la respuesta sí llegó
  a alguien, y hay dos portadores de la misma sesión. Una familia ya revocada
  —cierre de sesión, cambio de contraseña, AU-023, AU-036, o AU-004— NO DEBERÁ
  reabrirse por esta vía, **tampoco cuando la revocación y la renovación
  llegan a la vez**.

  > **QUÉ RESUELVE.** El servidor rota el refresco, la respuesta con la cookie
  > nueva no llega al navegador y éste vuelve a presentar el viejo. Visto desde
  > el servidor es idéntico a un robo; visto desde el mostrador es una
  > recepcionista a la que se le cierra la sesión sin motivo. La interfaz ya
  > comparte una sola renovación entre las peticiones que reciben 401 a la vez
  > (`clinica-web/app/shared/api/client.ts`), así que esto no es la carrera de
  > pestañas: es la respuesta perdida.
  >
  > **DE DÓNDE SALE, CON LA FUENTE.**
  >
  > - _RFC 9700 (OAuth 2.0 Security BCP), §4.14.2_: para clientes públicos la
  >   rotación con detección de reúso es obligatoria —o el refresco atado al
  >   emisor— y, detectado el reúso, se revoca el refresco activo aunque eso
  >   obligue al cliente legítimo a autenticarse de nuevo. **No trata la
  >   respuesta perdida ni ninguna ventana de gracia**: ni la prohíbe ni la
  >   exige.
  > - _Auth0, «Configure Refresh Token Rotation»_: «Rotation Overlap Period»
  >   (`leeway`, en segundos), **desactivado por defecto**; dentro de él no se
  >   aplica la detección y **se emite un refresco rotatorio nuevo**, y **sólo
  >   vale el inmediatamente anterior**: presentar el penúltimo dispara la
  >   detección.
  > - _Okta, «Refresh access tokens and rotate refresh tokens»_: «Grace period
  >   for token rotation», **30 s por defecto, configurable de 0 a 60**, con el
  >   mismo caso como motivo: los tokens nuevos pueden no llegar al cliente.
  >
  > **QUÉ SE TOMÓ DE CADA UNO.** De Auth0, que dentro de la ventana se emite un
  > refresco **nuevo** —devolver «el mismo sucesor» es imposible aquí, porque
  > de cada refresco sólo se guarda su SHA-256— y que **sólo vale el último
  > usado**: si su sucesor ya se usó, alguien siguió adelante con la sesión y
  > el viejo vuelve a ser un incidente. De Okta, el tamaño: **30 s por
  > defecto, con techo de 60**, que es la única cifra con fuente de las tres;
  > `0` desactiva la gracia y deja AU-004 tal como era. Añadido aquí y en
  > ninguna de las tres fuentes: **el mismo agente de usuario**, para que el
  > viejo presentado desde otro cliente siga revocando. No es una atadura
  > criptográfica —un ladrón puede copiar la cabecera—; es lo que impide que un
  > script con la cookie robada caiga en la ventana por accidente. La IP no se
  > compara: cambia en un portátil que pasa de la wifi al cable, y el caso que
  > se arregla es justamente la red que falla.
  >
  > **POR QUÉ SE RETIRA EL SUCESOR, que ni Auth0 ni Okta dicen hacer.** Si la
  > gracia sólo emitiera otro refresco, la familia quedaría con **dos ramas
  > vivas**, y la detección de AU-004 depende de que alguien vuelva a
  > presentar un token gastado: con dos ramas, el ladrón que rotó primero con
  > la copia robada sigue por la suya, el dueño por la otra, y nadie vuelve a
  > presentar nada gastado nunca. La alarma no sonaría jamás. Retirando el
  > sucesor, la familia vuelve a tener **una sola cabeza** y el ladrón, la
  > próxima vez que use la suya, presenta un retirado: AU-004, familia
  > revocada. Identificarlo no necesita esquema nuevo: como el presentado es
  > el último usado de su familia, las filas de la familia sin usar y sin
  > revocar son exactamente sus sucesores.
  >
  > **LO QUE CUESTA, dicho.** Dentro de la ventana, una copia robada del
  > refresco recién usado con el mismo agente de usuario obtiene una sesión sin
  > disparar la alarma **en ese momento**; la dispara el primer uso del
  > sucesor que se le retire al otro portador, o cualquier reúso pasada la
  > ventana. Es la concesión de Auth0 y Okta. **Lo acotado a segundos es la
  > ventana para entrar, no la alarma**: si quien pierde su sucesor es el
  > dueño y cierra el navegador al acabar el turno, la alarma suena cuando
  > vuelva y renueve —puede ser días después—, y hasta entonces la otra rama
  > vive. **Como mucho hasta el tope de vida de la familia (AU-040).** Y si dos
  > pestañas renuevan a la vez con el mismo refresco y el navegador se queda
  > con la cookie del sucesor retirado —las respuestas llegaron en el orden
  > inverso—, la siguiente renovación es AU-004: el mismo cierre que hoy
  > ocurre **siempre** en esa carrera, ahora sólo en su peor orden.
  >
  > **UNA REVOCACIÓN SIMULTÁNEA NO SE ESCAPA.** Renovar es reclamar un refresco
  > y emitir su sucesor; si un cierre de sesión se confirmaba entre las dos
  > sentencias, el sucesor nacía vivo en una familia revocada y la reabría —el
  > guardia de AU-036 la daba por abierta—. Pasaba ya con la rotación normal y
  > la gracia es un camino más de emisión. Desde esta entrega, renovar
  > (normal o por gracia) es **una transacción**, y **los cinco caminos que
  > cierran sesiones** —cierre de sesión, desactivación (AU-023), cambio de
  > contraseña, reinicio del segundo factor (AU-036) y canje de una invitación
  > de credencial— pasan por una sola función, `revokeLiveSessions`, que
  > bloquea primero las filas vivas (de la más antigua a la más nueva) y
  > actualiza después, con una lectura nueva que ya ve cualquier sucesor
  > confirmado mientras esperaba. La revisión en contexto limpio encontró que
  > tres de esos cinco revocaban por su cuenta con un `UPDATE` único.
  >
  > **LA GRACIA BLOQUEA LA FAMILIA ANTES DE COMPROBAR NADA.** Si sólo
  > bloqueara el refresco presentado, una rotación de su sucesor en curso
  > seguiría invisible para la comprobación, el sucesor parecería sin usar y
  > la familia acabaría con dos cabezas. Bloqueando la familia en el mismo
  > orden que las revocaciones, las cuatro condiciones se leen después, con
  > todo lo confirmado a la vista, y no hay interbloqueo posible.
  >
  > **LA VENTANA SE MIDE CON EL RELOJ DE LA APLICACIÓN**, el mismo que escribe
  > `used_at`. Con una sola instancia es exacto; con varias, un desfase entre
  > relojes la estira o la acorta en esa medida.
  >
  > **CÓMO SE VE.** Una renovación por gracia deja un aviso en el registro
  > (`REFRESH_TOKEN_REUSE_GRACE`) con la cuenta y la familia —nunca el token—, para cruzarlo con un reúso posterior;
  > un reúso fuera de ella sigue siendo el error de prioridad alta de siempre,
  > **salvo que la familia ya estuviera cerrada** —cierre de sesión, cambio de
  > contraseña, un incidente anterior—: entonces no había nada abierto que
  > tomar y queda como aviso (`REFRESH_TOKEN_AFTER_CLOSE`), para no enseñar al
  > responsable de seguridad a ignorar la alarma. La respuesta al cliente es
  > la misma en los dos casos.
  >
  > **ES UNA DECISIÓN DE RIESGO Y ESTÁ REGISTRADA** en `DECISIONES-PENDIENTES.md`
  > (D-063): tenerla activa por defecto, el tamaño, el agente de usuario como
  > condición y el alcance de «la familia» en AU-004. Lo que tiene fuente es la
  > cifra; aceptar el riesgo es del autor.

- **AU-040** — El sistema DEBERÁ fijar la caducidad de una familia de sesión
  al iniciar sesión, **`JWT_REFRESH_TTL_DAYS` días** después (7 por defecto,
  como mucho 7), y NO DEBERÁ alargarla al rotar un refresco, tampoco por
  AU-039. CUANDO se presente un refresco de una familia caducada, el sistema
  DEBERÁ responder `SESSION_EXPIRED` sin emitir ningún refresco, **también
  dentro de la ventana de AU-039**; y CUANDO llegue un token de acceso de una
  familia caducada, DEBERÁ responder `SESSION_EXPIRED` aunque el token no
  haya caducado. La interfaz DEBERÁ devolver a la persona a iniciar sesión
  diciéndole que su sesión caducó.

  > **DECIDIDO POR EL AUTOR** (D-063, punto 4, 30-09-2026): tope de vida
  > absoluto de **7 días desde el inicio de sesión**. Hasta aquí la caducidad
  > de 7 días se renovaba con cada rotación, así que una sesión usada a diario
  > no caducaba nunca, y la rama robada que AU-039 no detecta al momento vivía
  > lo mismo. Es lo que acota «lo acotado a segundos es la ventana para
  > entrar, no la alarma» de AU-039: como mucho vive hasta el tope.
  >
  > **CÓMO: EL SUCESOR HEREDA LA CADUCIDAD**, en vez de `ahora + 7 días`. Toda
  > la familia caduca a la vez y no hace falta columna: la reclamación
  > atómica y la gracia ya exigían `expires_at > ahora`, así que una familia
  > caducada no renueva **por construcción**.
  >
  > **CONFIGURABLE CON TECHO.** La misma variable, que ya valía 7, pasa a
  > significar vida absoluta. Una instalación puede **acortarla**, en días
  > enteros (1 como mínimo), y no alargar lo que decidió el autor: el esquema
  > de entorno rechaza más de 7 y no arranca. No hay además caducidad por inactividad:
  > con las dos en 7 días, la de inactividad no actuaría nunca.
  >
  > **EL GUARDIA TAMBIÉN LA VE.** Sin él, un token de acceso emitido el último
  > minuto seguiría valiendo `JWT_ACCESS_TTL` más allá del tope. El guardia de
  > AU-036 distingue ya tres estados de la familia —abierta, revocada,
  > **caducada** (la última caducidad de sus filas vivas ya pasó)— con la
  > misma consulta indexada.
  >
  > **`SESSION_EXPIRED` Y NO `INVALID_REFRESH_TOKEN` NI `SESSION_REVOKED`**:
  > la frase de éste («se cerró porque cambiaron su contraseña») sería
  > mentira, y la de aquél se lee como sistema roto. Decir «caducó» no filtra
  > nada: quien lo lee tiene el token en la mano. Una familia caducada **no se
  > revoca ni da la alarma de reúso** aunque el refresco presentado estuviera
  > usado: no queda nada abierto que tomar. Eso queda como aviso
  > (`REFRESH_TOKEN_AFTER_EXPIRY`, con su propio `error_code` para poder
  > alertar sobre él: el navegador legítimo no presenta un refresco usado de
  > una familia caducada), igual que `REFRESH_TOKEN_AFTER_CLOSE`.
  >
  > **«CADUCADA» SE DECIDE POR LA FAMILIA, NO POR LA FILA.** Las familias
  > anteriores a AU-040 tienen una caducidad por fila: un refresco usado puede
  > haber caducado con su sucesor aún vivo, y presentarlo es AU-004, no una
  > sesión caducada.
  >
  > **LA COOKIE DURA UN DÍA MÁS QUE LA FAMILIA.** Si caducaran a la vez, el
  > navegador dejaría de enviarla justo al llegar el tope, la API sólo podría
  > contestar «no hay cookie» y nadie sabría que la sesión caducó. El servidor
  > sigue rechazando por la fila; la cookie sólo le deja decir por qué. Cuando
  > se programe la purga de refrescos, tiene que conservar las filas ese mismo
  > día de margen.
  >
  > **LO QUE PASA EN PANTALLA.** Hasta AU-043 el corte caía a la misma hora
  > en que se inició sesión, así que a menudo en plena consulta; sigue
  > pudiendo caer con una pantalla abierta de madrugada. La interfaz **no saca a nadie
  > de la pantalla** por `SESSION_EXPIRED`: primero intenta una renovación
  > (otra pestaña puede haber vuelto a entrar ya) y, si no, pide volver a
  > entrar **en un diálogo encima**, con la misma cuenta, y reintenta lo que
  > se estaba guardando. El corte cae a las 03:00 de la clínica (AU-043) y el
  > diálogo no queda abierto más de 15 minutos (AU-044).

- **AU-041** — CUANDO se cierren todas las sesiones de una cuenta —cambio de
  contraseña, AU-023, AU-036 o canje de una invitación— mientras un inicio de
  sesión de esa cuenta está en curso, el sistema NO DEBERÁ dejar abierta la
  sesión que ese inicio emita: o no la emite y responde como AU-002, o la
  emite antes y el cierre la alcanza.

  > **LA CARRERA.** Iniciar sesión es leer la cuenta, gastar ~100 ms de
  > Argon2 y emitir la familia. Un cierre de todas las sesiones confirmado en
  > medio no veía la familia, porque aún no existía, y ésta nacía viva
  > **después** del acto que existía para cerrarla. La encontró la revisión
  > de `fix/auth-refresh-gracia`.
  >
  > **CÓMO: UNA ÉPOCA DE SESIONES EN `app_user`.** `revokeLiveSessions` la
  > incrementa **como primera sentencia** cada vez que cierra todas las
  > sesiones de una cuenta, así que ningún camino tiene que acordarse: los
  > cuatro pasan por ahí. El inicio de sesión lee la época con las
  > credenciales y emite la familia en una transacción que bloquea la cuenta
  > `FOR SHARE` y compara. Si cambió, no emite. Si no, el bloqueo compartido
  > hace esperar el incremento de una revocación que llegue después hasta que
  > la familia esté confirmada, y el `UPDATE` que revoca —que va detrás— la
  > ve. Incrementar después de revocar la dejaría viva: la prueba lo comprueba.
  >
  > **UN CONTADOR, NO UN INSTANTE**: la comparación es de igualdad, y un
  > contador no tiene empates de reloj ni depende de que `now()` sea el
  > inicio de la transacción.
  >
  > **EL DESAFÍO DEL SEGUNDO FACTOR LLEVA LA ÉPOCA.** Entre la contraseña y
  > el código pueden pasar minutos, y el desafío no tiene fila que revocar. La
  > época leída con la contraseña viaja en el token de desafío (`sep`), y la
  > sesión se emite contra ESA, no contra la que se lee al completar el
  > código: cerrar todas las sesiones en medio anula el desafío. Además, una
  > cuenta inactiva no completa el segundo factor. **Y el guardia lo comprueba
  > en cada ruta del desafío**, no sólo al completar el código: un desafío
  > anterior a un reinicio del segundo factor ya no llega a `mfa/enroll`, donde
  > quien tuviera la contraseña sin el teléfono podía matricular su propio
  > autenticador en la cuenta que soporte acababa de devolver. El código se
  > comprueba después: un desafío anulado no gasta un código de respaldo. La revisión en contexto
  > limpio encontró que, sin esto, una cuenta dada de baja con el desafío en
  > la mano obtenía una sesión completa con su propio teléfono.
  >
  > **EL REHASH NO PISA UNA CONTRASEÑA NUEVA.** El inicio de sesión que rehace
  > el hash con parámetros más fuertes sólo escribe si el hash sigue siendo el
  > que comprobó; sin condición, un cambio de contraseña confirmado en medio
  > se sobrescribía con un hash de la vieja, que volvía a valer.

- **AU-043** — CUANDO se inicie sesión, el sistema DEBERÁ fijar la caducidad
  de la familia en **la última vez que el reloj de `America/Guayaquil` marque
  las 03:00** no más tarde de `JWT_REFRESH_TTL_DAYS` días desde el inicio de
  sesión. NO DEBERÁ fijarla nunca después de esos días contados al segundo, y
  la caducidad así fijada es la de AU-040 a todos los efectos: se hereda, no se
  alarga y la ve el guardia.

  > **DECIDIDO POR EL AUTOR** (D-065, opción B, 30-09-2026; la hora, las
  > 03:00, el mismo día). Con el tope contado al segundo, quien entra el lunes
  > a las 08:10 perdía la sesión el lunes siguiente a las 08:10, en plena
  > consulta, cada semana. Alineado, la pierde ese lunes a las 03:00, con la
  > clínica cerrada.
  >
  > **SE ADELANTA, NUNCA SE RETRASA.** Se toma la madrugada anterior al tope,
  > no la siguiente: el tope de D-063 es un máximo y no se alarga. La vida real
  > queda entre `JWT_REFRESH_TTL_DAYS − 1` días y `JWT_REFRESH_TTL_DAYS` días
  > (con 7, entre 6 y 7). Quien entra a las 02:00 del lunes pierde la sesión el
  > domingo a las 03:00, seis días y una hora después. Exactamente a las 03:00
  > el corte cae a los 7 días justos.
  >
  > **LO QUE CUESTA CON UN TOPE CORTO.** Una instalación que acorte la variable
  > a 1 día obtiene sesiones de entre 0 y 24 horas: quien entra a las 02:59
  > la pierde al minuto. No hay ninguna configurada así; si alguna lo pide, el
  > mínimo útil es una decisión de operación, no de este requisito.
  >
  > **LA HORA, EN LA CLÍNICA Y NO EN EL SERVIDOR.** Se calcula con
  > `America/Guayaquil` sea cual sea el huso de la máquina (REQ-160). Ecuador
  > no cambia de hora; la conversión es la de `clinic-time.ts`, que lo
  > resolvería igual si cambiara.
  >
  > **LAS LLEGADAS DE LA MAÑANA DEL DÍA 7.** Todas las sesiones de la semana
  > caen a las 03:00, así que la mañana siguiente varias personas vuelven a
  > entrar casi a la vez desde la misma IP de la clínica. El tope de 10
  > intentos por minuto por IP no cambia aquí; queda anotado en la segunda
  > revisión de D-065, en `DECISIONES-PENDIENTES.md`.
  >
  > **LA HORA ES FIJA** (D-094, punto 4, decidido por el autor): no mira el
  > horario de cada sede, mientras ninguna atienda de madrugada. Si alguna lo
  > hace, la hora pasa a ser configurable por instalación.

- **AU-044** — MIENTRAS el diálogo de volver a entrar de AU-040 esté abierto,
  CUANDO lleve **15 minutos** abierto —o hayan pasado 15 minutos desde el
  corte de AU-046, lo que llegue antes— sin que la misma persona haya vuelto a
  entrar, la interfaz DEBERÁ terminar la sesión, quitar de la pantalla todo lo
  cargado para esa persona y llevarla a iniciar sesión con el aviso «Su sesión
  se cerró por seguridad. Lo que no estaba guardado se perdió.». Mientras
  esté abierto, el diálogo DEBERÁ decir «No se ha perdido nada todavía. Tiene
  15 minutos para volver a entrar; después, por seguridad, se cerrará la
  pantalla.», sin cuenta atrás; y su «Salir» DEBERÁ confirmar con «Si sale,
  se cerrarán todas sus pestañas y se perderá lo que no se haya guardado.».

  > **DECIDIDO POR EL AUTOR** (D-065, segunda revisión, 30-09-2026; el texto,
  > el mismo día). Detrás del diálogo la pantalla del paciente sigue visible,
  > desenfocada, sin límite de tiempo: en un consultorio vacío es la historia
  > clínica de alguien a la vista de quien entre.
  >
  > **SE MIDE CON EL RELOJ DE PARED, NO CON UN TEMPORIZADOR.** Un portátil
  > que se suspende detiene los temporizadores del navegador; al despertar
  > una hora después, un `setTimeout` de 15 minutos aún esperaría. Se fija el
  > instante límite al abrir el diálogo y se compara con la hora actual a
  > intervalos cortos y al volver la pestaña a primer plano.
  >
  > **LIMPIAR ES RECARGAR.** Termina igual que «Salir de todos modos»: el
  > mismo camino de AU-040 que borra la sesión y navega a `/acceso` con una
  > recarga completa, que tira la caché con el paciente en pantalla. Lo único
  > distinto es el aviso, que viaja como código (`motivo=sin-respuesta`),
  > nunca como frase.
  >
  > **SÓLO INTERFAZ.** La familia ya había caducado en el servidor; lo que
  > queda abierto es la pantalla.
  >
  > **LA FRASE DEL DIÁLOGO** (D-094, punto 2): antes decía «No se ha perdido
  > nada de lo que tiene en pantalla», y a los 15 minutos sí se pierde.
  >
  > **DESDE EL CORTE REAL** (D-094, precisión del autor): un portátil
  > dormido a las 03:00 y abierto a las 08:00 ya pasó el corte + 15 minutos,
  > y la pantalla se limpia en el acto, sin diálogo. Se pierde lo escrito sin
  > opción de volver a entrar; el autor lo prefiere a la historia a la vista.
  >
  > **LA PANTALLA QUE NO PIDE NADA** la cubre AU-046: el diálogo se abre a la
  > hora de la caducidad aunque ninguna petición la descubra.
  >
  > **UNA ENTRADA EN VUELO AL CUMPLIRSE LOS 15 MINUTOS.** Si la contraseña se
  > envió justo antes y la respuesta llega después, la pantalla ya se limpió;
  > la sesión nueva —de la misma cuenta, que acreditó su contraseña— queda y
  > la recarga entra con ella. Lo escrito se perdió igualmente, como dice el
  > aviso.

- **AU-046** — CUANDO se inicie sesión o se renueve, el sistema DEBERÁ
  decir en la respuesta cuántos segundos le quedan a la familia de sesión
  (`sessionExpiresIn`). CUANDO, con la pantalla abierta, el reloj de pared
  alcance ese instante, la interfaz DEBERÁ intentar renovar y, si la sesión
  caducó, abrir el diálogo de AU-040 —y con él el límite de AU-044— aunque la
  pantalla no haya hecho ninguna petición —también si la renovación falla por
  la red: pasado el corte, la familia ya caducó—. CUANDO en una pestaña la
  misma persona vuelva a entrar, o la sesión termine, las demás pestañas del
  mismo navegador DEBERÁN enterarse: un diálogo abierto se cierra con la
  sesión renovada, o la pestaña termina con el mismo aviso; tras «Cerrar
  sesión», sin aviso.

  > **DECIDIDO POR EL AUTOR** (D-094, punto 1, opción B, 30-09-2026). Una
  > atención abierta en un consultorio vacío no consulta nada: a las 03:00 la
  > sesión caducaba en el servidor y la historia seguía a la vista, sin
  > desenfocar, hasta que alguien tocara algo. Con el corte de madrugada era
  > justo el caso más probable.
  >
  > **SEGUNDOS QUE QUEDAN, NO UN INSTANTE.** Un instante obligaría a comparar
  > el reloj del servidor con el del equipo de la clínica, que puede ir
  > minutos desviado. Los segundos se suman al reloj del navegador al recibir
  > la respuesta: el desvío no cuenta, sólo la latencia de esa respuesta.
  >
  > **PRIMERO RENOVAR.** Otra pestaña puede haber vuelto a entrar ya: su
  > familia es nueva y vive más. Si la renovación sale bien, no se pregunta
  > nada; si dice `SESSION_EXPIRED`, se abre el diálogo como si lo hubiera
  > descubierto una petición.
  >
  > **LAS PESTAÑAS SE AVISAN** por un `BroadcastChannel` del mismo origen.
  > Viaja qué pasó, la cuenta a la que le pasó y, al terminar, el código del
  > aviso, como en la URL de `/acceso`: nunca el token ni datos del paciente.
  > La cuenta es lo que impide que una pestaña cierre o reabra la de OTRA
  > persona que entró en el mismo navegador. Un código desconocido se ignora.
  >
  > **EL FIN SE INFORMA UNA VEZ.** Con el diálogo abierto, el fin de otra
  > pestaña lo contesta el diálogo, con la frase de aquélla; dos informes
  > pisaban el aviso y el dueño del `redirect` (revisión en contexto limpio).
  > Sin diálogo, una pestaña renueva antes de terminar: si ahí la persona
  > entró de nuevo, el diálogo viejo de otra no la cierra.
  >
  > **UNA RENOVACIÓN A LA VEZ ENTRE PESTAÑAS** (Web Locks): llegan juntas al
  > corte, y dos renovaciones con la misma cookie que contestan en otro orden
  > dejaban la cookie en un sucesor retirado —AU-004 revocaba la familia—.
  >
  > **«CERRAR SESIÓN» Y «SALIR» CIERRAN TODAS** las pestañas de la persona
  > (D-094, precisiones del autor): la primera sin aviso, la segunda con el de
  > caducada, y su confirmación lo dice.

- **AU-005** — El sistema DEBERÁ permitir matricular un segundo factor TOTP con
  códigos de respaldo, y DEBERÁ cifrar el secreto en la aplicación (ADR-008 §3).

  > **Completo.** El TOTP —matrícula, confirmación, secreto cifrado con clave
  > propia, rechazo de un código repetido y de uno anterior al último
  > consumido— está probado en `totp.service.spec.ts` y
  > `mfa-enrolment.service.spec.ts`. Los **códigos de respaldo**, que faltaban
  > enteros, están en `domain/backup-code.ts` y probados en
  > `backup-code.spec.ts`, `auth.service.spec.ts` y, contra PostgreSQL, en
  > `test/integration/mfa-backup-codes.spec.ts`.
  >
  > Lo que el sistema entrega, para que la interfaz no lo adivine: **diez
  > códigos** de **diez símbolos** en alfabeto Crockford base32, mostrados como
  > `ABCDE-FGHJK`, **50 bits** cada uno. `POST /auth/mfa/confirm` responde
  > **200 con el lote** —antes 204— y es **la única vez que se envían**: solo
  > se guarda su hash Argon2id, como el de una contraseña, porque un código de
  > respaldo es una credencial. **Solo se confirma una vez**: habilitar el
  > factor y guardar el lote son una única operación condicional
  > (`UPDATE … WHERE mfa_enabled_at IS NULL`), así que un doble envío del
  > formulario —que llega con el mismo TOTP y lo supera dos veces— recibe
  > `MFA_ALREADY_ENROLLED` en la segunda y **nunca** deja dos lotes vivos.
  > `POST /auth/mfa/verify` acepta el TOTP o uno de
  > ellos, **de un solo uso** (`UPDATE … WHERE used_at IS NULL`: quien gana lo
  > decide la base), y un código de respaldo incorrecto responde y cuenta para
  > el bloqueo **exactamente igual** que un TOTP incorrecto — distinguirlos
  > diría si la cuenta tiene códigos vivos.
  >
  > **Sigue sin haber forma de regenerar el lote** sin volver a matricular el
  > segundo factor. Quien gaste los diez vuelve a depender de un
  > administrador; una ruta de regeneración es trabajo aparte, no AU-005.
  >
  > **LA SESIÓN DICE SI LA CUENTA YA TIENE UNO** (14-08-2026). Las tres
  > respuestas de sesión —`POST /auth/login`, `POST /auth/refresh` y
  > `POST /auth/mfa/verify`— llevan `mfaEnabled`. **Un booleano y nada más**:
  > ni el secreto, ni el instante de matrícula, ni el último paso consumido,
  > ni cuántos códigos de respaldo quedan — ese número diría lo cerca que está
  > esa cuenta de quedarse fuera del expediente. Vale `mfaEnabledAt IS NOT
NULL`, que es la misma condición con la que se guarda la matrícula, así
  > que «falso» significa que matricular será aceptado.
  >
  > **POR QUÉ NO BASTABA CON `UserAccountDto`.** Saber si la PROPIA cuenta tiene
  > segundo factor es un dato de uno mismo y no exige ningún permiso, pero el
  > único sitio donde viajaba era `GET /auth/users` —administración, con
  > `user:read` sobre toda la plantilla—. Sin el campo, `/mi-cuenta` tenía que
  > ofrecer «matricular» (AU-005) y «cambiar de dispositivo» (AU-037) a la vez
  > sin saber cuál de las dos correspondía, y **una de las dos estaba
  > garantizado que fallaba**: `MFA_ALREADY_ENROLLED` o `MFA_NOT_ENROLLED`.

- **AU-010** — El acceso DEBERÁ estar **cerrado por defecto**: una ruta sin
  declaración explícita de permiso se rechaza (REQ-118).
- **AU-011** — MIENTRAS el usuario no tenga alcance sobre la sede del recurso,
  el sistema NO DEBERÁ permitirle leerlo ni modificarlo.
- **AU-012** — El sistema DEBERÁ resolver los permisos **por petición** y no
  dentro del token, para que revocar surta efecto en segundos.

### Cuentas (REQ-152)

- **AU-020** — El sistema DEBERÁ permitir crear una cuenta con nombre, apellido
  y correo institucional único, con el permiso de administración de usuarios. SI
  la cuenta lleva **cédula**, ENTONCES el sistema DEBERÁ validarla —diez
  dígitos, provincia existente, tercer dígito menor que 6 y dígito verificador—
  y rechazarla con `INVALID_CEDULA` cuando no lo sea. La ausencia de cédula
  sigue siendo legítima: recepción y caja no firman nada.

  > **Por qué se añade.** Esa columna es la que el RDACAA exige en cada atención
  > (REQ-021) y la que `staff` sirve en la ficha profesional, y no la
  > comprobaba nadie: `PATCH /auth/users/:id {"cedula":"abc"}` respondía 2xx. El
  > `is_valid_cedula()` de la base colgaba únicamente de `patient_identifier`.
  > Ahora la valida el value object `Cedula` en el DTO y la respalda
  > `app_user_cedula_valid` en la base.

- **AU-021** — CUANDO se cree una cuenta, el sistema NO DEBERÁ fijarle una
  contraseña elegida por el administrador: DEBERÁ emitir una credencial de
  primer acceso de un solo uso y **enviarla por correo electrónico** al correo
  institucional de la persona, para que sea ella quien elija su contraseña. El
  sistema NO DEBERÁ almacenar el token en claro ni mostrarlo a quien crea la
  cuenta, y DEBERÁ aplicar a esa contraseña la **misma política** que al cambio
  de contraseña.

  > **D-013, resuelta el 13-08-2026: por correo (opción A).** El
  > `[NECESITA ACLARACIÓN]` que había aquí queda cerrado. Esto es lo que se
  > construyó, y por qué cada pieza es como es:
  >
  > - `POST /auth/users` sigue creando la cuenta con el centinela
  >   `UNUSABLE_PASSWORD_HASH` —que ningún Argon2 puede producir—, así que la
  >   mitad prohibitiva de AU-021 sigue siendo cierta y comprobable: el
  >   administrador no elige la contraseña de nadie. `credentialPending: true`
  >   dice que la cuenta todavía no entra.
  > - Además emite una fila en `credential_invitation` con el **SHA-256** del
  >   token, igual que `refresh_token`, y envía al correo institucional un
  >   enlace a `{WEB_BASE_URL}/acceso/credencial?token=…`. El token existe en
  >   memoria durante una respuesta HTTP y en ningún otro sitio.
  > - `POST /auth/credential` es **público**, porque quien no puede iniciar
  >   sesión es justo quien tiene que alcanzarlo. Valida el enlace, aplica
  >   `assertValidPassword` —la misma función que `POST /auth/password`,
  >   importada y no reescrita—, fija el hash, marca la invitación como usada,
  >   revoca las sesiones abiertas de la cuenta y deja constancia en la
  >   bitácora **con la propia persona como autora**: nadie más pudo hacerlo,
  >   que es lo que hace posible el no repudio.
  > - `GET /auth/credential/:token` es público por lo mismo, y responde un
  >   booleano para que la pantalla pueda decir «este enlace ya no sirve» antes
  >   de pedir una contraseña.
  >
  > **Lo que este mecanismo cuesta y hay que saber:** dar de alta a alguien
  > pasa a depender de que la clínica tenga servidor de correo. Por eso
  > `SMTP_HOST` sigue siendo opcional y el rechazo llega al usarlo
  > (`MAIL_NOT_CONFIGURED`), no al arrancar, y por eso existe AU-029.

- **AU-022** — El sistema NO DEBERÁ permitir **borrar** una cuenta: DEBERÁ
  desactivarla. Sus accesos quedan en la bitácora y borrarla dejaría huérfana
  la evidencia que exige la LOPDP (REQ-110).
- **AU-023** — MIENTRAS una cuenta esté desactivada, el sistema DEBERÁ
  rechazar su inicio de sesión y DEBERÁ invalidar sus sesiones abiertas.
- **AU-024** — El sistema DEBERÁ impedir que un administrador se desactive a sí
  mismo o se quite su propio permiso de administración, para que la instalación
  no pueda quedarse sin nadie que la administre.
- **AU-025** — Toda mutación de una cuenta DEBERÁ quedar en la bitácora con
  autor, instante y valor anterior, y NO DEBERÁ registrar nunca la contraseña
  ni el secreto del segundo factor.

### Primera credencial (REQ-152, D-013)

Los cuatro requisitos que introduce la entrega del 13-08-2026. AU-021 dice
**qué** se envía; éstos dicen qué pasa con el tiempo, con el reenvío, con un
enlace que no sirve y con un correo que no sale.

- **AU-026** — La invitación de primera credencial DEBERÁ caducar a las **72
  horas** de emitirse, y el plazo DEBERÁ estar definido en un único sitio.

  > **Por qué 72 y no 24 ni una semana.** El enlace es una credencial al
  > portador que vive en un buzón: su vida útil es exactamente la ventana en la
  > que un mensaje reenviado, olvidado o interceptado sigue siendo una toma de
  > la cuenta. Con 24 horas, todo el que entra un viernes por la tarde encuentra
  > el enlace muerto el lunes, el administrador acaba reenviando para media
  > plantilla y la caducidad deja de significar nada. 72 horas cubren el fin de
  > semana y nada más. El número vive en `CREDENTIAL_INVITATION_TTL_HOURS`, no
  > en un `DEFAULT` de la base: dos definiciones de un plazo son una que se
  > olvida de cambiar.

- **AU-027** — CUANDO se reenvíe la invitación de una cuenta, el sistema DEBERÁ
  **anular la que estuviera viva** antes de emitir la nueva, de modo que un
  enlace enviado por error deje de funcionar.

  > La garantía es el índice único parcial
  > `credential_invitation_one_live_per_user` (`WHERE used_at IS NULL`), no un
  > `if`: dos administradores que reenvían a la vez leen los dos «no hay
  > ninguna viva» y escriben los dos. El caso que lo hace importar es el correo
  > mal tecleado, donde el enlace anterior está en el buzón de un desconocido.

- **AU-028** — SI la invitación presentada es desconocida, ya usada o está
  caducada, ENTONCES el sistema DEBERÁ responder **exactamente lo mismo** en
  los tres casos (`INVALID_CREDENTIAL_TOKEN`), sin revelar cuál es.

  > Es AU-002 aplicado a un canal donde quien llama es anónimo **por diseño**.
  > Distinguirlos convierte un endpoint público en un oráculo sobre el propio
  > secreto: «ya se usó» confirma que el token existía —y por tanto que una
  > conjetura tenía la forma correcta— y «caducó» confirma que a alguien se le
  > invitó.

- **AU-029** — SI el envío del correo falla, ENTONCES el sistema NO DEBERÁ
  deshacer la creación de la cuenta y DEBERÁ indicar en la respuesta que la
  invitación no salió, de modo que pueda reenviarse.

  > Las dos alternativas son peores. Deshacer el alta convierte una caída del
  > servidor de correo en «no se puede dar de alta a nadie». Fallar la petición
  > conservando la fila deja al administrador convencido de que no pasó nada,
  > así que lo intenta otra vez y recibe `EMAIL_ALREADY_REGISTERED`: un mensaje
  > sobre direcciones para un problema sobre servidores. La respuesta lleva
  > `invitationSent: false`, que es una respuesta **normal** a un 201.
  >
  > Por esto el puerto de correo tiene la política **contraria** a la del
  > puerto de bitácora: `AccessAuditRecorder.record` no puede lanzar hacia el
  > llamante —negarle a un médico una historia porque la bitácora no responde
  > es el intercambio equivocado en una clínica—, mientras que un correo de
  > credencial que falla en silencio deja a una persona sin poder entrar y a
  > nadie enterado.

### Roles y permisos (REQ-153, D-002, D-012)

- **AU-030** — El sistema DEBERÁ permitir crear roles propios de la clínica y
  editar los que trae la instalación, con el permiso de administración.
- **AU-031** — El sistema NO DEBERÁ permitir borrar un rol del sistema
  (`is_system`) ni uno que tenga concesiones vivas: DEBERÁ ofrecer desactivarlo.
- **AU-032** — El sistema DEBERÁ permitir conceder y revocar roles a una
  cuenta, **con alcance de sede opcional**, y el cambio DEBERÁ surtir efecto sin
  reiniciar la sesión de esa cuenta (AU-012).
- **AU-033** — El sistema DEBERÁ exponer el catálogo de permisos con su recurso
  y su descripción, para que quien asigna sepa qué está concediendo. Los
  permisos NO DEBERÁN poder crearse ni borrarse desde la aplicación: son código
  (D-002).

  > **La descripción es la única salvaguarda de una concesión.** Los roles son
  > dato (AU-030): una clínica inventa «TALENTO HUMANO» y marca las casillas que
  > reconoce. `user:read` decía «las cuentas, los roles y el catálogo de
  > permisos» mientras el listado llevaba —y lleva— la **cédula** de toda la
  > plantilla, así que la descripción la nombra. No se retiró del listado
  > porque `clinica-web` no pide el detalle de una cuenta: la lee de la fila, y
  > quitarla haría que la siguiente edición guardara `cedula: null` y borrara la
  > cédula de cada profesional a quien alguien cambiase el nombre.

- **AU-034** — CUANDO se conceda a un rol un permiso de historia clínica
  (`record:*`) y ese rol tenga además administración de usuarios, el sistema
  DEBERÁ advertirlo sin impedirlo: es la separación que una auditoría de la
  SPDP pregunta primero, y la clínica puede decidir asumirla.

- **AU-045** — CUANDO se guarden los permisos de un rol que lleve
  `prescription:write` o `record:write` y NO lleve `background:write`, el
  sistema DEBERÁ advertirlo sin impedirlo, con «Este rol receta o escribe en
  la historia clínica pero no puede registrar alergias ni antecedentes. Puede
  guardarlo igualmente.»; CUANDO lleve `nursing:write` sin `background:write`
  (y ninguno de los dos anteriores), con «Este rol registra los formularios de
  enfermería pero no puede registrar alergias ni antecedentes. Puede
  guardarlo igualmente.»; y la descripción de `background:write` en el
  catálogo DEBERÁ ser «Registrar alergias y antecedentes del paciente. Sin él
  no se registran alergias ni antecedentes».

  > **DECIDIDO POR EL AUTOR** (D-071, A con el texto de B, 30-09-2026; los
  > textos, el mismo día). AU-042 concedió `background:write` una sola vez a
  > los roles que ya existían. Un rol propio creado después —«MÉDICO
  > ESPECIALISTA» con `record:write` y `prescription:write`— receta
  > amoxicilina y recibe un 403 al anotar que el paciente es alérgico a la
  > penicilina.
  >
  > **COMO AU-034, EN EL MISMO SITIO.** La advertencia viaja en el 200 del
  > guardado y la pantalla la pinta después de confirmar que se guardó. No
  > se impide: una clínica puede tener un rol que recete y que no deba
  > registrar antecedentes, y la decisión es suya.
  >
  > **`record:sign` SOLO NO AVISA.** Firmar no escribe: el hueco es de quien
  > receta o escribe la nota, que es quien está delante de la alergia.
  > **ENFERMERÍA TAMBIÉN** (D-094, punto 3, con su propia frase): la enfermera
  > de preconsulta de un rol propio sin el permiso recibe un 403 al anotar la
  > alergia, y que llegue al médico depende de que se lo diga. UNA advertencia
  > por rol: si además receta o escribe, basta la primera, que ya nombra el
  > hueco.

- **AU-047** — CUANDO se listen las cuentas (`GET /auth/users`), cada cuenta
  DEBERÁ traer sus roles **vigentes** con su alcance de sede —los mismos que
  `GET /auth/users/{id}/roles`—, y la tabla de Cuentas DEBERÁ mostrarlos en una
  columna «Roles», con la sede o «Todas las sedes», para identificar a cada
  persona sin abrir su ficha.

  > Revisión de usabilidad del autor (04-10-2026). Los roles viajaban sólo por
  > cuenta, así que la tabla no podía enseñarlos sin una petición por fila. Se
  > leen en la MISMA consulta de la lista, con el mismo permiso (`user:read`) y
  > el mismo filtro de revocadas: no se expone nada que la ficha no expusiera.

- **AU-038** — CUANDO se fijen los roles de una cuenta, el sistema NO DEBERÁ
  admitir ninguna concesión cuyo alcance esté fuera del alcance de quien llama
  —ni las que se fijan ni las que se reemplazan—; y MIENTRAS la concesión sea
  **global** (`siteId` nulo, que es toda sede presente y futura), sólo DEBERÁ
  admitirla de quien tenga `user:manage` concedido a nivel de clínica. SI no se
  cumple, ENTONCES DEBERÁ rechazarlo con `SITE_SCOPE_DENIED` sin escribir nada y
  sin nombrar ninguna sede.

  > **D-023, opción A, decidida por el usuario el 15-08-2026.** «Un administrador
  > acotado a una sede sólo concede roles dentro de su alcance; el rol global lo
  > concede quien tiene `user:manage` global», que es lo que el resto del sistema
  > ya hace con la sede. Se descartaron **B** (prohibir `user:manage` acotado,
  > que quita la delegación por ciudad) y **C** (dejarlo como estaba).
  >
  > **ESTO NO ERA UNA SEDE DE MÁS: ERA ESCALADA DE PRIVILEGIOS.** La ruta declara
  > `global` y `grants[].siteId` viaja **en el cuerpo**, donde el guard no mira
  > —sólo sabe leer `param:` y `query`, porque corre antes de los pipes—. Quien
  > tuviera `user:manage` acotado a una sede podía conceder a otra cuenta un rol
  > con `siteId: null`, y a partir de ahí el alcance por sede deja de significar
  > nada **en todo el sistema**: es la única dimensión que produce acceso
  > indebido en una clínica multisede, y se anulaba con un campo del cuerpo.
  > Concedérselo a sí mismo ya lo impedía `CANNOT_GRANT_TO_SELF`
  > (`user_role_grant_no_self_grant`); hacerlo a una segunda cuenta, no.
  >
  > **Los dos extremos, como ST-047.** El `PUT` fija el conjunto entero: enviar
  > sólo las concesiones de la sede propia **revocaría en silencio** las de otra
  > sede, y dejar sin rol a la recepción de otra ciudad es tan suyo como
  > dárselo. Por eso se juzgan las concesiones que se fijan y las que se
  > reemplazan, y la consecuencia deliberada es que un alcance de una sede no
  > administra los roles de quien también los tiene fuera de él: eso es de la
  > dirección.
  >
  > **La concesión global sigue pudiéndolo todo.** `user:manage` con
  > `site_id IS NULL` —lo que `DEFAULT_ROLES` da a ADMIN— concede cualquier rol
  > en cualquier sede y el rol global. Lo que esto cierra es exactamente el caso
  > que nadie había decidido.
  >
  > **Lo que NO cambia.** `GET /users/:id/roles` sigue siendo `global`: leer qué
  > roles tiene una cuenta no escala nada, y esconder la mitad de sus
  > concesiones haría que la pantalla guardara un conjunto incompleto — que es
  > justo el borrado silencioso que este requisito impide.

- **AU-042** — CUANDO se sincronicen los permisos (`syncAuthorisation`) y la
  base no haya recibido todavía esta concesión, el sistema DEBERÁ conceder
  `background:write` a **todo** rol que tenga `record:write` —del sistema o
  propio de la clínica—, y DEBERÁ hacerlo **una sola vez por base**: un rol al
  que después se le quite NO DEBERÁ recuperarlo en ninguna sincronización
  posterior. DEBERÁ informar en la salida de qué roles lo recibieron.
  > **D-062, punto 2, consecuencia técnica (resuelta el 30-09-2026).** Registrar
  > alergias y antecedentes pasó de `record:write` a `background:write` en
  > `feat/f03-preparacion` (EN-164). D-012 sólo reparte un código **nuevo**, y
  > sólo a los roles **del sistema**: un rol propio que registraba alergias
  > perdió ese registro al desplegar. El argumento de D-012 —«nadie pudo
  > revocar un código que no existía»— cubre también esto: tener
  > `record:write` ya era registrar alergias.
  >
  > **Por qué una fila y no la regla de D-012.** `background:write` ya existe
  > en toda base sincronizada desde aquella rama, así que para D-012 no es
  > nuevo. Y repartirlo en cada sincronización devolvería lo que una clínica
  > quitó, que es lo que D-012 prohíbe. «Una vez» lo recuerda
  > `authorisation_one_off`, escrita en la misma transacción que la concesión.
  >
  > **Lo que no cambia:** la tercera regla de D-012 sigue siendo estrecha; esto
  > no la amplía, es una concesión fechada con su propia memoria.
  >
  > **Lo que cuesta:** la **primera** sincronización no distingue «nunca lo
  > tuvo» de «se lo quitaron» antes de que existiera la fila. Un rol que
  > recibió `background:write` por D-012 y lo perdió a mano entre
  > `feat/f03-preparacion` y este despliegue lo recupera una vez. Ninguna
  > instalación fuera de desarrollo corrió aquella rama.
  >
  > **Lo que no cubre:** un rol propio creado **después** con `record:write` y
  > sin `background:write` no lo recibe: la concesión ya se hizo. Qué hacer con
  > él es D-071.
- **AU-053** — CUANDO se sincronicen los permisos y la base no haya recibido
  todavía esta concesión, el sistema DEBERÁ conceder `record:protected` a
  **todo** rol que tenga `record:sign` —del sistema o propio de la clínica—,
  **una sola vez por base**, con su fila en `authorisation_one_off`; un rol al
  que después se le quite NO DEBERÁ recuperarlo, y uno sin `record:sign` NO
  DEBERÁ recibirlo. DEBERÁ informar en la salida de qué roles lo recibieron.

  > **D-188 §6 (aceptada por el autor el 08-10-2026,
  > `feat/f04-tamizaje-y-cierre-pendientes`).** La firma de la 002 exige el
  > tamizaje respondido (EN-240) y el tamizaje se lee y se escribe con
  > `record:protected`. D-012 sólo dio el código nuevo a `MEDICO`: un rol
  > propio que firma la 002 —«Odontólogo»— no podía dar el alta. Quien firma
  > la 002 ya tenía que responderlo; nadie decidió quitárselo.
  >
  > **En la sincronización y no en una migración, como AU-042.** En una base
  > nueva la migración corre antes de que existan el permiso y los roles, y en
  > una sin `record:protected` el código lo crearía la sincronización después
  > de la migración, que ya no concedería nada. La fila
  > `record-protected-to-record-signers` es el «una vez».
  >
  > **Lo que no cubre**, como AU-042: un rol propio creado **después** con
  > `record:sign` no lo recibe; se reparte desde Roles. `ADMIN` no firma la
  > 002 y no lo recibe (D-188 §1).

- **AU-059** — El sistema DEBERÁ traer de fábrica el rol **«Dirección
  médica»** (`DIRECCION_MEDICA`) con `record:consent-rule`,
  `certificate:revoke-any` y `billing:read`, y ningún otro permiso; DEBERÁ
  crearlo al sincronizar una base que no lo tenga, **sin concederlo a ninguna
  cuenta**; y NINGÚN otro rol de fábrica DEBERÁ llevar `record:consent-rule`
  ni `certificate:revoke-any`.
  > **D-199.1, aceptada por el autor el 09-10-2026.** El anexo del A.M. 5316
  > (punto 4) deja la aprobación de los contenidos del 024 al _«director/a
  > médico o la instancia responsable de temas de calidad»_, y D-105 §2 le da
  > la anulación de certificados ajenos. Las dos llaves existían como permisos
  > que ningún rol traía: la clínica tenía que armar el rol a mano. Con el rol
  > de fábrica sólo lo asigna. **Sin usuarios** porque quién dirige lo decide
  > la clínica; y es un rol para **sumar** al de médico (`billing:read` abre
  > la ficha de la prestación donde va la marca), no para sustituirlo.
  >
  > Los roles son datos (AU-030): sin migración, lo crea la sincronización de
  > permisos como a los demás roles de fábrica, y la clínica lo edita o lo
  > desactiva como cualquiera.

### Recuperación del segundo factor (REQ-154, D-014)

- **AU-035** — CUANDO quien tenga el permiso `user:reset-mfa` lo pida sobre otra
  cuenta, el sistema DEBERÁ retirarle el segundo factor y sus códigos de
  respaldo, de modo que pueda volver a matricularlo; y DEBERÁ registrarlo en la
  bitácora con autor, sujeto e instante. El permiso NO DEBERÁ venir concedido a
  ningún rol de fábrica.

  > **POR QUÉ ES UN PERMISO PROPIO Y NO PARTE DE `user:manage`.** Quien reinicia
  > el segundo factor de un médico le quita la única barrera que queda entre una
  > contraseña y su firma. Si además puede invitarle de nuevo (AU-021), puede
  > entrar como él y firmar en su nombre: el no repudio de la bitácora —que es
  > la evidencia principal ante la SPDP (REQ-110)— se apoya en que eso no ocurra
  > por herencia. Por eso la instalación tiene que **concederlo explícitamente a
  > alguien**, como cualquier permiso de riesgo, en vez de que aparezca
  > encendido dentro del rol de administración (decisión del usuario, D-014).
  >
  > **POR QUÉ EXISTE.** Sin él, quien pierde el teléfono y los códigos depende
  > de un administrador tocando la base a mano. La revisión adversarial del
  > 13-08-2026 lo agravó: como los códigos se entregan una sola vez y no hay
  > regeneración, **perder la respuesta HTTP de `mfa/confirm` deja la cuenta con
  > segundo factor y diez códigos que nadie vio**. Un corte de red bastaba para
  > dejar fuera a un médico.
  >
  > **NO ES UN CAMBIO DE CONTRASEÑA.** Retira el factor y nada más: la persona
  > sigue necesitando su contraseña para entrar, y vuelve a matricular el
  > segundo factor ella misma. Quien reinicia nunca conoce ninguna credencial.

- **AU-036** — CUANDO se reinicie el segundo factor de una cuenta, el sistema
  DEBERÁ invalidar sus sesiones abiertas, por la misma razón que AU-023: si el
  factor deja de valer, las sesiones que se abrieron gracias a él tampoco.

  > **UNA SESIÓN ABIERTA SON DOS COSAS, Y AL PRINCIPIO SÓLO SE CERRABA UNA.**
  > La revisión adversarial del 13-08-2026 encontró que revocar la cadena de
  > refresco dejaba vivo el token de acceso —quince minutos por defecto— y que
  > `mfa/enroll` y `mfa/confirm` son alcanzables con él, porque por diseño no
  > comprueban permiso: quien no ha terminado de autenticarse es justo quien
  > está matriculando un factor. Como el reinicio deja la cuenta **sin
  > matricular a propósito**, quien tuviera la sesión anterior podía matricular
  > su propio autenticador en la cuenta recién devuelta y llevarse el lote de
  > códigos de respaldo. Desde entonces el guardia comprueba en cada petición
  > que la familia del token siga viva, así que la revocación cierra las dos
  > mitades; un token de una sesión cerrada responde `SESSION_REVOKED`.
  >
  > **VALE PARA TODA REVOCACIÓN, no sólo para ésta.** `PASSWORD_CHANGE` y
  > `ACCOUNT_DEACTIVATED` (AU-023) tenían la misma cola y la pierden por el
  > mismo cambio. La única excepción es el token de reto de segundo factor, que
  > no tiene fila de refresco por construcción: sólo abre el flujo de MFA y sólo
  > se obtiene presentando la contraseña.

- **AU-037** — CUANDO alguien con sesión completa pida cambiar su segundo factor
  y presente un código válido del factor **ACTUAL** —un TOTP o un código de
  respaldo, que se gasta—, el sistema DEBERÁ dejarle matricular uno nuevo; y
  CUANDO confirme el nuevo, DEBERÁ sustituir el secreto anterior y **emitir un
  lote de códigos de respaldo nuevo**, invalidando el viejo. Un intento con un
  código inválido DEBERÁ contar para el bloqueo igual que cualquier otro fallo
  del segundo factor (AU-003).

  > **NO ES UN REINICIO, Y POR ESO ES SEGURO.** Reiniciarse a uno mismo está
  > prohibido (`CANNOT_RESET_OWN_MFA`) porque la sesión completa ya prueba que
  > el factor funcionó: sólo serviría para que alguien con un portátil ajeno
  > desbloqueado retirase la protección. Esto exige **poseer justo lo que se va
  > a sustituir**, así que quien robó la sesión no puede hacerlo, y quien perdió
  > el teléfono tampoco — ése tiene AU-005 y AU-035.
  >
  > **POR QUÉ HACE FALTA.** Sin este camino, cambiar de teléfono —una tarea
  > rutinaria— obliga a pedirle a alguien el permiso `user:reset-mfa`. Y un
  > permiso de riesgo que se necesita a diario acaba concedido a media clínica,
  > que es exactamente lo que AU-035 existe para evitar (D-015).
  >
  > **EL SECRETO VIEJO SIGUE VALIENDO HASTA QUE SE CONFIRME EL NUEVO.** Si se
  > retirase al empezar, una rematrícula abandonada a la mitad —se cierra la
  > pestaña, falla el escaneo— dejaría a la persona sin ningún factor y sin
  > sesión con la que arreglarlo. Es el mismo fallo que la revisión adversarial
  > encontró en AU-005 con la respuesta perdida, y aquí se evita por diseño.
  >
  > **NO CIERRA LAS SESIONES**, a diferencia de AU-035: no hay nadie de quien
  > desconfiar — la persona acaba de demostrar que es ella.
  >
  > **CUÁNDO SE OFRECE ESTE CAMINO Y NO EL DE AU-005** lo decide el `mfaEnabled`
  > de la sesión, descrito en la nota de AU-005. La pantalla enseña **una sola**
  > de las dos acciones, nunca las dos.

---

### Editar en el sitio (D-126, D-127, D-128)

- **AU-048** — CUANDO un administrador pulse «Desactivar» en una cuenta, la
  pantalla DEBERÁ pedir **una** confirmación que diga la consecuencia —la
  persona deja de entrar y se cierran sus sesiones abiertas—, sin pedir motivo.
  Activarla NO DEBERÁ pedir confirmación.
  > AD-1. Desactivar cierra sesiones ajenas (AU-023): tiene efecto, así que
  > D-126.2 pide una confirmación por si se pulsó por error.
- **AU-049** — CUANDO se retire un rol concedido, la pantalla DEBERÁ pedir
  **una** confirmación que nombre el rol y su alcance; conceder NO DEBERÁ
  pedirla. Y el alcance de sede de un rol concedido DEBERÁ poder cambiarse
  desde su fila en un solo gesto («Editar»), que reemplaza la concesión por la
  del alcance nuevo en la misma petición (`PUT /auth/users/{id}/roles`), con
  las reglas de AU-038.
  > AD-2 y la mitad de AD-8. Antes, cambiar de «Sede Norte» a «Todas las
  > sedes» era retirar y volver a conceder: dos gestos y un instante en que la
  > persona no tenía el rol.
- **AU-068** — CUANDO se pida la vista previa de un conjunto de concesiones
  para una cuenta (`POST /auth/users/{id}/roles/attendance-impact`, con el
  mismo cuerpo que el `PUT`), el sistema DEBERÁ devolver las sedes donde su
  profesional atiende en las que la cuenta puede atender hoy y dejaría de
  poder con ese conjunto (la regla de AG-218), cada una con sus citas
  pendientes allí —con paciente, sin liberar: en `BOOKED` o `CONFIRMED` desde
  el inicio del día clínico (America/Guayaquil) del reloj de la aplicación, y
  aparte las `CHECKED_IN` o `IN_PROGRESS` de cualquier hora—, y NO DEBERÁ
  escribir nada; SI el conjunto pedido o las concesiones actuales tocan una
  sede fuera del alcance de quien llama, ENTONCES DEBERÁ rechazarlo con
  `SITE_SCOPE_DENIED`, como el `PUT` (AU-038); y la pantalla, al retirar un
  rol o cambiar su sede, DEBERÁ decirlo antes de guardar y NO DEBERÁ dejar
  confirmar mientras no sepa la respuesta. CUANDO se reemplacen las
  concesiones de una cuenta (`PUT /auth/users/{id}/roles`), el sistema DEBERÁ
  publicar, después de confirmar la escritura, el aviso en vivo `agenda` de
  cada sede donde atiende su profesional que alcanza una concesión que entró
  o salió de un rol activo con `record:write` —la de una sede, esa sede; la de
  toda la clínica, todas las suyas—, y NO DEBERÁ publicarlo en ninguna otra
  ni cuando no cambie ninguna concesión así.
  > Origen: D-367 §2 (24-11-2026). Avisa y no impide: quitar una sede es una
  > decisión del administrador; las citas no se tocan, se cuentan para que
  > alguien llame a esos pacientes. Afinado el 25-11-2026 (D-376 §1): quitar
  > «Médico» en una sede era la vía más corriente y la agenda abierta no se
  > enteraba hasta el foco.
- **AU-074** — CUANDO se vaya a desactivar una cuenta (AU-048), la pantalla
  DEBERÁ pedir la vista previa de AU-068 con el conjunto vacío —una cuenta
  desactivada no tiene concesiones vivas— y decir en la confirmación, por
  sede, las citas pendientes que se quedarían sin quien las atienda, con un
  enlace a ellas (AG-220); NO DEBERÁ dejar confirmar mientras no sepa la
  respuesta, y NO DEBERÁ impedir la desactivación. CUANDO se desactive o se
  reactive una cuenta, el sistema DEBERÁ publicar, después de confirmar la
  escritura, el aviso en vivo `agenda` de cada sede donde atiende su
  profesional, y NO DEBERÁ publicarlo en ninguna otra.
  > Origen: D-368 §4 (24-11-2026). Mismo cálculo que AU-068, sin ruta nueva.
  > Afinado el 25-11-2026 (D-374 §4): la agenda abierta no se enteraba del
  > cambio hasta el foco o el minuto.
- **AU-075** — CUANDO se pida la vista previa de un cambio de un rol
  (`POST /auth/roles/{id}/attendance-impact`, con `active` y/o
  `permissionCodes` propuestos), el sistema DEBERÁ devolver, por sede, cuántos
  profesionales dejarían de poder atender allí (la regla de AG-218) porque el
  rol deja de estar activo o de llevar `record:write`, y sus citas pendientes
  —como AU-068—, con los totales; NO DEBERÁ contar a quien sigue pudiendo
  atender por otra concesión, NI devolver pacientes, NI escribir nada; y la
  pantalla, al desactivar el rol o quitarle `record:write`, DEBERÁ decirlo
  antes de guardar, con un enlace a las citas (AG-220), sin impedirlo.
  CUANDO un rol con `record:write` se desactive o lo pierda —o uno activo lo
  recupere, o uno que lo lleva se reactive—, el sistema DEBERÁ publicar,
  después de confirmar la escritura, el aviso en vivo `agenda` de cada sede
  donde atiende un profesional que tiene concesión vigente de ese rol en esa
  sede o en toda la clínica, y NO DEBERÁ publicarlo en ninguna otra ni por un
  cambio del rol que no toque si atiende.
  > Origen: D-368 §4 (24-11-2026). Desactivar «Médico» deja sin cupos a todos
  > los médicos a la vez: el aviso es el número de profesionales y citas.
  > Afinado el 25-11-2026 (D-374 §4): la agenda abierta se entera al momento.
- **AU-050** — MIENTRAS una cuenta tenga la primera credencial pendiente
  (nunca ha entrado), el sistema DEBERÁ permitir corregir su **correo**
  (`PATCH /auth/users/{id}` con `email`), con la misma validación y unicidad que
  al crearla (`EMAIL_ALREADY_REGISTERED`), anular la invitación viva y enviar
  una nueva al correo corregido (AU-027), y decir en la respuesta si salió
  (`invitationSent`). SI la cuenta ya entró, ENTONCES DEBERÁ rechazar el cambio
  de correo con `ACCOUNT_EMAIL_FIXED`.
  > AD-8. El caso que lo hace urgente es el correo mal tecleado al dar de alta:
  > la invitación está en el buzón de un desconocido. **Sólo antes del primer
  > acceso** (revisión del 06-10-2026): la invitación se puede reemitir a una
  > cuenta con contraseña, así que un correo que el administrador pudiera
  > cambiar sería un camino para quedarse con la cuenta de un médico y firmar
  > por él. Cómo cambiar el correo de quien ya entró queda en D-150.3. La
  > versión anterior la guarda la bitácora (AU-052), no `record_version`: esa
  > tabla archiva la fila entera, y la de la cuenta lleva la contraseña y el
  > secreto del segundo factor (AU-025).
- **AU-051** — El sistema DEBERÁ permitir corregir el **código** de un rol
  propio (`PATCH /auth/roles/{id}` con `code`), con la unicidad de
  `ROLE_CODE_DUPLICATE`; el de un rol del sistema NO DEBERÁ cambiar
  (`SYSTEM_ROLE_PROTECTED`, `trg_role_protect_system`).
  > AD-8. Las concesiones y los permisos apuntan al rol por su id, así que el
  > código de un rol propio es una etiqueta: corregirlo no mueve nada.
- **AU-052** — Toda edición de una cuenta o de un rol DEBERÁ dejar en
  `access_audit` el **antes y el después** de los campos editados (nombre,
  apellido, cédula, correo; código, nombre, descripción, activo), y NO DEBERÁ
  llevar nunca la contraseña, su hash ni el secreto del segundo factor.
  > AD-10 y el «valor anterior» que AU-025 pedía y nadie guardaba. La lista
  > blanca `access_audit_payload_only_for_declared_resources` admite `auth`
  > desde `admin_edit_in_place` (D-150).

### El canal de avisos en vivo (D-187)

- **AU-054** — CUANDO una sesión completa —segundo factor hecho, familia
  abierta (AU-036, AU-040)— con `record:read` en alguna sede pida
  `GET /events`, el sistema DEBERÁ abrir un flujo de eventos del servidor
  (`text/event-stream`) y DEBERÁ enviar por él un latido al menos cada 25
  segundos, que lleve la hora del servidor y si el bus de avisos está sordo
  (AU-058); DEBERÁ admitir como mucho **5** flujos abiertos por persona,
  cerrando el más antiguo, y DEBERÁ terminarlos todos al apagarse la API; SI la petición no trae una sesión válida ENTONCES DEBERÁ
  rechazarla como cualquier otra ruta (401) sin abrir el flujo, y SI la sesión
  no tiene `record:read` en ninguna sede, con `PERMISSION_DENIED`.
  > **El token va en la cabecera `Authorization`, como en el resto de la API,
  > y no en una cookie ni en la URL.** D-187 decía «la misma cookie de
  > sesión», pero la única cookie de esta API es la de renovación (AU-004),
  > que no autentica ninguna otra ruta; y un token en la URL acaba en los
  > registros de cualquier proxy. La interfaz abre el flujo con `fetch`
  > (el paquete `eventsource`, que deja poner cabeceras), y así pasa por los
  > MISMOS guardas que cualquier petición: no hay una segunda puerta.
  > `record:read` porque el único aviso de este paso es el de los críticos
  > (ORD-164); el paso 2 (agenda, tableros) tendrá que ampliar la ruta.
  >
  > **Afinado el 08-10-2026** (`feat/avisos-en-vivo-pantallas`): donde dice
  > «`record:read` en alguna sede» se lee «**el permiso de alguno de los tipos
  > de aviso** en alguna sede» —`record:read`, `agenda:read`,
  > `agenda:board:public` o `billing:read`, los que declara
  > `LIVE_EVENT_PERMISSION`—, comprobado al abrir y en cada latido. Recepción,
  > caja y la pantalla de sala no tienen `record:read`. Sin ninguno, sigue el
  > `PERMISSION_DENIED`. La ruta lo declara con `@RequirePermission` en su
  > forma «cualquiera de».
- **AU-055** — Un aviso DEBERÁ llevar sólo **qué cambió**: su tipo y la sede
  donde cambió; NO DEBERÁ llevar ningún dato clínico ni personal —ni paciente,
  ni valor, ni analito, ni nombre—. La pantalla que lo recibe vuelve a pedir lo
  suyo por la API de siempre, que aplica permisos, alcance y bitácora.
  > D-187 §2 y la LOPDP (minimización): un aviso que viaja a una sesión que
  > no debía verlo no le enseña nada. El tamizaje de violencia no se anuncia.
- **AU-056** — MIENTRAS el flujo esté abierto, el sistema DEBERÁ entregar a
  la sesión sólo los avisos de las sedes donde tiene el permiso que declara el
  tipo del aviso, con los permisos resueltos de nuevo en cada latido; un tipo
  de aviso sin permiso declarado NO DEBERÁ poder publicarse.
  > El mismo alcance por sede que una lectura (AU-011, ADR-007): el médico de
  > la sede B no se entera de que en la sede A entró un crítico. Resolverlo en
  > cada latido es lo que hace el guarda en cada petición: un permiso quitado
  > al rol deja de recibir sin esperar a que caduque nada. Lo que el token
  > lleva —qué roles en qué sedes— cambia, como en el guarda, al renovarse
  > (como mucho 15 minutos, ADR-007); el aviso no lleva dato, y la lectura que
  > provoca sí pasa por la concesión vigente.
- **AU-057** — El sistema DEBERÁ cerrar el flujo cuando caduque el token de
  acceso con que se abrió, y en el primer latido tras cerrarse, revocarse o
  caducar la sesión.
  > Sin esto, un canal abierto sobreviviría al «Cerrar sesión» y a la
  > desactivación de la cuenta: la mitad de sesión que AU-036 cerró en las
  > peticiones. Al cortarse, la interfaz renueva y vuelve a abrir, y los
  > guardas deciden de nuevo.
- **AU-058** — CUANDO esté configurado `REDIS_URL`, un aviso publicado en una
  instancia de la API DEBERÁ llegar a los flujos abiertos en todas, por el
  canal de Redis `LIVE_EVENTS_CHANNEL`; SI Redis no responde ENTONCES la
  escritura que originó el aviso NO DEBERÁ fallar ni deshacerse, el aviso
  DEBERÁ llegar al menos a los flujos de la propia instancia, y los latidos
  DEBERÁN decir que el bus está sordo; y CUANDO Redis vuelva, cada flujo
  DEBERÁ recibir `resync` para que su pantalla relea todo. Sin `REDIS_URL`,
  los avisos DEBERÁN circular dentro de la propia instancia.
  > El aviso es una comodidad sobre la verdad, que está en la base: perderlo
  > deja la pantalla como hoy, con su sondeo de respaldo (ORD-166). Dejar sin
  > guardar un aviso de crítico porque Redis no contestó sería al revés.
  > El canal es configurable porque el pub/sub de Redis no distingue bases
  > lógicas: dos instalaciones sobre un mismo Redis se oirían entre sí.
  > _(Revisión clínica de la rama, G1: un canal abierto y sordo dejaba la
  > pantalla en el respaldo de 5 minutos sin saberlo; ahora lo sabe y vuelve
  > al minuto.)_
- **AU-060** — CUANDO el asistente tenga listo un borrador
  (`assistant-draft`) o una propuesta (`assistant-proposal`), el sistema
  DEBERÁ entregar el aviso sólo a los flujos de las personas a quienes va
  dirigido (`userIds`) y que tengan `record:write` en la sede del aviso; SI el
  aviso no nombra destinatarios ENTONCES NO DEBERÁ poder publicarse ni llegar
  a nadie. Como todo aviso (AU-055), DEBERÁ llevar sólo su tipo y su sede.
  > Dirigido y no a la sede: un borrador es de quien lo pidió, y despertar las
  > pantallas de todos los médicos de la sede sería ruido y, en una sede
  > pequeña, decir quién está consultando. `record:write` porque lo que la
  > pantalla relee al oírlo es contenido clínico por escribir; el permiso
  > `assistant:use` llega con A3 (`PLAN-ASISTENTE-IA.md` §7), que decidirá si
  > lo exige también aquí.
  > Con `record:write` en `LIVE_EVENT_PERMISSION`, ese permiso solo ya abre
  > el canal (AU-054 afinado). Con los roles de fábrica no cambia nada:
  > quien lo tiene —`MEDICO`, `ADMIN`— tiene también `record:read`. Un rol
  > propio con `record:write` y sin lectura abre el canal y oye sólo sus
  > propios avisos del asistente (revisión de seguridad de la rama, B1).

### Respuestas sin caché (REQ-118, REQ-116)

- **AU-061** — El sistema DEBERÁ responder con `Cache-Control: no-store` a
  toda petición que llegue al controlador de una ruta, también cuando éste
  responda con un error, salvo en las rutas declaradas con
  `@AllowHttpCache()`, que DEBERÁN responder `Cache-Control: no-cache`
  (se puede guardar, pero se revalida cada vez); una ruta que
  declare su propia `Cache-Control` DEBERÁ conservarla, y ésta DEBERÁ incluir
  `no-store`. Las únicas rutas
  declaradas con `@AllowHttpCache()` DEBERÁN ser `GET /public/tariff` y
  `GET /events`, y la segunda DEBERÁ llevar `no-cache` también en la cabecera
  con que se abre el flujo.
  > Segunda excepción (D-426 B, 03-12-2026): `GET /events` no lleva datos
  > clínicos ni personales, sólo qué cambió y en qué sede (AU-055), así que
  > `no-store` no protege nada; y Chromium marca `ERR_ABORTED` el cierre normal
  > de un flujo respondido con `no-store` (aislado con un servidor mínimo en
  > `evidencias/fix-peticiones-en-rojo/`). Nest escribe su propia cabecera en
  > `writeHead`, por eso la excepción también la corrige ahí.
  > Cerrado por defecto y no por prefijo: la consulta, la historia, el
  > paciente y el token de acceso (RFC 6749 §5.1) viajan en respuestas, y una
  > lista de «las rutas que lo necesitan» se queda corta el día que se añade
  > una —ya pasó: el asistente lo llevaba y la nota no—. La excepción es lo
  > raro, así que es lo que se declara: sólo lo que no es de nadie y es para
  > cualquiera, el tarifario de la pared. Y `no-cache`, no sin cabecera: sin
  > ella un proxy la guarda el plazo que tenga configurado y la sala vería
  > precios que ya no rigen (LOS art. 184); con `no-cache` y el `ETag` de
  > Express, la pantalla recibe un 304 mientras no cambie, y lo nuevo en
  > cuanto se publique (revisión de la rama). Los rechazos de los guards
  > (401, 403, 429) llegan antes y no llevan datos.
  > Fuentes: OWASP REST Security Cheat Sheet («Security headers»),
  > RFC 9111 §5.2.2.5.

### Topes de tiempo, consultas lentas y límite de intentos (REQ-198, ADR-016)

- **AU-062** — Toda conexión del pool de la API a PostgreSQL DEBERÁ empezar con
  `statement_timeout`, `lock_timeout` e `idle_in_transaction_session_timeout`
  fijados (por defecto **10 s**, **3 s** y **30 s**; `DB_STATEMENT_TIMEOUT_MS`,
  `DB_LOCK_TIMEOUT_MS`, `DB_IDLE_IN_TRANSACTION_TIMEOUT_MS`), de modo que una
  sentencia que pase su tope se cancele **en la base**; su pool DEBERÁ tener
  un máximo declarado (por defecto **15**, `DB_POOL_MAX`) y una petición NO
  DEBERÁ esperar una conexión libre más de **5 s**
  (`DB_POOL_CONNECTION_TIMEOUT_MS`); la cola de trabajos (pg-boss) DEBERÁ
  usar un pool propio de como mucho **4** (`DB_QUEUE_POOL_MAX`). Lo que
  necesite más tiempo en una sentencia —las purgas diarias de retención, el
  borrado de transcripciones— DEBERÁ pedirlo dentro de su transacción
  (`SET LOCAL statement_timeout`), nunca subir el tope de todas. El pool de
  pg-boss queda fuera de los topes: sólo consulta y reserva trabajos, y el
  trabajo corre en el pool de la API.
  > El interceptor de 15 s corta la respuesta, no la consulta: sin tope en la
  > base, cinco o seis consultas atascadas agotaban el pool y la API dejaba
  > de responder, `/health` incluido (BT-01, BT-02).
- **AU-063** — CUANDO la base cancele una sentencia por su tope (`57014`),
  rechace esperar un bloqueo (`55P03`) o una transacción interactiva pase su
  plazo (`P2028`), la API DEBERÁ responder **503** RFC 9457 con código
  `DATABASE_BUSY` y `Retry-After`; CUANDO la espera de una conexión libre se
  acabe o la base cierre una transacción ociosa, DEBERÁ responder **503**
  `DATABASE_UNAVAILABLE`. Nunca 500, y sin nada de la sentencia ni de sus
  valores.
- **AU-064** — La emisión de una factura DEBERÁ correr en una transacción
  que espere su conexión como mucho **2 s** y dure como mucho **10 s**;
  CUANDO se pase, o un bloqueo del punto de emisión, de la cuenta o de sus
  cargos no llegue a tiempo (lo acotan `lock_timeout` y `statement_timeout`
  de AU-062: el plazo de la transacción no interrumpe una sentencia en curso), NO DEBERÁ quedar factura ni cargo cambiado y la
  caja DEBERÁ recibir `503 DATABASE_BUSY` (AU-063).
  > Con dos cajeros en el mismo punto de emisión, la segunda espera el
  > bloqueo; con el plazo de 5 s de Prisma, P2028 salía como «el sistema se
  > rompió» cuando era una espera que se puede repetir (BC-12).
- **AU-065** — Toda ruta que espere dentro de la petición un trabajo con
  límite propio mayor que el plazo general (15 s) DEBERÁ declarar con
  `@Timeout` un plazo mayor que ese límite: las lecturas del asistente
  (diagnóstico, receta, órdenes e indicaciones al paciente, 90 s → 95 s;
  preguntas de la nota, 45 s → 50 s; preparación, dictado de signos), la
  firma que espera la transcripción, el borrado de transcripciones (60 s) y
  la copia certificada de la historia (60 s). Un límite `*_LIMIT_MS` nuevo de
  más de 15 s en un servicio de aplicación DEBERÁ tener su ruta en esa lista,
  o constar como trabajo que no se espera en la petición (el borrador, que
  responde 202), para que el médico no reciba un 408 de un trabajo que sigue
  y se cobra.
- **AU-066** — CUANDO una consulta de la API tarde más de **500 ms**
  (`DB_SLOW_QUERY_MS`), el sistema DEBERÁ dejar en el log un aviso
  `slow query` con su duración y el texto de la sentencia con sus literales
  reemplazados por `?`, y NO DEBERÁ registrar sus parámetros (REQ-116). El
  log de consultas lentas del servidor PostgreSQL de producción
  (`log_min_duration_statement`) NO DEBERÁ escribir los parámetros de la
  sentencia (`log_parameter_max_length=0`, también en los errores).
- **AU-067** — CUANDO `REDIS_URL` esté configurado, el límite de peticiones
  —el de entrar (10 por minuto y dirección) incluido— DEBERÁ contarse en
  Redis, con un espacio de nombres propio de la instalación, de modo que dos
  procesos sumen sus intentos (ventana fija por clave: en el borde de dos
  ventanas caben hasta el doble, como un bloqueo que dura una ventana);
  SI Redis no responde, el límite DEBERÁ seguir
  contando en la memoria del proceso y decirlo en el log, nunca dejar de
  responder ni de limitar. `GET /health` NO DEBERÁ ser alcanzable desde
  fuera del servidor (Caddy responde 404); la sonda pública es `GET /ping`,
  sin E/S.

### La latencia medida (REQ-200, auditoría A6)

- **AU-085** — CUANDO la API termine de responder una petición, o el cliente
  la abandone antes, el sistema DEBERÁ sumar su duración al histograma
  `http_server_request_duration_seconds`, etiquetado con el método, la
  **plantilla** de la ruta (`/api/v1/patients/:id`, nunca la URL con sus
  valores) y la clase del estado (`2xx` a `5xx`, o `aborted`). Las rechazadas
  antes del controlador (401, 403, 429) también DEBERÁN contarse; una petición
  que llegue al router y no case con ninguna ruta —la que responde el comodín
  de 404 de NestJS— DEBERÁ contarse como `unmatched`, la que se responda
  antes de elegir ruta (cuerpo demasiado grande o mal formado, un middleware
  que responde, rutas fuera de `/api`) como `pre_route`, y un método
  fuera de los de HTTP como `OTHER`, para que nada que venga de fuera cree
  series nuevas. Ninguna etiqueta NO DEBERÁ llevar un valor de la petición
  (REQ-116). Los límites del histograma DEBERÁN incluir los de los SLO de
  `DESPLIEGUE.md` §11 (0,3 · 0,5 · 0,8 · 1 · 1,5 · 2 s).
  > Un middleware al cerrar la respuesta y no un interceptor: el interceptor
  > corre después de los guards y no ve los 401, 404 ni 429, justo lo que
  > delata un ataque o un pool atascado.
- **AU-086** — La medición DEBERÁ incluir las métricas del proceso de Node
  (memoria, CPU, retraso del event loop) y las del pool de la API a
  PostgreSQL leídas en el momento de pedirlas: conexiones en uso y libres
  (`db_pool_connections{state="used"|"idle"}`), su tamaño
  (`db_pool_max_connections`) y consultas esperando una
  (`db_pool_waiting_clients`).
- **AU-087** — `GET /api/v1/metrics` DEBERÁ responder la medición en el
  formato de texto de Prometheus SÓLO CUANDO esté configurado
  `METRICS_TOKEN` (32 caracteres o más) y la petición lo presente como
  `Authorization: Bearer`, comparado en tiempo constante. SI no está
  configurado —o está vacío—, DEBERÁ responder 404 a cualquiera; SI la credencial falta o no
  coincide, 401. NO DEBERÁ aceptar en su lugar la sesión de un usuario, ni
  contar para el límite de peticiones, ni aparecer en el OpenAPI, ni dejar
  una línea de acceso en el log por cada lectura. Sin token, la API NO
  DEBERÁ recoger las métricas del proceso ni del pool. Caddy
  DEBERÁ responder 404 a esa ruta desde fuera del servidor, como a
  `/health` (AU-067).
- **AU-088** — Una migración DEBERÁ crear la extensión `pg_stat_statements`
  en la base, y DEBERÁ aplicarse también en un servidor que no la cargue al
  arrancar (el de desarrollo compartido, hasta que el autor lo recree): la
  extensión se crea igual y su vista responde en cuanto PostgreSQL arranque
  con `shared_preload_libraries=pg_stat_statements`, sin otra migración.

### Los secretos de la instalación (REQ-201, ADR-004 §Custodia)

Los secretos son `JWT_PRIVATE_KEY`, `MFA_ENCRYPTION_KEY`, `METRICS_TOKEN`,
`S3_SECRET_KEY`, `IDENTITY_LOOKUP_DIGEST_KEY`, `IDENTITY_PROVIDER_API_KEY`,
`ASSISTANT_GEMINI_API_KEY`, `ASSISTANT_ANTHROPIC_API_KEY`,
`ASSISTANT_OPENAI_API_KEY`, `ASSISTANT_AI_SERVICE_SECRET` y
`ASSISTANT_AUDIO_KEY`. `JWT_PUBLIC_KEY` no es secreta, pero también puede
llegar por archivo: un PEM en una variable obliga a escribir los saltos de
línea como `\n`.

- **AU-089** — Para cada secreto, y para `JWT_PUBLIC_KEY`, la API DEBERÁ
  aceptar `<NOMBRE>_FILE` con la ruta de un archivo, leerlo una sola vez al
  arrancar y usar su contenido, sin la marca BOM ni el espacio en blanco
  final, como `<NOMBRE>`. Un archivo vacío DEBERÁ valer como la variable sin
  declarar (`KEY=`), y el error de un secreto obligatorio así DEBERÁ nombrar
  el `<NOMBRE>_FILE` vacío. SI llegan `<NOMBRE>` y `<NOMBRE>_FILE` a la vez, o la ruta no es
  un archivo regular de hasta 64 KiB (un directorio, un dispositivo, una
  tubería), o no existe o no se puede leer, ENTONCES la API NO DEBERÁ
  arrancar —sin abrir lo que no sea un archivo regular—, y el mensaje DEBERÁ
  nombrar la variable y la ruta; la ruta, solo si parece una (AU-091: lo que
  se pegó en su lugar puede ser el propio secreto).
- **AU-090** — MIENTRAS `NODE_ENV` sea `production`, SI un secreto llega en
  línea (`<NOMBRE>` no vacío), ENTONCES la API NO DEBERÁ arrancar y el
  mensaje DEBERÁ decir que va por `<NOMBRE>_FILE`. En desarrollo y en
  pruebas el valor en línea DEBERÁ seguir valiendo: ningún `.env` de hoy deja
  de arrancar.
- **AU-091** — Ningún mensaje de configuración inválida NI línea de log
  DEBERÁ llevar el valor de un secreto ni el contenido de su archivo. El
  valor leído de un archivo NO DEBERÁ copiarse a `process.env`, de donde lo
  heredarían los procesos hijos y lo volcarían los reportes de error.
- **AU-092** — `deploy/docker-compose.prod.yml` DEBERÁ entregar a la API cada
  secreto como secreto de Docker, montado en `/run/secrets/` y nombrado por
  `<NOMBRE>_FILE`, y NO DEBERÁ declarar ninguno en línea en su `environment`:
  cada secreto, los de `clinica-ai` y las contraseñas de PostgreSQL y Redis
  DEBERÁN quedar ahí en blanco, para que `env_file` no los meta en el
  contenedor de la API aunque sigan en `.env`. `.env.production.example` NO
  DEBERÁ declarar ningún secreto de la API.

### Una sede no ve lo de otra (ADR-007, D-361 §8)

- **AU-069** — El filtro por sede de una consulta DEBERÁ construirse con una
  única función compartida (`siteWhere`, en `shared/authorisation`), y la
  conversión del alcance del rol a ese filtro con otra (`toSiteScope`); SI el
  alcance es una lista vacía, ENTONCES el filtro NO DEBERÁ devolver ninguna
  fila (nunca «todas las sedes»). Una prueba DEBERÁ fallar CUANDO un archivo
  fuera de `shared/` vuelva a escribir su propio filtro o su propia
  conversión.
- **AU-070** — MIENTRAS una cuenta tenga un permiso de lectura sólo en unas
  sedes, ninguna ruta `GET` que devuelva una lista NO DEBERÁ incluir en su
  respuesta una fila de otra sede. Las rutas que son de toda la clínica a
  propósito (catálogos, configuración, búsqueda de pacientes, lo que es de la
  persona y no de la visita) DEBERÁN constar en una lista con su motivo, y
  una ruta `GET` nueva que no esté en ella DEBERÁ entrar sola en la prueba.
- **AU-071** — CUANDO un método de un adaptador reciba la sede de la
  petición junto al identificador de la fila, el adaptador DEBERÁ aplicarla
  él mismo antes de leer o escribir lo que cuelga de esa fila (en la misma
  consulta o, si la fila no tiene la sede, comprobándola dentro de la misma
  transacción o antes de la lectura), aunque el servicio la haya comprobado
  antes: una fila de otra sede DEBERÁ dar «no encontrada» o ningún cambio.
- **AU-072** — CUANDO una cuenta con un permiso sólo en unas sedes pida,
  cambie o borre por su identificador una fila de otra sede (o una fila que
  cuelgue de ella), el sistema DEBERÁ responder 403 o 404 y NO DEBERÁ cambiar
  nada en la base. Las rutas que reciben a propósito el id de algo de toda la
  clínica (de la persona, del catálogo o de la configuración) DEBERÁN constar
  en una lista con su motivo, y una ruta nueva con parámetro de objeto DEBERÁ
  entrar sola en la prueba.
- **AU-073** — MIENTRAS una cuenta tenga un permiso de lectura en varias sedes
  y los de escritura sólo en unas, una escritura sobre una fila de una sede
  donde sólo lee DEBERÁ responder 403 o 404 sin cambiar nada, aunque la
  lectura de esa misma fila sí se le permita.
- **AU-076** — CUANDO una cuenta desactive, reactive, edite o reenvíe la
  invitación de otra cuenta, el sistema DEBERÁ exigirle `user:manage` en
  **todas** las sedes donde esa cuenta tiene concesiones vivas (y en toda la
  clínica SI alguna concesión es de toda la clínica); CUANDO cree, edite,
  borre o fije los permisos de un rol, DEBERÁ exigirle `user:manage` concedido
  en toda la clínica. SI no lo tiene, ENTONCES DEBERÁ responder 403
  `SITE_SCOPE_DENIED`, sin nombrar ninguna sede, y NO DEBERÁ cambiar nada.
  > Origen: D-375 §2 (25-11-2026). Una cuenta sin ninguna concesión viva no
  > es de ninguna sede: la administra quien tenga `user:manage` en alguna.
  > Fijar las concesiones ya era por sede (AU-038) y no cambia.
- **AU-077** — MIENTRAS una cuenta tenga `user:read` sólo en unas sedes, la
  lista de cuentas DEBERÁ traer sólo las que tienen alguna concesión viva en
  esas sedes o en toda la clínica, y las que no tienen ninguna; CUANDO pida
  los datos o las concesiones de una cuenta que no está en esa lista, el
  sistema DEBERÁ responder 404 como a una inexistente.
  > Origen: D-375 §4 (25-11-2026). Las cuentas sin concesión se ven para que
  > quien acaba de crear una pueda darle su rol.
- **AU-078** — CUANDO se fijen las concesiones de una cuenta y el resultado
  no deje ninguna viva habiendo alguna antes, el sistema DEBERÁ desactivar la
  cuenta en la misma transacción que retira las concesiones, cerrar sus
  sesiones (AU-023) y dejarlo en la bitácora como una desactivación.
  > Origen: D-378 §1 (25-11-2026). Una cuenta sin concesiones vivas no es de
  > ninguna sede (AU-076) y la administra cualquiera con `user:manage`: si
  > quedara activa, Sur la vaciaría y Norte podría reinvitarla. Un profesional
  > sin sedes, igual (ST-058).
- **AU-079** — CUANDO se fijen las concesiones de una cuenta y el cambio sólo
  **retire** concesiones, el sistema DEBERÁ exigir `user:manage` sólo en las
  sedes de las que retira (en toda la clínica SI retira una de toda la
  clínica), sin mirar las que quedan igual; CUANDO el cambio añada alguna,
  DEBERÁ seguir exigiéndolo en todas las sedes de lo que tiene y de lo que se
  le da (AU-038).
  > Origen: D-378 §2 (25-11-2026). Cada sede retira a tiempo el acceso a su
  > sede de quien también trabaja en otra (LOPDP), sin tocar lo de la otra y
  > sin poder dar nada fuera de su alcance.
- **AU-080** — CUANDO una cuenta reinicie el segundo factor de otra, el sistema
  DEBERÁ exigirle `user:reset-mfa` en todas las sedes donde esa cuenta tiene
  concesiones vivas, como AU-076; SI no lo tiene, ENTONCES DEBERÁ responder 403
  `SITE_SCOPE_DENIED` sin cambiar nada.
  > Origen: D-378 §4 (25-11-2026).
- **AU-081** — CUANDO se editen los datos de una cuenta que tiene ficha
  profesional, el sistema DEBERÁ exigir además `user:manage` en todas las
  sedes donde atiende esa ficha (`practitioner_site`, ST-057); SI no lo tiene,
  ENTONCES DEBERÁ responder 403 `SITE_SCOPE_DENIED` sin cambiar nada. Lo mismo
  DEBERÁ exigir cambiar la cédula desde la ficha profesional (ST-057), del otro
  lado: además de sus sedes, `staff:manage` en las de las concesiones de la
  cuenta. La lista de cuentas DEBERÁ decir si quien la pide puede editar los
  datos de cada una, sin decir en qué sedes atiende su ficha.
  > Origen: D-378 §5 (25-11-2026). El nombre y la cédula de la cuenta son los
  > del prescriptor en la receta (art. 5): no los cambia otra sede.
- **AU-082** — CUANDO se desactive una cuenta, se le reenvíe la invitación de
  acceso o se le reinicie el segundo factor, y la cuenta tenga ficha
  profesional, el sistema DEBERÁ exigir además el permiso de la ruta
  (`user:manage`, o `user:reset-mfa` para el segundo factor) en todas las sedes
  donde atiende esa ficha (`practitioner_site`), como AU-081; SI no lo tiene,
  ENTONCES DEBERÁ responder 403 `SITE_SCOPE_DENIED` sin cambiar nada. Lo mismo
  DEBERÁ exigir quitarle a esa cuenta su último rol, que la desactiva (AU-078).
  La lista de cuentas DEBERÁ decir si quien la pide puede reiniciar el segundo factor de
  cada una (y la de AU-081 vale también para desactivar y reinvitar), sin decir
  en qué sedes atiende su ficha.
  > Origen: D-380 §1 (25-11-2026). Desde Norte no se deja sin acceso a quien
  > atiende en Sur, ni sus citas de Sur sin quien las atienda.
- **AU-083** — CUANDO se lean los roles de una cuenta (su lista o la de
  cuentas), el sistema DEBERÁ traer con cada concesión de una sede el nombre de
  esa sede, aunque quien los lee no tenga `site:read` en ella.
  > Origen: D-380 §3 (25-11-2026). Quien sólo lee Norte veía «Sede no listada»
  > en el rol de Sur de una cuenta compartida.
- **AU-084** — CUANDO se reactive una cuenta que tiene ficha profesional, el
  sistema DEBERÁ exigir además `user:manage` en todas las sedes donde atiende
  esa ficha (`practitioner_site`), como AU-082; SI no lo tiene, ENTONCES DEBERÁ
  responder 403 `SITE_SCOPE_DENIED` y la cuenta DEBERÁ seguir desactivada. La
  marca de la lista de cuentas de AU-081 vale también para reactivar.
  > Origen: D-381 §1 (26-11-2026). Una cuenta vaciada por Sur o por toda la
  > clínica (AU-078) no es de ninguna sede: sin esto Norte la devolvía, y con
  > la ficha en Sur volvía a poder atender allí.

- **AU-098** — MIENTRAS la API se conecte con el rol `clinica_app` (o un
  miembro suyo), una sentencia sobre `agenda_entry`, `invoice`, `payment`,
  `cash_session` o `document_render` DEBERÁ leer, cambiar y borrar sólo filas
  de las sedes de su transacción (`app.site_ids`), y NO DEBERÁ escribir una
  fila en otra sede ni moverla a ella; SI la transacción no lleva sedes,
  ENTONCES NO DEBERÁ ver ninguna fila (nunca todas), aunque la conexión
  traiga un valor de antes.
  > Origen: D-361 §8 (23-11-2026). Las demás tablas siguen igual.
- **AU-099** — Las sedes DEBERÁN fijarse dentro de cada transacción
  (`set_config(…, true)`) y NO DEBERÁN sobrevivir a ella: una conexión que
  vuelve al pool NO DEBERÁ llevar a la siguiente transacción las sedes de la
  anterior, y dos peticiones simultáneas NO DEBERÁN compartir una sentencia
  (Prisma agrupa los `findUnique` de un mismo instante).
- **AU-100** — Las sedes de una petición DEBERÁN ser aquellas donde la cuenta
  tiene alguna concesión con permisos, y todas SI alguna es de toda la
  clínica; el filtro por permiso de AU-069 a AU-073 sigue aplicándose. Un
  trabajo en segundo plano y las lecturas que necesitan a propósito todas las
  sedes DEBERÁN pedirlo con un motivo de una lista cerrada, y una prueba DEBERÁ
  fallar CUANDO el código nombre un motivo que no está en ella.
  > Origen: D-361 §8. Hoy: los trabajos de pg-boss, los barridos del asistente,
  > la ocupación del profesional en cualquier sede (AG-144, AG-151, AG-152),
  > sus citas pendientes en otras sedes (ST-060, ST-061), la primera vez en el
  > servicio (EN-185), las sedes donde la persona tiene cita hoy (EN-285), el
  > aviso de emergencia dirigido a la cuenta (AG-175), la exportación del
  > interesado (PD-076) y el conteo de la fusión (PA-049). Lo que se lee dentro
  > de una transacción ya abierta (el bloqueo de un profesional en otra sede,
  > AG-129, AG-192) lo responde una función de AU-101.
- **AU-101** — Una función de la base que lea una de esas cinco tablas para
  mantener una garantía DEBERÁ ejecutarse con los derechos de su dueño
  (`SECURITY DEFINER`, `search_path` fijo), para que la garantía no dependa de
  las sedes de quien escribe; una prueba DEBERÁ fallar CUANDO una función de
  `public` las lea sin serlo. Las que no son de trigger NO DEBERÁN poder
  ejecutarse por `PUBLIC`, y sólo por `clinica_app` las que la API llama.
- **AU-102** — `clinica_app` NO DEBERÁ poder iniciar sesión, saltarse la
  seguridad por filas ni ser dueño de ninguna tabla; las migraciones, la
  semilla y los guiones DEBERÁN seguir corriendo con el dueño.
  > Origen: D-361 §8 («rol aparte sin BYPASSRLS»). En producción la API entra
  > como `clinica_api`, miembro de `clinica_app` (DESPLIEGUE.md).

### Ninguna petición propia en rojo (D-420 §2 A)

- **AU-093** — MIENTRAS haya una sesión completa, CUANDO la interfaz vaya a
  enviar una petición con sesión y al token de acceso le quede menos que su
  margen —un cuarto de su vida, como mucho 60 s, contado con el reloj del
  navegador desde que llegó su `expiresIn`—, la interfaz DEBERÁ renovarlo
  antes de enviarla, con una sola renovación para todas las que coincidan
  (AU-004), y DEBERÁ enviarla con el nuevo; SI la renovación no sale, o no
  responde en **3 s**, ENTONCES DEBERÁ enviarla con el que tiene —aún vale— y
  seguir como antes: un 401 renueva o pide
  entrar de nuevo (AU-040, AU-046). El token del segundo factor y las rutas
  anónimas NO DEBERÁN renovarse así.
  > Renovar al recibir el 401 funcionaba, pero cada caducidad dejaba en rojo
  > la primera petición de cada canal. El `expiresIn` se suma al reloj del
  > navegador al llegar, como `sessionExpiresIn` en AU-046: el reloj de un PC
  > de la clínica puede ir minutos desfasado, y así sólo cuenta la latencia de
  > esa respuesta. La renovación anticipada rota la cookie igual que la del
  > 401: una vez por vida del token, no más.
  > Los 3 s: una renovación colgada no debe retener una firma o una receta los
  > 15 s del tope del refresco (revisión de la rama, P2).
- **AU-094** — CUANDO el flujo de avisos se corte porque caducó su token
  (AU-057), o la escucha se cierre por sesión vencida (AS-047), la interfaz NO
  DEBERÁ volver a abrir el flujo ni pedir el vale de la escucha con el token
  caducado: DEBERÁ renovarlo antes (AU-093) y salir con el vigente.
  > Los dos canales viven lo que el token con que se abrieron, y el servidor
  > los corta a esa hora exacta: justo cuando el token que tiene la pantalla
  > ya no vale.
- **AU-095** — CUANDO un aviso en vivo (D-187) haga releer una consulta que
  tiene una lectura en vuelo, la interfaz NO DEBERÁ cancelarla: SI la lectura
  empezó después del aviso —del último, cuando varios se agrupan en una sola
  relectura— ENTONCES DEBERÁ usar su respuesta; SI empezó antes
  ENTONCES DEBERÁ esperar a que termine y leer otra vez, para no quedarse con
  lo de antes del cambio. Con la pestaña oculta, como antes, sólo DEBERÁ
  marcarla obsoleta, también sin cancelarla.
  > La lectura que empezó antes del aviso pudo salir antes del cambio que el
  > aviso anuncia: por eso no basta con reusarla. Cancelarla tampoco ahorraba
  > nada: la API ya la estaba respondiendo.
- **AU-096** — CUANDO una respuesta de la API llegue sin cuerpo
  (`Content-Length: 0`, como la de una atención sin signos tomados), la
  interfaz DEBERÁ leerla hasta el final antes de darla por recibida.
  > Encontrado al reproducir (03-12-2026): las nueve lecturas de `vitals` en
  > rojo del HAR de `inv-escucha-de-raiz/consulta-2` no eran cancelaciones,
  > eran 200 sin cuerpo. `openapi-fetch` no toca un cuerpo vacío y Chromium
  > marca `ERR_ABORTED` el que nadie leyó (reproducido aislado: el mismo
  > `fetch` leído sale limpio y sin leer, en rojo).

### El aviso dice qué atención, sin decir cuál (D-361 §7)

- **AU-097** _(enmienda AU-055)_ — El aviso `encounter` PODRÁ llevar, además
  de su tipo y su sede, una **referencia opaca** de la atención que cambió:
  `<clave>.<HMAC-SHA-256 truncado del identificador de la atención>`, con una
  clave de 256 bits que el servidor genera al azar, que no sale de él, que
  NO DEBERÁ durar más de **24 h** y que se renueva también al arrancar. NINGÚN
  otro tipo de aviso DEBERÁ llevar referencia, y el aviso NO DEBERÁ llevar el
  identificador de la atención ni nada que permita deducirlo o deducir el
  paciente. El identificador viaja sólo entre instancias de la API (como los
  destinatarios de AG-182); al navegador llega la referencia.
  > D-361 §7 (aprobada el 23-11-2026): «un identificador opaco» para que cada
  > pantalla relea sólo lo suyo. La referencia de una atención sólo la conoce
  > quien la leyó con permiso (EN-336). A quien no la abrió, el aviso no le
  > dice qué atención es, pero sí que los avisos con la misma referencia son
  > de la misma atención durante la vida de la clave: puede contar cuántas
  > veces cambió una atención ese día, sin saber de quién. Nunca el contenido,
  > y quien recibe el aviso ya puede leer la atención con bitácora. La clave
  > rota para que una referencia no sirva para seguir una atención más allá
  > de su día; la relectura sigue pasando por permisos, alcance y bitácora (D-300
  > §2, OWASP IDOR: defensa adicional, no sustituto). En memoria y no en el
  > `.env`: con una sola instancia (D-361 §6) basta, y con varias, una
  > referencia de otra clave sólo hace releer, como antes.

## Códigos de error

| Código                     | HTTP | Cuándo                                                                                                                  |
| -------------------------- | ---- | ----------------------------------------------------------------------------------------------------------------------- |
| `EMAIL_ALREADY_REGISTERED` | 409  | Correo repetido al crear una cuenta (AU-020)                                                                            |
| `USER_NOT_FOUND`           | 404  | La cuenta indicada no existe                                                                                            |
| `CANNOT_DEMOTE_SELF`       | 422  | Un administrador se desactiva o se despoja a sí mismo (AU-024)                                                          |
| `CANNOT_GRANT_TO_SELF`     | 422  | Alguien se concede a sí mismo un rol                                                                                    |
| `CANNOT_RESET_OWN_MFA`     | 422  | Alguien reinicia su propio segundo factor (AU-035)                                                                      |
| `ROLE_CODE_DUPLICATE`      | 409  | Código de rol repetido (AU-030)                                                                                         |
| `ROLE_NOT_FOUND`           | 404  | El rol indicado no existe                                                                                               |
| `ROLE_IN_USE`              | 409  | Borrar un rol con concesiones vivas (AU-031)                                                                            |
| `DATABASE_BUSY`            | 503  | La base cortó una sentencia, un bloqueo o una transacción por su tope (AU-063)                                          |
| `SYSTEM_ROLE_PROTECTED`    | 422  | Borrar un rol del sistema (AU-031)                                                                                      |
| `UNKNOWN_PERMISSION`       | 422  | Conceder un permiso que el código no declara (AU-033)                                                                   |
| `PERMISSION_NOT_INSTALLED` | 409  | Conceder un permiso que el código SÍ declara y la tabla `permission` de esta instalación aún no tiene (AU-033)          |
| `INVALID_CEDULA`           | 422  | Cédula del personal que no supera su dígito verificador (AU-020)                                                        |
| `INVALID_CREDENTIAL_TOKEN` | 422  | Enlace de primera credencial desconocido, usado o caducado (AU-028)                                                     |
| `MAIL_NOT_CONFIGURED`      | 502  | La instalación no tiene `SMTP_HOST` (AU-029)                                                                            |
| `MAIL_DELIVERY_FAILED`     | 503  | El servidor de correo no aceptó el mensaje (AU-029)                                                                     |
| `MFA_CHANGE_NOT_STARTED`   | 409  | Confirmar un cambio de segundo factor que ya no está a medias (AU-037)                                                  |
| `SESSION_REVOKED`          | 401  | El token de acceso es de una sesión ya cerrada (AU-036, AU-023)                                                         |
| `SESSION_EXPIRED`          | 401  | La sesión llegó a su tope de vida desde que se inició (AU-040)                                                          |
| `SITE_SCOPE_DENIED`        | 403  | Conceder o revocar un rol fuera del alcance de quien llama, o uno global sin `user:manage` de clínica (AU-038, ADR-007) |

`INVALID_CREDENTIAL_TOKEN` es **uno solo para tres situaciones**, y eso es el
requisito y no una simplificación (AU-028). Es 422 y no 404 porque un 404 diría
«este token no existe», que es exactamente lo que no puede decirse; y porque
nada se buscó por cuenta de quien llama.

`UNKNOWN_PERMISSION` y `PERMISSION_NOT_INSTALLED` son **fallos opuestos y hay
que distinguirlos**. El primero es un código que el programa no declara: la
pantalla está desfasada y hay que recargarla. El segundo es un código que el
programa sí declara y que la tabla `permission` de esta instalación todavía no
tiene, porque la sincronización de autorización (`pnpm db:seed:auth`) no ha
corrido desde el despliegue que lo introdujo. Quien está en la pantalla no puede
arreglar el segundo, así que la frase le dice a quién avisar; salía como un
error genérico de base —«Datos inválidos», sobre un formulario donde nada era
inválido— y no nombraba el permiso.

Los dos del correo se distinguen por **lo que hay que hacer**:
`MAIL_NOT_CONFIGURED` es configuración que falta —no es reintentable y la frase
nombra la variable, porque quien la lee es quien despliega—, y
`MAIL_DELIVERY_FAILED` es un servidor que no aceptó el mensaje y puede
aceptarlo dentro de un minuto, así que sale como 503 con `Retry-After`.
**Ninguno de los dos hace fracasar el alta de la cuenta** (AU-029): quedan en
el registro y la respuesta lleva `invitationSent: false`.

`CANNOT_GRANT_TO_SELF` **no es una regla nueva de esta entrega**: la garantía
`user_role_grant_no_self_grant` está en la base desde
`20260806045045_staff_roles_and_site_scope`, con su porqué escrito al lado —«la
pregunta de auditoría _quién dio a esta persona acceso a las historias_ no puede
responderse _ella misma_»—. Construir las pantallas de A2 es lo que por fin le ha
dado una forma de alcanzarse desde la aplicación, y el código convierte un
`CHECK_FAILED` en una frase sobre la que una clínica puede actuar. Sólo prohíbe
**añadirse** concesiones: retirarse una propia sigue siendo posible, y AU-024 es
lo que impide retirarse la que importa.

`CANNOT_DEMOTE_SELF` cubre las **tres** formas de dejar la instalación sin
administración, y las tres tienen prueba: desactivarse a uno mismo, quitarse el
propio `user:manage` editando las concesiones, y borrar o desactivar el último
rol activo que lo lleva —o vaciárselo—. La última la respalda además el
disparador de sentencia `trg_role_permission_keep_an_administrator`, que es lo
único que aguanta un `DELETE FROM role_permission` tecleado en `psql`.

Los de sesión —`INVALID_CREDENTIALS`, `ACCOUNT_INACTIVE`, `MFA_REQUIRED`,
`REFRESH_TOKEN_REUSE_DETECTED`— ya existen en `error-catalogue.ts` desde Fase 0
y no se tocan.

> **Dos de esos cuatro nombres estaban mal escritos aquí** (corregido el
> 18-08-2026). No es un detalle de redacción: un `code` es contrato público, y
> un documento que nombra `ACCOUNT_LOCKED` y `REFRESH_TOKEN_REUSE` describe dos
> códigos que **no existen** — el catálogo declara `ACCOUNT_INACTIVE` y
> `REFRESH_TOKEN_REUSE_DETECTED`. Peor en el primer caso: `ACCOUNT_LOCKED` **se
> retiró a propósito**, porque distinguir «bloqueada» de «inexistente» o
> «inactiva» enumera al personal de la clínica (AU-002). Escribirlo aquí como
> algo que «ya existe» es una invitación a devolverlo.

`MFA_CHANGE_NOT_STARTED` **lo fijó la implementación de AU-037**: es lo que se
responde a quien confirma un cambio de segundo factor que ya no está a medias.
**Un solo código para dos situaciones**, y a propósito: o nadie lo empezó —o el
secreto pendiente ya se canjeó— o se empezó otro cambio y esta confirmación
lleva un secreto que ya no existe. Para quien está delante son el mismo hecho y
tienen la misma salida: empezar de nuevo. No es `MFA_NOT_ENROLLED`, porque la
cuenta sí tiene un segundo factor —el viejo, que sigue funcionando, que es todo
el sentido de AU-037— y mandar al cliente a la pantalla de matrícula lo dejaría
entre dos errores, porque allí responde `MFA_ALREADY_ENROLLED`.

`SESSION_REVOKED` **lo fijó la revisión adversarial de A4** y es de sesión, no
de administración: es lo que responde cualquier ruta a un token de acceso cuya
familia ya se revocó —por AU-036, por un cambio de contraseña o por AU-023—
antes de que caduque solo. **No es `INVALID_TOKEN`**, y la diferencia importa en
las dos direcciones: aquél oculta su motivo porque separaría «caducado» de
«falsificado», y éste no oculta nada a quien tiene el token en la mano. Lo que
gana es que la interfaz mande a esa persona a iniciar sesión con la frase que
corresponde en lugar de un «no autenticado» que se lee como sistema roto.

`CANNOT_RESET_OWN_MFA` **lo fijó la implementación de A4**; AU-035 dice «sobre
otra cuenta» y esto es lo que se responde a quien lo pide sobre la suya. **No es
simetría con AU-024**, y el porqué está escrito junto a la clase: la ruta exige
una sesión completa, y una sesión completa significa que el segundo factor ya
funcionó, así que reiniciarse el propio nunca podría ser un camino de
recuperación —quien perdió el teléfono no llega hasta aquí—. Lo único que
permitiría es que quien tenga una sesión viva de esa cuenta le retire el factor
y a partir de ahí entre con la contraseña sola, dejando además al autor y al
sujeto siendo la misma persona: justo lo que hace inútil la entrada de bitácora
que AU-035 exige. No se pierde nada al prohibirlo, porque tampoco existe hoy
ninguna forma de rematricular el segundo factor por cuenta propia
(`MFA_ALREADY_ENROLLED` rechaza una segunda matrícula).

> **Resuelto por AU-037 (D-015).** El Cambiar de teléfono sin perderlo —el caso legítimo
> que queda sin salida— exigiría un camino de auto-servicio que hoy no existe en
> ningún requisito: rematricular el propio segundo factor probando el actual.
> Queda **fuera de A4**, que trata de quien ya no puede entrar.

## Notas de esquema

Todo lo que A2 necesita para cuentas, roles y concesiones **ya existía**:
`app_user`, `role`, `role_permission`, `user_role_grant` con su `site_id`, y el
índice único parcial `user_role_grant_active_unique`.

**La primera credencial sí necesitó tabla nueva**, en
`20260813145429_credential_invitation`: `credential_invitation` con `user_id`
(`ON DELETE CASCADE`, como `refresh_token`: es un artefacto de credencial, no
evidencia clínica), `token_hash` (`char(64)` único, **sólo el SHA-256**),
`expires_at`, `used_at`, `created_at` y `created_by_id`. Lleva el índice único
**parcial** `credential_invitation_one_live_per_user` sobre
`WHERE used_at IS NULL`, que es la garantía de AU-027 y que `schema.prisma` no
sabe expresar —está en la lista protegida de `scripts/check-migrations.mts`—, y
el CHECK `credential_invitation_expires_after_creation`.

`used_at` significa «ya no está viva» por sus **dos** caminos, a propósito: la
canjearon (AU-021) o la anularon al reenviar (AU-027). Los dos responden lo
mismo a quien presenta el enlace, que es lo único que el enlace debe poder
distinguir (AU-028), y qué invitación se canjeó de verdad se responde con
evidencia más fuerte: sólo un canje cambia `app_user.password_hash`.

**AU-037 sí necesitó columna nueva**, en `20260813233941_auth_mfa_pending_secret`:
`app_user.mfa_pending_secret_encrypted`, el secreto TOTP de un cambio empezado y
sin confirmar. **Es una columna aparte y eso es el requisito, no una comodidad**:
cambiar de teléfono es de dos pasos —se enseña un QR y después se confirma un
código que demuestra que se escaneó—, y si el secreto nuevo se escribiera encima
del que está en uso, el intervalo entre los dos pasos sería una cuenta cuyo
segundo factor ya no vale y cuyo sustituto todavía no está confirmado. Se pone al
empezar y se vacía en la **misma sentencia** que instala el secreto nuevo; esa
reclamación —`WHERE mfa_pending_secret_encrypted = <el que se acaba de
verificar>`— es lo que arbitra dos cambios simultáneos, porque la de la primera
matrícula (`mfa_enabled_at IS NULL`) aquí la cumplen todos y no arbitra nada.
Se vacía también al reiniciar el segundo factor (AU-035).

**AU-041 necesitó columna nueva**, en `20260930192201_auth_session_epoch`:
`app_user.session_epoch integer NOT NULL DEFAULT 0`, cuántas veces se han
cerrado todas las sesiones de la cuenta. Sólo la escribe `revokeLiveSessions`
(alcance de cuenta) y sólo la compara la emisión de una familia nueva. AU-040
**no** necesitó columna: la caducidad de la familia es la `expires_at` que
heredan todas sus filas.

**Variables de entorno nuevas:** `WEB_BASE_URL` (por defecto
`http://localhost:3001` en desarrollo), porque el enlace apunta a la
**interfaz** y no a esta API, que respondería JSON a una persona que espera un
formulario. `SMTP_HOST`, `SMTP_PORT` y `SMTP_FROM` ya estaban declaradas y
siguen siendo opcionales (AU-029).

Dos cosas comprobadas contra el código antes de escribir esto, para que nadie
las re-implemente:

- **Un rol desactivado ya no concede nada.** `role-permission.registry.ts`
  excluye `active: false` **en la consulta**, no filtrando después, y lo
  explica: filtrar a posteriori es un paso que alguien puede olvidarse.
- **Revocar surte efecto en segundos.** El token lleva sólo los roles y los
  permisos se resuelven por petición con caché corta, que es lo que hace
  cumplible AU-032 sin cerrar la sesión de nadie.

> **El matiz de AU-032, comprobado al construirlo (13-08-2026).** «Sin
> reiniciar la sesión» se cumple exactamente en la mitad que importa y conviene
> tenerlo escrito: **cambiar qué permisos lleva un rol** alcanza al token que ya
> está en el navegador, en la petición inmediatamente siguiente, porque el guard
> resuelve los permisos por petición y la administración invalida la caché al
> guardar. **Conceder un rol NUEVO** no, porque el token lleva _qué roles_ tiene
> el portador: llega en cuanto la sesión rota —sin volver a teclear la
> contraseña, que es lo que «sin reiniciar la sesión» significa para quien lo
> usa— y como muy tarde al caducar el token de acceso. Hacerlo inmediato
> exigiría consultar las concesiones en cada petición, que es justo el coste que
> `role-permission.registry.ts` documenta haber evitado. Las dos mitades tienen
> prueba de integración con ese nombre.

**AU-042 necesitó tabla nueva**, en `20260930221225_authorisation_one_off`:
`authorisation_one_off (name varchar(64) PRIMARY KEY, applied_at timestamptz)`,
las concesiones únicas que `syncAuthorisation` ya hizo en esta base. La clave
primaria es la reclamación: la fila se inserta con `ON CONFLICT DO NOTHING` en la
misma transacción que concede, así que dos sincronizaciones a la vez conceden
una vez, y si la fila existe no se concede nada aunque al rol le falte el
permiso —que entonces es porque la clínica se lo quitó—. `granted text[]`
guarda qué concedió (`ROL → permiso`): cambia quién escribe en la historia
clínica, y la auditoría no puede depender de la consola de un despliegue.
