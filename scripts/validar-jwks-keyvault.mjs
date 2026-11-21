#!/usr/bin/env node
// Compara cada llave del JWKS con las versiones habilitadas de Key Vault.
// Uso: node scripts/validar-jwks-keyvault.mjs --vault <kv> --key <llave> --jwks <archivo>
// Requiere `az` con sesión y permiso de lectura sobre la llave (rol vex-kv-key-reader).
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { compararConKeyVault, leerVersionesHabilitadas } from './lib/keyvault.mjs';

function principal() {
  const { values } = parseArgs({
    options: { vault: { type: 'string' }, key: { type: 'string' }, jwks: { type: 'string' } },
  });
  if (!values.vault || !values.key || !values.jwks) {
    console.error('Uso: validar-jwks-keyvault.mjs --vault <kv> --key <llave> --jwks <archivo>');
    return 2;
  }
  const jwks = JSON.parse(readFileSync(values.jwks, 'utf8'));
  const errores = compararConKeyVault(jwks, leerVersionesHabilitadas(values.vault, values.key));
  if (errores.length === 0) {
    console.log(`OK ${values.jwks} coincide con ${values.vault}/${values.key}`);
    return 0;
  }
  errores.forEach((error) => console.error(`ERROR ${error}`));
  return 1;
}

try {
  process.exitCode = principal();
} catch (error) {
  // No poder comprobar es un fallo: el CI no debe pasar sin la comparación.
  console.error(`ERROR ${error.message}`);
  process.exitCode = 1;
}
