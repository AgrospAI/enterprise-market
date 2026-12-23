import type { Span } from '@opentelemetry/api'
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node'
import { PrometheusExporter } from '@opentelemetry/exporter-prometheus'
import { NodeSDK } from '@opentelemetry/sdk-node'
import type { IncomingMessage, ServerResponse } from 'http'

const globalForOtel = globalThis as typeof globalThis & {
  __agrospaiOtelStarted?: boolean
}

function requestPath(url?: string): string {
  return url?.split('?')[0] || ''
}

function isMetricsRequest(url?: string): boolean {
  return requestPath(url) === '/metrics'
}

function logServerRequest(
  span: Span,
  response: IncomingMessage | ServerResponse
): void {
  // Client responses are IncomingMessage and have no `req`. Server responses do.
  if (!('req' in response)) return
  const res = response
  const { req } = res
  const status = res.statusCode ?? 0
  const target = requestPath(req?.url)
  // Prometheus scrapes /metrics every few seconds. Those lines bury user requests.
  if (isMetricsRequest(target)) return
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
  // Next.js emits extra route, render, and fetch spans when this is set.
  process.env.NEXT_OTEL_VERBOSE ||= '1'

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
          ignoreIncomingRequestHook(request) {
            return isMetricsRequest(request.url)
          },
          responseHook(span, response) {
            logServerRequest(span, response)
          }
        },
        // Keep outbound fetch spans and traceparent injection for Ocean Node,
        // Aquarius, IPFS, and chain RPC calls.
        '@opentelemetry/instrumentation-undici': { enabled: true }
      })
    ]
  })
  sdk.start()
}
