#!/usr/bin/env node
// Valida la forma de un sitio del emisor, sin red ni dependencias.
// Uso: node scripts/validar-sitio.mjs <carpeta> <dev|prod>
// Termina con código 1 y un mensaje por cada regla violada.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  BITS_MINIMOS,
  EXPONENTE,
  MIEMBROS_PRIVADOS,
  MIEMBROS_PUBLICOS,
  bitsDe,
  esBase64url,
  huella,
} from './lib/jwk.mjs';

export { huella };

export const ISSUERS = {
  dev: 'https://id-dev.vexja.com',
  prod: 'https://id.vexja.com',
};

const MAX_LLAVES = 2; // la activa y, durante una rotación, la anterior
const RUTAS_JSON = ['/.well-known/openid-configuration', '/jwks.json'];

export const documentoEsperado = (issuer) => ({
  issuer,
  jwks_uri: `${issuer}/jwks.json`,
  response_types_supported: ['id_token'],
  subject_types_supported: ['public'],
  id_token_signing_alg_values_supported: ['RS256'],
  claims_supported: ['sub', 'aud', 'exp', 'iat', 'iss', 'jti'],
});

const esObjeto = (valor) => valor !== null && typeof valor === 'object' && !Array.isArray(valor);
const propias = (objeto) => Object.keys(objeto);

export function validarDescubrimiento(documento, ambiente) {
  if (!esObjeto(documento)) return ['openid-configuration: no es un objeto JSON'];

  const esperado = documentoEsperado(ISSUERS[ambiente]);
  const errores = [];
  for (const [miembro, valor] of Object.entries(esperado)) {
    if (JSON.stringify(documento[miembro]) !== JSON.stringify(valor)) {
      errores.push(`openid-configuration: "${miembro}" debe ser ${JSON.stringify(valor)}`);
    }
  }
  for (const miembro of propias(documento)) {
    if (!Object.hasOwn(esperado, miembro)) {
      errores.push(`openid-configuration: miembro extra "${miembro}"`);
    }
  }
  return errores;
}

function validarLlave(llave, posicion) {
  const donde = `jwks.json: llave ${posicion}`;
  if (!esObjeto(llave)) return [`${donde}: no es un objeto`];

  const errores = [];
  const miembros = propias(llave);
  const privados = miembros.filter((m) => MIEMBROS_PRIVADOS.includes(m));
  if (privados.length > 0) errores.push(`${donde}: miembro privado (${privados.join(', ')})`);

  const extras = miembros.filter((m) => !MIEMBROS_PUBLICOS.includes(m) && !privados.includes(m));
  if (extras.length > 0) errores.push(`${donde}: miembro extra (${extras.join(', ')})`);

  const faltan = MIEMBROS_PUBLICOS.filter((m) => !miembros.includes(m));
  if (faltan.length > 0) return [...errores, `${donde}: falta ${faltan.join(', ')}`];

  if (llave.kty !== 'RSA') errores.push(`${donde}: kty debe ser RSA`);
  if (llave.use !== 'sig') errores.push(`${donde}: use debe ser sig`);
  if (llave.alg !== 'RS256') errores.push(`${donde}: alg debe ser RS256`);
  if (llave.e !== EXPONENTE) errores.push(`${donde}: e debe ser ${EXPONENTE}`);

  if (!esBase64url(llave.n)) {
    errores.push(`${donde}: n no es base64url`);
  } else if (bitsDe(llave.n) < BITS_MINIMOS) {
    errores.push(`${donde}: n tiene menos de ${BITS_MINIMOS} bits`);
  } else if (llave.kid !== huella(llave.n, llave.e)) {
    errores.push(`${donde}: kid no coincide con la huella`);
  }
  return errores;
}

export function validarJwks(jwks) {
  if (!esObjeto(jwks) || !Array.isArray(jwks.keys)) return ['jwks.json: debe ser {"keys":[...]}'];

  const errores = [];
  const extras = propias(jwks).filter((m) => m !== 'keys');
  if (extras.length > 0) errores.push(`jwks.json: miembro extra (${extras.join(', ')})`);
  if (jwks.keys.length > MAX_LLAVES) errores.push(`jwks.json: más de ${MAX_LLAVES} llaves`);

  jwks.keys.forEach((llave, i) => errores.push(...validarLlave(llave, i)));

  const kids = jwks.keys.filter(esObjeto).map((llave) => llave.kid);
  if (new Set(kids).size !== kids.length) errores.push('jwks.json: kid duplicado');
  return errores;
}

/** Cabeceras por ruta de un `_headers` de Cloudflare Pages (ruta sin sangría, cabeceras con sangría). */
function cabecerasPorRuta(texto) {
  const rutas = new Map();
  let actual = null;
  for (const linea of texto.split(/\r?\n/)) {
    if (linea.trim() === '' || linea.trimStart().startsWith('#')) continue;
    if (/^\s/.test(linea)) {
      actual?.push(linea.trim().replace(/\s*:\s*/, ': ').toLowerCase());
    } else {
      actual = [];
      rutas.set(linea.trim(), actual);
    }
  }
  return rutas;
}

export function validarCabeceras(texto) {
  const rutas = cabecerasPorRuta(texto);
  return RUTAS_JSON.filter(
    (ruta) => !rutas.get(ruta)?.includes('content-type: application/json'),
  ).map((ruta) => `_headers: falta "Content-Type: application/json" bajo ${ruta}`);
}

function leerJson(ruta, nombre) {
  try {
    return { valor: JSON.parse(readFileSync(ruta, 'utf8')), errores: [] };
  } catch (error) {
    return { valor: undefined, errores: [`${nombre}: no se pudo leer como JSON (${error.message})`] };
  }
}

export function validarSitio(carpeta, ambiente) {
  if (!Object.hasOwn(ISSUERS, ambiente)) return [`ambiente desconocido: ${ambiente} (dev|prod)`];

  const documento = leerJson(join(carpeta, '.well-known', 'openid-configuration'), 'openid-configuration');
  const jwks = leerJson(join(carpeta, 'jwks.json'), 'jwks.json');
  const errores = [
    ...documento.errores,
    ...(documento.errores.length ? [] : validarDescubrimiento(documento.valor, ambiente)),
    ...jwks.errores,
    ...(jwks.errores.length ? [] : validarJwks(jwks.valor)),
  ];
  try {
    errores.push(...validarCabeceras(readFileSync(join(carpeta, '_headers'), 'utf8')));
  } catch (error) {
    errores.push(`_headers: no se pudo leer (${error.message})`);
  }
  return errores;
}

function principal([carpeta, ambiente]) {
  if (!carpeta || !ambiente) {
    console.error('Uso: node scripts/validar-sitio.mjs <carpeta> <dev|prod>');
    return 2;
  }
  const errores = validarSitio(carpeta, ambiente);
  if (errores.length === 0) {
    console.log(`OK ${carpeta} (${ambiente})`);
    return 0;
  }
  errores.forEach((error) => console.error(`ERROR ${error}`));
  return 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = principal(process.argv.slice(2));
}
