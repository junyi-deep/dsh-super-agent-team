import { symbols } from '@deepseek-ai/cordis';
/** Compare the underlying instance across Cordis lookups. Keep all calls on the caller-traced proxy. */
export function serviceIdentity(service) {
    return service === undefined ? undefined : (Reflect.get(service, symbols.original) ?? service);
}
//# sourceMappingURL=service-identity.js.map