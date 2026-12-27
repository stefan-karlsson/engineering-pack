import { randomBytes } from 'node:crypto';

/** Makes an identifier that says nothing about what it stands for. */
function createOpaqueId(prefix: string) {
  return `${prefix}-${randomBytes(8).toString('hex')}`;
}

export { createOpaqueId };
