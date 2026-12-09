# Cómo se elige a los ganadores (y qué garantiza)

## El proceso

1. **Vista previa.** Con las reglas actuales el servidor calcula la lista de participantes, sus oportunidades y un hash de esa lista, que la interfaz guarda.
2. **Congelado.** Al confirmar, el servidor vuelve a calcular la lista **en el mismo paso** en que sortea (una transacción SQLite). Si no coincide con la que viste (por ejemplo, porque actualizaste comentarios), el sorteo se rechaza y te pide revisar.
3. **Semilla.** Se generan 256 bits con el generador criptográfico del sistema (`crypto.randomBytes`).
4. **Selección.** A partir de la semilla se deriva una secuencia de números con HMAC-SHA256 (`bloque i = HMAC(semilla, i)`), y con muestreo por rechazo se obtiene un entero uniforme sin sesgo. Cada elección es **proporcional a las oportunidades restantes**; quien sale elegido deja el bombo con todas sus oportunidades. Así, nadie puede ganar dos veces ni ser ganador y suplente a la vez. Primero se eligen los ganadores y luego, en orden, los suplentes.
5. **Registro.** Se guardan reglas, lista congelada, semilla, resultado y fecha, junto con:
   - `SHA-256(reglas)`, `SHA-256(lista de participantes)`
   - `SHA-256(registro)` que cubre versión del motor, id, fecha, modo, publicación, ambos hashes, semilla, ganadores y suplentes.
6. **Animación.** Recién después, el navegador recibe el resultado y lo **muestra**. La animación usa nombres al azar solo como efecto visual; no interviene en la elección.
7. **Cambios posteriores.** Descalificar a alguien no modifica el registro: agrega un evento a una cadena (`hash = SHA-256(hash anterior + evento)`). El resultado original se conserva y se muestra.

Las solicitudes duplicadas (doble clic, recarga, reintentos de red, solicitudes concurrentes) usan una clave de idempotencia con restricción `UNIQUE`: devuelven el mismo sorteo en vez de crear otro.

## Qué garantiza

- **Imparcialidad del algoritmo:** con una semilla aleatoria de 256 bits, la probabilidad de cada persona es exactamente sus oportunidades sobre el total restante en cada extracción. Los tests lo comprueban estadísticamente.
- **Reproducibilidad:** con el archivo de verificación (reglas, lista, semilla) cualquiera puede recalcular el resultado: `npm run verify -- archivo.json`.
- **Evidencia de manipulación:** si alguien modifica ganadores, reglas, participantes, semilla o el historial en la base, los hashes dejan de coincidir.
- **Separación prueba/definitivo:** los sorteos de prueba quedan marcados, no pueden publicarse y el definitivo exige una importación completa.

## Qué **no** garantiza (honestamente)

- **Un hash no prueba que el organizador no haya sorteado varias veces** hasta obtener el resultado que quería. Quien opera el servidor elige la semilla. Para mitigarlo, la página pública y el certificado informan **cuántos sorteos definitivos** hizo esa cuenta sobre la misma publicación.
- Tampoco prueba que la lista de comentarios sea **completa**: depende de lo que devuelve la API de Instagram (que omite comentarios ocultos, restringidos o borrados).
- No verifica condiciones que la API no expone (seguir a la cuenta, dar “me gusta”): son manuales y así se indica.

Una mejora posible sería combinar la semilla con un valor público futuro (por ejemplo, una baliza de aleatoriedad pública) anunciado antes del sorteo. No se implementó para no depender de servicios externos ni agregar pasos al usuario.
