import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { comprobarDestino, evaluarDestino, PROYECTOS } from '../scripts/comprobar-destino.mjs';

const CUENTA_DEV = 'a'.repeat(32);
const TOKEN = 'token-que-no-debe-salir';
const NO_EXISTE = { estado: 404 };
const proyecto = (ambiente, dominios = []) => ({
  estado: 200,
  nombre: PROYECTOS[ambiente],
  dominios: [`${PROYECTOS[ambiente]}.pages.dev`, ...dominios],
});

describe('evaluarDestino', () => {
  test('cada ambiente en su cuenta, con o sin dominio propio', () => {
    assert.deepEqual(evaluarDestino('dev', { dev: proyecto('dev'), prod: NO_EXISTE }), []);
    assert.deepEqual(evaluarDestino('dev', { dev: proyecto('dev', ['id-dev.vexja.com']), prod: NO_EXISTE }), []);
    assert.deepEqual(evaluarDestino('prod', { prod: proyecto('prod', ['id.vexja.com']), dev: NO_EXISTE }), []);
  });

  test('dev y prod en la misma cuenta: el token de uno publicaría en el otro', () => {
    const compartida = { dev: proyecto('dev'), prod: proyecto('prod') };
    assert.match(evaluarDestino('dev', compartida).join(), /también contiene vex-identity-prod/);
    assert.match(evaluarDestino('prod', compartida).join(), /también contiene vex-identity-dev/);
  });

  test('el proyecto del ambiente no está en la cuenta o el token no llega', () => {
    for (const estado of [401, 403, 404]) {
      const errores = evaluarDestino('dev', { dev: { estado }, prod: NO_EXISTE });
      assert.deepEqual(errores, [
        `el proyecto vex-identity-dev no existe en la cuenta de dev o el token no lo alcanza (HTTP ${estado})`,
      ]);
    }
  });

  test('el proyecto sirve el dominio del otro ambiente', () => {
    const errores = evaluarDestino('dev', { dev: proyecto('dev', ['id.vexja.com']), prod: NO_EXISTE });
    assert.deepEqual(errores, ['vex-identity-dev sirve id.vexja.com, que es el dominio de prod']);
  });

  test('Cloudflare devuelve otro proyecto', () => {
    const errores = evaluarDestino('dev', { dev: { ...proyecto('dev'), nombre: 'otro' }, prod: NO_EXISTE });
    assert.match(errores.join(), /devolvió otro proyecto \(otro\)/);
  });

  test('sin un 404 claro no se da por separada la cuenta', () => {
    for (const estado of [403, 429, 500]) {
      const errores = evaluarDestino('dev', { dev: proyecto('dev'), prod: { estado } });
      assert.deepEqual(errores, [
        `no se pudo comprobar que vex-identity-prod no está en la cuenta de dev (HTTP ${estado})`,
      ]);
    }
  });
});

describe('comprobarDestino', () => {
  /** Cloudflare de mentira: `cuentas` dice qué proyectos tiene cada cuenta. */
  function cloudflare(cuentas) {
    const pedidos = [];
    const pedir = async (url, opciones) => {
      pedidos.push({ url, opciones });
      const [, cuenta, nombre] = url.match(/accounts\/([^/]+)\/pages\/projects\/([^/]+)$/);
      const result = cuentas[cuenta]?.[nombre];
      return result
        ? Response.json({ success: true, result })
        : Response.json({ success: false, errors: [{ code: 8000007 }] }, { status: 404 });
    };
    return { pedir, pedidos };
  }
  const enDev = { [CUENTA_DEV]: { 'vex-identity-dev': { name: 'vex-identity-dev', domains: ['id-dev.vexja.com'] } } };

  test('consulta los dos proyectos en la cuenta del ambiente, con su token y sin seguir redirecciones', async () => {
    const { pedir, pedidos } = cloudflare(enDev);
    assert.deepEqual(await comprobarDestino('dev', { cuenta: CUENTA_DEV, token: TOKEN }, pedir), []);
    assert.deepEqual(pedidos.map((p) => p.url).sort(), [
      `https://api.cloudflare.com/client/v4/accounts/${CUENTA_DEV}/pages/projects/vex-identity-dev`,
      `https://api.cloudflare.com/client/v4/accounts/${CUENTA_DEV}/pages/projects/vex-identity-prod`,
    ]);
    for (const { opciones } of pedidos) {
      assert.equal(opciones.headers.authorization, `Bearer ${TOKEN}`);
      assert.equal(opciones.redirect, 'error');
    }
  });

  test('con las credenciales de dev no se puede dar por bueno el destino de prod', async () => {
    const { pedir } = cloudflare(enDev);
    const errores = await comprobarDestino('prod', { cuenta: CUENTA_DEV, token: TOKEN }, pedir);
    assert.equal(errores.length, 2);
    assert.match(errores[0], /vex-identity-prod no existe en la cuenta de prod/);
    assert.match(errores[1], /también contiene vex-identity-dev/);
  });

  test('sin cuenta, sin token o con un ambiente desconocido no llama a Cloudflare', async () => {
    const { pedir, pedidos } = cloudflare(enDev);
    assert.match((await comprobarDestino('dev', { cuenta: '', token: TOKEN }, pedir))[0], /CLOUDFLARE_ACCOUNT_ID/);
    assert.match((await comprobarDestino('dev', { cuenta: '../x', token: TOKEN }, pedir))[0], /CLOUDFLARE_ACCOUNT_ID/);
    assert.match((await comprobarDestino('dev', { cuenta: CUENTA_DEV, token: undefined }, pedir))[0], /falta CLOUDFLARE_API_TOKEN/);
    assert.match((await comprobarDestino('qa', { cuenta: CUENTA_DEV, token: TOKEN }, pedir))[0], /ambiente desconocido/);
    assert.equal(pedidos.length, 0);
  });

  test('un fallo de red es un error, y el mensaje no trae el token', async () => {
    const pedir = async () => {
      throw new TypeError(`fetch failed con ${TOKEN}`);
    };
    const errores = await comprobarDestino('dev', { cuenta: CUENTA_DEV, token: TOKEN }, pedir);
    assert.deepEqual(errores, ['no se pudo consultar vex-identity-dev en Cloudflare (TypeError)']);
  });
});
