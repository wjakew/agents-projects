import { metrics } from '@opentelemetry/api';

/**
 * Metryki domenowe (Prometheus: prefiks ap_). Bez METRICS_PORT meter jest pusty (no-op),
 * więc wywołania nic nie kosztują w dev i w testach.
 */
const meter = metrics.getMeter('agents-project');

export const webhookDeliveries = meter.createCounter('ap_webhook_deliveries', {
  description: 'Próby dostarczenia webhooków według wyniku (succeeded, retry, failed)',
});
export const jobFailures = meter.createCounter('ap_job_failures', {
  description: 'Nieudane zadania cykliczne workera',
});
export const agentRequests = meter.createCounter('ap_agent_requests', {
  description: 'Żądania agentów według wyniku (ok, client_error, server_error)',
});

/** Rejestruje miernik opóźnienia outboxa (zdarzenia czekające na dispatcher). Woła worker. */
export function observeOutboxLag(read: () => Promise<number>) {
  let last = 0;
  const gauge = meter.createObservableGauge('ap_outbox_lag_events', {
    description: 'Zdarzenia zapisane, ale jeszcze nieprzetworzone przez dispatcher',
  });
  // Odczyt jest asynchroniczny, a callback synchroniczny: podajemy ostatnią wartość i odświeżamy ją.
  gauge.addCallback((r) => {
    r.observe(last);
    read()
      .then((v) => {
        last = v;
      })
      .catch(() => undefined);
  });
}
