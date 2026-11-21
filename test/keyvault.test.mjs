import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { huella, jwkPublico } from '../scripts/lib/jwk.mjs';
import {
  compararConKeyVault,
  construirJwks,
  leerVersionesHabilitadas,
} from '../scripts/lib/keyvault.mjs';
import { validarJwks } from '../scripts/validar-sitio.mjs';
import { VECTOR } from './vector-huella.mjs';

const VIEJA = { version: 'v1', creada: '2026-01-01T00:00:00+00:00', n: VECTOR.n, e: VECTOR.e };
const NUEVA = { version: 'v2', creada: '2026-06-01T00:00:00+00:00', n: `${VECTOR.n.slice(0, -1)}Q`, e: 'AQAB' };

describe('compararConKeyVault', () => {
  test('acepta la llave activa sola y junto a la anterior', () => {
    assert.deepEqual(compararConKeyVault({ keys: [jwkPublico(NUEVA)] }, [VIEJA, NUEVA]), []);
    assert.deepEqual(
      compararConKeyVault({ keys: [jwkPublico(VIEJA), jwkPublico(NUEVA)] }, [VIEJA, NUEVA]),
      [],
    );
  });

  test('rechaza una llave que no está en Key Vault aunque su kid sea coherente', () => {
    const ajena = jwkPublico({ n: `${VECTOR.n.slice(0, -1)}g`, e: 'AQAB' });
    assert.deepEqual(compararConKeyVault({ keys: [jwkPublico(NUEVA), ajena] }, [VIEJA, NUEVA]), [
      `llave del JWKS que no existe en Key Vault: ${ajena.kid}`,
    ]);
  });

  test('rechaza n correcto con kid falso', () => {
    const llave = { ...jwkPublico(NUEVA), kid: VECTOR.kid };
    const errores = compararConKeyVault({ keys: [llave] }, [NUEVA]);
    assert.match(errores[0], /no existe en Key Vault/);
  });

  test('exige que el JWKS publique la versión habilitada más reciente', () => {
    assert.deepEqual(compararConKeyVault({ keys: [jwkPublico(VIEJA)] }, [VIEJA, NUEVA]), [
      'el JWKS no publica la llave activa',
    ]);
    assert.deepEqual(compararConKeyVault({ keys: [] }, [NUEVA]), ['el JWKS no publica la llave activa']);
  });

  test('falla si no hay versiones habilitadas o el JWKS no tiene forma', () => {
    assert.equal(compararConKeyVault({ keys: [] }, []).length, 1);
    assert.equal(compararConKeyVault({}, [NUEVA]).length, 1);
  });
});

describe('construirJwks', () => {
  test('por defecto publica solo la versión más reciente', () => {
    assert.deepEqual(construirJwks([VIEJA, NUEVA]), { keys: [jwkPublico(NUEVA)] });
  });

  test('con --incluir publica las pedidas por fecha de creación', () => {
    assert.deepEqual(construirJwks([VIEJA, NUEVA], ['v2', 'v1']), {
      keys: [jwkPublico(VIEJA), jwkPublico(NUEVA)],
    });
  });

  test('lo generado pasa la validación de forma del sitio', () => {
    assert.deepEqual(validarJwks(construirJwks([VIEJA])), []);
    assert.deepEqual(Object.keys(construirJwks([VIEJA]).keys[0]), ['kty', 'use', 'alg', 'kid', 'n', 'e']);
  });

  test('rechaza versiones desconocidas y un vault sin versiones', () => {
    assert.throws(() => construirJwks([VIEJA], ['v9']), /versión inexistente o deshabilitada: v9/);
    assert.throws(() => construirJwks([]), /ninguna versión habilitada/);
  });
});

describe('leerVersionesHabilitadas', () => {
  const base64 = (base64url) => `${base64url.replaceAll('-', '+').replaceAll('_', '/')}=`;
  const urlDe = (version) => `https://kv-prueba.vault.azure.net/keys/vex-oidc-signing/${version}`;

  function azFalso(llamadas) {
    return (argumentos) => {
      llamadas.push(argumentos);
      if (argumentos[2] === 'list-versions') {
        return [
          { kid: urlDe('v2'), attributes: { enabled: true, created: NUEVA.creada } },
          { kid: urlDe('v0'), attributes: { enabled: false, created: '2025-01-01T00:00:00+00:00' } },
          { kid: urlDe('v1'), attributes: { enabled: true, created: VIEJA.creada } },
        ];
      }
      const version = argumentos.at(-1).split('/').pop();
      const origen = version === 'v1' ? VIEJA : NUEVA;
      return { key: { n: base64(origen.n), e: 'AQAB' } };
    };
  }

  test('devuelve solo las habilitadas, normalizadas a base64url y ordenadas', () => {
    const llamadas = [];
    const versiones = leerVersionesHabilitadas('kv-prueba', 'vex-oidc-signing', azFalso(llamadas));
    assert.deepEqual(versiones, [VIEJA, NUEVA]);
    assert.equal(huella(versiones[0].n, versiones[0].e), VECTOR.kid);
    assert.equal(llamadas.length, 3, 'no consulta la versión deshabilitada');
  });

  test('rechaza nombres que no son de un vault o de una llave', () => {
    const nunca = () => assert.fail('no debe llamar a az');
    assert.throws(() => leerVersionesHabilitadas('--query', 'vex-oidc-signing', nunca), /vault inválido/);
    assert.throws(() => leerVersionesHabilitadas('kv-prueba', 'a b', nunca), /llave inválido/);
  });
});
