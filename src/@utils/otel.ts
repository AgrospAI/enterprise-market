import type { Span } from '@opentelemetry/api'
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node'
import { PrometheusExporter } from '@opentelemetry/exporter-prometheus'
import { NodeSDK } from '@opentelemetry/sdk-node'
import type { IncomingMessage, ServerResponse } from 'http'

const globalForOtel = globalThis as typeof globalThis & {
  __agrospaiOtelStarted?: boolean
}

function logServerRequest(
  span: Span,
  response: IncomingMessage | ServerResponse
): void {
  // Client responses are IncomingMessage and have no `req`. Server responses do.
  if (!('req' in response)) return
  const res = response
  const req = res.req
  const status = res.statusCode ?? 0
  const target = req?.url?.split('?')[0]
  console.log(
    JSON.stringify({
      level: status >= 500 ? 'error' : 'info',
      msg: 'http request',
      trace_id: span.spanContext().traceId,
      http_method: req?.method,
      http_target: target,
      http_status: status,
      service: process.env.OTEL_SERVICE_NAME || 'ocean-market'
    })
  )
}

// Started once from instrumentation.ts on the Node.js runtime.
// Traces go to Tempo. Metrics stay on the Prometheus port. Request logs go to stdout for Loki.
export function startTracing(): void {
  if (globalForOtel.__agrospaiOtelStarted) return
  if (process.env.OTEL_SDK_DISABLED === 'true') return
  globalForOtel.__agrospaiOtelStarted = true

  process.env.OTEL_SERVICE_NAME ||= 'ocean-market'
  process.env.OTEL_EXPORTER_OTLP_ENDPOINT ||=
    'http://tempo-distributor.monitoring.svc.cluster.local:4318'
  process.env.OTEL_EXPORTER_OTLP_PROTOCOL ||= 'http/protobuf'
  process.env.OTEL_TRACES_EXPORTER ||= 'otlp'
  process.env.OTEL_METRICS_EXPORTER ||= 'none'
  process.env.OTEL_LOGS_EXPORTER ||= 'none'

  const port = Number(process.env.OTEL_EXPORTER_PROMETHEUS_PORT || 9464)
  const sdk = new NodeSDK({
    metricReaders: [
      new PrometheusExporter({
        host: '0.0.0.0',
        port,
        preventServerStart: false
      })
    ],
    instrumentations: [
      getNodeAutoInstrumentations({
        '@opentelemetry/instrumentation-fs': { enabled: false },
        '@opentelemetry/instrumentation-http': {
          responseHook(span, response) {
            logServerRequest(span, response)
          }
        }
      })
    ]
  })
  sdk.start()
}
