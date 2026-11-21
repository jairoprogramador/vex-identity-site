#!/usr/bin/env node
// Imprime el JWKS con las llaves públicas leídas de Key Vault.
// Uso: node scripts/generar-jwks.mjs --vault <kv> --key <llave> [--incluir <versión>...]
// Sin --incluir publica solo la versión habilitada más reciente.
import { parseArgs } from 'node:util';
import { construirJwks, leerVersionesHabilitadas } from './lib/keyvault.mjs';

try {
  const { values } = parseArgs({
    options: {
      vault: { type: 'string' },
      key: { type: 'string' },
      incluir: { type: 'string', multiple: true, default: [] },
    },
  });
  if (!values.vault || !values.key) {
    throw new Error('Uso: generar-jwks.mjs --vault <kv> --key <llave> [--incluir <versión>...]');
  }
  const jwks = construirJwks(leerVersionesHabilitadas(values.vault, values.key), values.incluir);
  process.stdout.write(`${JSON.stringify(jwks, null, 2)}\n`);
} catch (error) {
  console.error(`ERROR ${error.message}`);
  process.exitCode = 1;
}
