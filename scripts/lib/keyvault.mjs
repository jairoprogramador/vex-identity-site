// Lectura de las versiones de una llave de Key Vault con `az` (sesión ya iniciada)
// y comparación del JWKS contra ellas. La comparación es pura; la lectura recibe
// el ejecutor de `az` para poder probarse sin Azure.
import { execFileSync } from 'node:child_process';
import { aBase64url, huella, jwkPublico } from './jwk.mjs';

const NOMBRE_VAULT = /^[a-zA-Z][a-zA-Z0-9-]{1,22}[a-zA-Z0-9]$/;
const NOMBRE_LLAVE = /^[a-zA-Z0-9-]{1,127}$/;

/** Ejecuta `az` sin shell y devuelve su salida JSON ya parseada. */
export function ejecutarAz(argumentos) {
  const salida = execFileSync('az', [...argumentos, '-o', 'json'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  return JSON.parse(salida);
}

/**
 * Versiones habilitadas de la llave, de la más antigua a la más reciente.
 * @returns {{version: string, creada: string, n: string, e: string}[]}
 */
export function leerVersionesHabilitadas(vault, llave, az = ejecutarAz) {
  if (!NOMBRE_VAULT.test(vault ?? '')) throw new Error(`nombre de vault inválido: ${vault}`);
  if (!NOMBRE_LLAVE.test(llave ?? '')) throw new Error(`nombre de llave inválido: ${llave}`);

  const versiones = az(['keyvault', 'key', 'list-versions', '--vault-name', vault, '--name', llave]);
  return versiones
    .filter((v) => v.attributes?.enabled === true)
    .map((v) => {
      const { key } = az(['keyvault', 'key', 'show', '--id', v.kid]);
      return {
        version: v.kid.split('/').pop(),
        creada: v.attributes.created,
        n: aBase64url(key.n),
        e: aBase64url(key.e),
      };
    })
    .sort((a, b) => new Date(a.creada) - new Date(b.creada));
}

/** Errores del JWKS frente a las versiones habilitadas (lista vacía = coincide). */
export function compararConKeyVault(jwks, versionesHabilitadas) {
  const llaves = Array.isArray(jwks?.keys) ? jwks.keys : null;
  if (!llaves) return ['el JWKS no tiene un arreglo "keys"'];
  if (versionesHabilitadas.length === 0) return ['Key Vault no tiene ninguna versión habilitada'];

  const errores = [];
  const esLaMisma = (llave, v) => llave.n === v.n && llave.e === v.e && llave.kid === huella(v.n, v.e);

  for (const llave of llaves) {
    if (!versionesHabilitadas.some((v) => esLaMisma(llave, v))) {
      errores.push(`llave del JWKS que no existe en Key Vault: ${llave.kid}`);
    }
  }
  const activa = versionesHabilitadas.at(-1);
  if (!llaves.some((llave) => esLaMisma(llave, activa))) {
    errores.push('el JWKS no publica la llave activa');
  }
  return errores;
}

/** JWKS con las versiones pedidas (por defecto, solo la más reciente), por fecha de creación. */
export function construirJwks(versionesHabilitadas, incluir = []) {
  if (versionesHabilitadas.length === 0) throw new Error('Key Vault no tiene ninguna versión habilitada');

  const desconocidas = incluir.filter((id) => !versionesHabilitadas.some((v) => v.version === id));
  if (desconocidas.length > 0) {
    throw new Error(`versión inexistente o deshabilitada: ${desconocidas.join(', ')}`);
  }
  const elegidas =
    incluir.length === 0
      ? [versionesHabilitadas.at(-1)]
      : versionesHabilitadas.filter((v) => incluir.includes(v.version));
  return { keys: elegidas.map(jwkPublico) };
}
