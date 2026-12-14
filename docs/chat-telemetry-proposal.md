# Propuesta: trazas y valoraciones del chat

Estado: fase 1 implementada, con Langfuse como destino (grabador de trazas,
evento `turn`, `conversationId`, nivel `metadata`). Langfuse aún no está
desplegado en el clúster. Las fases 2 a 4 siguen siendo propuesta.

Objetivo: guardar lo que hace el chat en cada petición y lo que el usuario opina
al final de cada intención, para convertir los fallos en casos del eval
(`bench grounding` en llm-bench) y alimentar el análisis periódico en el
servidor con DeepSeek.

## Por qué Langfuse

Langfuse da hecho lo que habría que construir sobre un Postgres propio:

- Trazas navegables: cada respuesta es una traza, con una observación por
  llamada al modelo y otra por llamada a una tool, con sus tiempos y tokens.
  Las conversaciones se agrupan por sesión.
- Valoraciones: el voto mal, neutral o bien es un score sobre la traza; lo que
  pase con un job puede ser otro score.
- Datasets: una traza mala se convierte en un caso de eval con un clic.
- Evaluadores automáticos: cualquier modelo con API compatible con OpenAI puede
  hacer de juez, así que DeepSeek puede puntuar trazas directamente.
- La interfaz para la revisión semanal de fallos.

## Punto de partida

- El market no tiene base de datos. El historial vive en el navegador y se
  envía entero en cada `POST /api/chat`.
- `runChatLoop` (`_loop.ts`) ya ve todo lo que importa: llamadas a tools,
  intenciones preparadas, líneas que quita el guard, la comprobación del
  historial y el uso de tokens.
- PostHog ya está configurado, pero sus normas (`docs/posthog-logs.md`)
  prohíben cuerpos de petición o datos personales, y no sirve para evaluar un
  LLM.

## Dónde corre cada pieza

| Pieza                 | Namespace          | Dirección                                                                                                              |
| --------------------- | ------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| Market (portal)       | `ocean-enterprise` | `https://portal.agrospai.udl.cat`; `market.agrospai.udl.cat` redirige a él. Servicio `ocean-market-svc:8008`           |
| Servidor MCP del chat | `agrospai`         | `http://agrospai-on-mcp-market-svc.agrospai.svc.cluster.local:8080/mcp`, solo dentro del clúster, con `MCP_AUTH_TOKEN` |
| Servidor MCP público  | `agrospai`         | `https://mcp.agrospai.udl.cat`, solo publica `/reports/`                                                               |
| Modelo                | `open-webui`       | `https://chat.agrospai.udl.cat/api` (Open WebUI)                                                                       |
| Ocean Node            | `ocean-enterprise` | `https://ocean-node.agrospai.udl.cat`                                                                                  |
| Langfuse (propuesto)  | `langfuse`         | Por definir. El market debería enviarle por la dirección interna del servicio web, sin salir del clúster               |
| DeepSeek              | fuera del clúster  | Servidor en Tailscale. El clúster no tiene Tailscale: falta decidir cómo llega a Langfuse                              |

## Implementación de la fase 1

- `src/pages/api/chat/_telemetry.ts`: configuración, ids, `feedbackToken`,
  `userHash`, `promptVersion` y el grabador (`createTurnRecorder`), que recibe
  los eventos del stream, cada ronda del modelo con sus tiempos y cada llamada
  a una tool por el parámetro `observe` de `_loop.ts`.
- `src/pages/api/chat/_langfuse.ts`: convierte la traza en spans OTLP con los
  atributos del SDK de Langfuse y los envía a `/api/public/otel/v1/traces`.
  No usa el SDK: `@langfuse/otel` exige OpenTelemetry 2.x y los logs del
  servidor ya usan la 3.x. Como la traza está completa al acabar la petición,
  se envía en una sola petición HTTP, sin exportador que mantener.
- `src/pages/api/chat/index.ts`: crea el grabador, emite el evento `turn` y
  envía la traza en el `finally`, después de cerrar la respuesta. Un fallo de
  envío se registra en el log y no afecta al chat.
- El navegador guarda un `conversationId` con la conversación
  (`src/@utils/chatHistory.ts`) y lo envía en cada petición.
- Hasta que exista el consentimiento de la fase 2, un `telemetry: "content"`
  se trata como `metadata`. Los argumentos de las tools nunca se envían.

Variables (ver `.env.example`): `LANGFUSE_BASE_URL`, `LANGFUSE_PUBLIC_KEY`,
`LANGFUSE_SECRET_KEY` y `CHAT_TELEMETRY_SECRET`. Sin las cuatro, la telemetría
está apagada y el chat funciona como antes.

## Identificadores

| Id               | Quién lo crea                                     | Para qué                                      | En Langfuse                         |
| ---------------- | ------------------------------------------------- | --------------------------------------------- | ----------------------------------- |
| `conversationId` | El navegador (UUID), guardado con la conversación | Agrupar peticiones y detectar reformulaciones | `sessionId`                         |
| `turnId`         | El servidor, uno por `POST /api/chat`             | Una traza = una petición                      | Id de la traza: el UUID sin guiones |
| `intentId`       | El servidor, al emitir cada evento `intent`       | Seguir una tarjeta hasta el final             | Metadato del evento de la tarjeta   |
| `userHash`       | El servidor: HMAC de la wallet                    | Agrupar por usuario sin saber quién es        | `userId`                            |

## Qué se envía a Langfuse

| Langfuse                   | Sale de                     | Contenido                                                                                                                                                                                                                               |
| -------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Traza `chat-turn`          | La petición                 | Sesión, usuario, `release` = commit, `version` = `promptVersion`, tags (`status:…`, `error:…`, `anonymous` o `signed-in`) y metadatos: modelo, ajustes, idioma, rondas, tokens, latencia, primera palabra, líneas quitadas por el guard |
| Observación raíz (`agent`) | Inicio y fin de la petición | Nivel `ERROR` si falló, con el tipo de fallo                                                                                                                                                                                            |
| Una `generation` por ronda | Cada llamada al modelo      | Modelo, tokens de entrada y salida, inicio y fin. Sin prompt ni respuesta                                                                                                                                                               |
| Una `tool` por llamada     | `observe.tool`              | Nombre, inicio y fin, resultado (datos públicos del catálogo, máx. 16 KB), nivel `ERROR`, motivo si no se ejecutó. Nunca argumentos                                                                                                     |
| Un `event` por tarjeta     | Eventos `intent`            | `intentId`, tipo, DIDs y precios                                                                                                                                                                                                        |

`promptVersion` es el hash del system prompt y de las definiciones de tools que
manda el servidor MCP. En Langfuse permite comparar votos y fallos antes y
después de cada cambio.

## Endpoints

### `POST /api/chat` (existente, ya cambiado)

- El cuerpo acepta `conversationId` (UUID) y `telemetry: "off" | "metadata"`.
- El primer evento del stream es `{ "type": "turn", "turnId": "…", "feedbackToken": "…" }`.
- El evento `intent` lleva `intentId`.

`feedbackToken` = HMAC(`turnId` + fecha de emisión, `CHAT_TELEMETRY_SECRET`).
Demuestra que quien vota recibió esa respuesta, sin exigir sesión, y caduca a
los 7 días.

### `POST /api/chat/feedback` (fase 2)

Lo llama el navegador al pulsar mal, neutral o bien. Crea un score `rating`
(-1, 0, 1) sobre la traza, con los motivos y el comentario. Con `intentId`, el
score es de la intención.

```json
{
  "turnId": "…",
  "feedbackToken": "…",
  "intentId": "…",
  "trigger": "answer",
  "rating": -1,
  "reasons": ["not_found"],
  "comment": "…"
}
```

Respuestas: `204`, `400` cuerpo inválido, `403` token u origen, `404`
telemetría apagada, `429` límite.

### `POST /api/chat/outcome` (fase 2)

Lo llama la tarjeta en cada cambio de estado. Cada evento se añade a la traza;
los finales (`job_finished`, `job_failed`, `downloaded`, `cancelled`) son
además un score `outcome`.

Eventos: `shown`, `edited`, `confirmed`, `cancelled`, `tx_failed`,
`job_started`, `job_finished`, `job_failed`, `downloaded`, `results_sent`.

### `DELETE /api/chat/telemetry?conversationId=…` (fase 2)

Borra de Langfuse las trazas de la sesión. Lo llama el botón de borrar
conversación.

Motivos de un voto "mal": `not_found`, `wrong_result`, `made_up`,
`misunderstood`, `too_many_steps`, `too_slow`, `error`, `other`.

## Privacidad y consentimiento

- `off`: no se envía nada.
- `metadata` (por defecto): tiempos, tokens, tools con su resultado, tarjetas y
  votos. Sin texto del usuario ni del modelo, sin argumentos de tools.
- `content` (fase 2): además, mensajes, respuesta y argumentos. Se pide la
  primera vez que alguien vota "mal".

Además: la wallet nunca se envía, solo `userHash`; los resultados de jobs
adjuntos nunca se envían. La retención se configura en Langfuse: hay que
comprobar si la edición sin licencia la ofrece o si hace falta un borrado
programado. Antes de activar `content` hay que actualizar la política de
privacidad y validar la base legal.

## Pendiente fuera del market

- Desplegar Langfuse en `apps-deploy`: chart de Helm oficial con Postgres
  (CloudNativePG), ClickHouse, Redis y almacenamiento compatible con S3.
- Crear un proyecto, guardar sus claves en Infisical y añadir las variables al
  `ocean-market-env`.
- Decidir cómo llega DeepSeek: operador de Tailscale en el clúster, o publicar
  Langfuse en la red de la UdL restringido a su IP.

## Fases

1. Grabador, evento `turn` y envío a Langfuse con nivel `metadata`. Hecho en el
   market; falta desplegar Langfuse.
2. Botones de valoración, eventos de las tarjetas, borrado y nivel `content`
   con consentimiento.
3. Revisión manual semanal en Langfuse durante un mes; primeros casos al eval.
4. DeepSeek como evaluador en Langfuse y trabajo periódico que propone PRs, cada
   uno validado con `bench grounding` y revisado por una persona.
