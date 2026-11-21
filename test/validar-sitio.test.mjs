import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { after, describe, test } from 'node:test';
import {
  documentoEsperado,
  huella,
  ISSUERS,
  validarCabeceras,
  validarDescubrimiento,
  validarJwks,
  validarSitio,
} from '../scripts/validar-sitio.mjs';
import { VECTOR } from './vector-huella.mjs';

const RAIZ = join(import.meta.dirname, '..');
const SCRIPT = join(RAIZ, 'scripts', 'validar-sitio.mjs');

function llaveNueva(bits = 2048) {
  const { publicKey } = generateKeyPairSync('rsa', { modulusLength: bits });
  const { n, e } = publicKey.export({ format: 'jwk' });
  return { kty: 'RSA', use: 'sig', alg: 'RS256', kid: huella(n, e), n, e };
}

const LLAVE = llaveNueva();
const OTRA = llaveNueva();
const cambiarUltimo = (texto) => texto.slice(0, -1) + (texto.endsWith('A') ? 'B' : 'A');

const temporales = [];
after(() => temporales.forEach((carpeta) => rmSync(carpeta, { recursive: true, force: true })));

/** Copia de sites/dev con el jwks.json y el documento indicados. */
function sitioDePrueba({ jwks, documento } = {}) {
  const carpeta = mkdtempSync(join(tmpdir(), 'vex-sitio-'));
  temporales.push(carpeta);
  cpSync(join(RAIZ, 'sites', 'dev'), carpeta, { recursive: true });
  if (jwks) writeFileSync(join(carpeta, 'jwks.json'), JSON.stringify(jwks));
  if (documento) {
    writeFileSync(join(carpeta, '.well-known', 'openid-configuration'), JSON.stringify(documento));
  }
  return carpeta;
}

const ejecutar = (carpeta, ambiente) =>
  spawnSync(process.execPath, [SCRIPT, carpeta, ambiente], { encoding: 'utf8' });

describe('huella', () => {
  test('coincide con el kid que calcula openssl para la llave fija', () => {
    assert.equal(huella(VECTOR.n, VECTOR.e), VECTOR.kid);
  });
});

describe('sitios versionados', () => {
  for (const ambiente of ['dev', 'prod']) {
    test(`sites/${ambiente} es válido`, () => {
      assert.deepEqual(validarSitio(join(RAIZ, 'sites', ambiente), ambiente), []);
    });
  }

  test('el script termina en 0 e imprime OK', () => {
    const resultado = ejecutar(join(RAIZ, 'sites', 'dev'), 'dev');
    assert.equal(resultado.status, 0);
    assert.match(resultado.stdout, /^OK /);
  });
});

describe('jwks.json', () => {
  test('acepta vacío, una llave y dos llaves', () => {
    assert.deepEqual(validarJwks({ keys: [] }), []);
    assert.deepEqual(validarJwks({ keys: [LLAVE] }), []);
    assert.deepEqual(validarJwks({ keys: [LLAVE, OTRA] }), []);
  });

  for (const privado of ['d', 'p', 'q', 'dp', 'dq', 'qi', 'oth', 'k']) {
    test(`rechaza el miembro privado ${privado}`, () => {
      const errores = validarJwks({ keys: [{ ...LLAVE, [privado]: 'x' }] });
      assert.equal(errores.length, 1);
      assert.match(errores[0], /miembro privado/);
    });
  }

  test('el script termina en 1 con "miembro privado" si la llave trae d', () => {
    const resultado = ejecutar(sitioDePrueba({ jwks: { keys: [{ ...LLAVE, d: 'x' }] } }), 'dev');
    assert.equal(resultado.status, 1);
    assert.match(resultado.stderr, /miembro privado/);
  });

  test('rechaza un kid falso', () => {
    const errores = validarJwks({ keys: [{ ...LLAVE, kid: cambiarUltimo(LLAVE.kid) }] });
    assert.deepEqual(errores, ['jwks.json: llave 0: kid no coincide con la huella']);
  });

  test('el script termina en 1 con "kid no coincide con la huella"', () => {
    const jwks = { keys: [{ ...LLAVE, kid: cambiarUltimo(LLAVE.kid) }] };
    const resultado = ejecutar(sitioDePrueba({ jwks }), 'dev');
    assert.equal(resultado.status, 1);
    assert.match(resultado.stderr, /kid no coincide con la huella/);
  });

  test('rechaza n alterado sin recalcular el kid', () => {
    const errores = validarJwks({ keys: [{ ...LLAVE, n: cambiarUltimo(LLAVE.n) }] });
    assert.match(errores.join('\n'), /kid no coincide con la huella/);
  });

  test('rechaza llaves duplicadas', () => {
    assert.deepEqual(validarJwks({ keys: [LLAVE, { ...LLAVE }] }), ['jwks.json: kid duplicado']);
  });

  test('rechaza más de dos llaves', () => {
    const errores = validarJwks({ keys: [LLAVE, OTRA, llaveNueva()] });
    assert.deepEqual(errores, ['jwks.json: más de 2 llaves']);
  });

  test('rechaza una llave de menos de 2048 bits', () => {
    assert.match(validarJwks({ keys: [llaveNueva(1024)] }).join('\n'), /menos de 2048 bits/);
  });

  test('rechaza miembros extra, miembros faltantes y valores fijos distintos', () => {
    assert.match(validarJwks({ keys: [{ ...LLAVE, x5c: [] }] }).join('\n'), /miembro extra \(x5c\)/);
    const { use, ...sinUse } = LLAVE;
    assert.match(validarJwks({ keys: [sinUse] }).join('\n'), /falta use/);
    assert.match(validarJwks({ keys: [{ ...LLAVE, alg: 'none' }] }).join('\n'), /alg debe ser RS256/);
    assert.match(validarJwks({ keys: [{ ...LLAVE, kty: 'oct' }] }).join('\n'), /kty debe ser RSA/);
    assert.match(validarJwks({ keys: [{ ...LLAVE, use: 'enc' }] }).join('\n'), /use debe ser sig/);
  });

  test('rechaza un exponente distinto de 65537 aunque el kid sea coherente', () => {
    const llave = { ...LLAVE, e: 'AQ', kid: huella(LLAVE.n, 'AQ') };
    assert.deepEqual(validarJwks({ keys: [llave] }), ['jwks.json: llave 0: e debe ser AQAB']);
  });

  test('rechaza formas que no son un JWKS', () => {
    for (const forma of [null, [], {}, { keys: {} }, 'x']) {
      assert.deepEqual(validarJwks(forma), ['jwks.json: debe ser {"keys":[...]}']);
    }
    assert.match(validarJwks({ keys: [null] }).join('\n'), /no es un objeto/);
    assert.match(validarJwks({ keys: [], otra: 1 }).join('\n'), /miembro extra \(otra\)/);
  });
});

describe('openid-configuration', () => {
  const valido = documentoEsperado(ISSUERS.dev);

  test('acepta el documento esperado de cada ambiente', () => {
    assert.deepEqual(validarDescubrimiento(valido, 'dev'), []);
    assert.deepEqual(validarDescubrimiento(documentoEsperado(ISSUERS.prod), 'prod'), []);
  });

  test('rechaza el issuer de otro ambiente', () => {
    const errores = validarDescubrimiento(documentoEsperado(ISSUERS.prod), 'dev');
    assert.match(errores.join('\n'), /"issuer" debe ser "https:\/\/id-dev\.vexja\.com"/);
    assert.match(errores.join('\n'), /"jwks_uri" debe ser/);
  });

  test('rechaza un issuer parecido', () => {
    for (const issuer of ['https://id-dev.vexja.com/', 'http://id-dev.vexja.com', 'https://id-dev.vexja.com.evil.test']) {
      assert.match(validarDescubrimiento({ ...valido, issuer }, 'dev').join('\n'), /"issuer" debe ser/);
    }
  });

  test('el script termina en 1 con un issuer incorrecto', () => {
    const documento = { ...valido, issuer: 'https://otro.example' };
    const resultado = ejecutar(sitioDePrueba({ documento }), 'dev');
    assert.equal(resultado.status, 1);
    assert.match(resultado.stderr, /"issuer" debe ser/);
  });

  test('rechaza un jwks_uri que no cuelga del issuer', () => {
    const errores = validarDescubrimiento({ ...valido, jwks_uri: 'https://otro.example/jwks.json' }, 'dev');
    assert.equal(errores.length, 1);
    assert.match(errores[0], /"jwks_uri" debe ser/);
  });

  test('rechaza otros algoritmos, claims extra y miembros extra', () => {
    const conNone = { ...valido, id_token_signing_alg_values_supported: ['RS256', 'none'] };
    assert.match(validarDescubrimiento(conNone, 'dev').join('\n'), /id_token_signing_alg_values_supported/);
    const conClaim = { ...valido, claims_supported: [...valido.claims_supported, 'email'] };
    assert.match(validarDescubrimiento(conClaim, 'dev').join('\n'), /claims_supported/);
    const conExtra = { ...valido, token_endpoint: 'https://otro.example/token' };
    assert.deepEqual(validarDescubrimiento(conExtra, 'dev'), [
      'openid-configuration: miembro extra "token_endpoint"',
    ]);
  });

  test('rechaza lo que no es un objeto', () => {
    assert.equal(validarDescubrimiento([], 'dev').length, 1);
    assert.equal(validarDescubrimiento(null, 'dev').length, 1);
  });
});

describe('_headers', () => {
  const cabeceras = readFileSync(join(RAIZ, 'sites', 'dev', '_headers'), 'utf8');

  test('acepta el archivo versionado', () => {
    assert.deepEqual(validarCabeceras(cabeceras), []);
  });

  test('exige el Content-Type bajo cada una de las dos rutas', () => {
    const soloEnJwks = cabeceras.replace('  Content-Type: application/json\n', '');
    assert.deepEqual(validarCabeceras(soloEnJwks), [
      '_headers: falta "Content-Type: application/json" bajo /.well-known/openid-configuration',
    ]);
    assert.equal(validarCabeceras('').length, 2);
  });

  test('no acepta el Content-Type puesto bajo otra ruta', () => {
    assert.equal(validarCabeceras('/*\n  Content-Type: application/json\n').length, 2);
  });
});

describe('validarSitio', () => {
  test('informa de archivos ilegibles y de ambientes desconocidos', () => {
    const carpeta = sitioDePrueba();
    writeFileSync(join(carpeta, 'jwks.json'), '{no es json');
    rmSync(join(carpeta, '_headers'));
    const errores = validarSitio(carpeta, 'dev').join('\n');
    assert.match(errores, /jwks\.json: no se pudo leer como JSON/);
    assert.match(errores, /_headers: no se pudo leer/);
    assert.deepEqual(validarSitio(carpeta, 'qa'), ['ambiente desconocido: qa (dev|prod)']);
  });

  test('sin argumentos el script termina en 2', () => {
    assert.equal(spawnSync(process.execPath, [SCRIPT]).status, 2);
  });
});
