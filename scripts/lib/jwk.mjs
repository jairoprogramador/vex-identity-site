// Reglas de una llave pública RSA en formato JWK, compartidas por los tres scripts.
// `huella` se mantiene idéntica en vex-identity-monitor (src/comprobar.js): ambas
// se prueban contra el mismo vector.
import { createHash } from 'node:crypto';

export const MIEMBROS_PUBLICOS = ['kty', 'use', 'alg', 'kid', 'n', 'e'];
export const MIEMBROS_PRIVADOS = ['d', 'p', 'q', 'dp', 'dq', 'qi', 'oth', 'k'];
export const EXPONENTE = 'AQAB'; // 65537: el único que crea Key Vault para esta llave
export const BITS_MINIMOS = 2048;

const BASE64URL = /^[A-Za-z0-9_-]+$/;

/** Huella JWK (RFC 7638) de una llave RSA: claves en orden alfabético y sin espacios. */
export const huella = (n, e) =>
  createHash('sha256').update(`{"e":"${e}","kty":"RSA","n":"${n}"}`).digest('base64url');

export const esBase64url = (valor) => typeof valor === 'string' && BASE64URL.test(valor);

/** Key Vault y `az` devuelven base64 o base64url según la versión: se normaliza siempre. */
export const aBase64url = (valor) =>
  valor.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');

/** Longitud en bits del entero codificado en base64url (sin contar ceros a la izquierda). */
export function bitsDe(valorBase64url) {
  const bytes = Buffer.from(valorBase64url, 'base64url');
  const primero = bytes.findIndex((b) => b !== 0);
  if (primero === -1) return 0;
  return (bytes.length - primero) * 8 - Math.clz32(bytes[primero]) + 24;
}

/** JWK público con exactamente los miembros que publica el emisor, en orden fijo. */
export const jwkPublico = ({ n, e }) => ({
  kty: 'RSA',
  use: 'sig',
  alg: 'RS256',
  kid: huella(n, e),
  n,
  e,
});
