export const FIBER_ROUTE_PREFIXES = ["/checkout", "/merchant", "/fiber-node", "/fiber-ops", "/fiber-merchant", "/fiber-transfers"];

export function isFiberRoute(url = globalThis.location?.pathname ?? "/") {
  const pathname = url.split(/[?#]/, 1)[0];
  return FIBER_ROUTE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}
