const REDACT_KEYS = [
  'authorization', 'cookie', 'set-cookie', 'token', 'access_token', 'refresh_token',
  'code_verifier', 'code', 'password', 'otp', 'secret', 'client_secret'
];

function redactsKey(key) {
  const normalized = String(key).toLowerCase().replace(/[- ]/g, '_');
  return REDACT_KEYS.some(name => normalized === name || normalized.endsWith(`_${name}`));
}

export function redactValue(value) {
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(redactValue);
  return Object.fromEntries(Object.entries(value).map(([key, entry]) =>
    redactsKey(key) ? [key, '[REDACTED]'] : [key, redactValue(entry)]
  ));
}

export function createSwiggyLogger() {
  return {
    info(event, fields = {}) {
      console.log(JSON.stringify({
        component: 'swiggy-mcp',
        level: 'info',
        event,
        ...redactValue(fields),
        timestamp: new Date().toISOString()
      }));
    },
    warn(event, fields = {}) {
      console.warn(JSON.stringify({
        component: 'swiggy-mcp',
        level: 'warn',
        event,
        ...redactValue(fields),
        timestamp: new Date().toISOString()
      }));
    },
    error(event, fields = {}) {
      console.error(JSON.stringify({
        component: 'swiggy-mcp',
        level: 'error',
        event,
        ...redactValue(fields),
        timestamp: new Date().toISOString()
      }));
    }
  };
}
