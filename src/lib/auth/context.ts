import { AsyncLocalStorage } from 'node:async_hooks';

/** Authenticated API-key context attached to a request. */
export interface AuthContext {
  keyId: number;
  keyName: string;
  prefix: string;
  ownerEmail: string;
  scopes: string[];
  via: 'bearer' | 'x-api-key' | 'cookie';
}

interface Store {
  actor?: string;
  auth?: AuthContext;
}

const storage = new AsyncLocalStorage<Store>();

/** Run a function with the default acting user (and optionally the auth context) bound to the async call tree. */
export function runWithActor<T>(actor: string | undefined, fn: () => T, auth?: AuthContext): T {
  return storage.run({ actor, auth }, fn);
}

export function currentActor(): string | undefined {
  return storage.getStore()?.actor;
}

export function currentAuth(): AuthContext | undefined {
  return storage.getStore()?.auth;
}

/** Default acting user: authenticated key owner → MCP_DEFAULT_ACTOR env → alex.chen@acme.com. */
export function defaultActor(): string {
  return currentActor() || process.env.MCP_DEFAULT_ACTOR || 'alex.chen@acme.com';
}

/** Scope check with wildcard support: "*", "<system>:*", exact match. */
export function hasScope(scopes: string[], required: string): boolean {
  if (!required) return true;
  if (scopes.includes('*') || scopes.includes(required)) return true;
  const system = required.split(':')[0];
  return scopes.includes(`${system}:*`);
}
