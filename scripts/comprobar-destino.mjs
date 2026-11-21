#!/usr/bin/env node
// Comprueba, justo antes de desplegar, que el token y la cuenta de Cloudflare de este
// environment son los del ambiente: su proyecto de Pages existe ahí, no sirve el dominio
// de otro ambiente y el proyecto de otro ambiente NO está en la misma cuenta (un token de
// Pages vale para toda la cuenta: si dev y prod la comparten, el de dev publica en prod).
// Uso: CLOUDFLARE_API_TOKEN=… CLOUDFLARE_ACCOUNT_ID=… node scripts/comprobar-destino.mjs <dev|prod>
// En GitHub Actions deja `proyecto=<nombre>` en la salida del paso.
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { ISSUERS } from './validar-sitio.mjs';

export const PROYECTOS = { dev: 'vex-identity-dev', prod: 'vex-identity-prod' };

const API = 'https://api.cloudflare.com/client/v4';
const ID_DE_CUENTA = /^[0-9a-f]{32}$/;
const LIMITE_MS = 10_000;

const hostDe = (ambiente) => new URL(ISSUERS[ambiente]).hostname;
const otrosAmbientes = (ambiente) => Object.keys(PROYECTOS).filter((otro) => otro !== ambiente);

/**
 * Reglas puras sobre lo que Cloudflare respondió.
 * @param {string} ambiente
 * @param {Record<string, {estado: number, nombre?: string, dominios?: string[]}>} proyectos
 *   Por ambiente, la consulta de su proyecto con la cuenta y el token de `ambiente`.
 * @returns {string[]} Errores (vacía = el destino corresponde al ambiente).
 */
export function evaluarDestino(ambiente, proyectos) {
  const propio = proyectos[ambiente];
  const errores = [];

  if (propio.estado !== 200) {
    errores.push(`el proyecto ${PROYECTOS[ambiente]} no existe en la cuenta de ${ambiente} o el token no lo alcanza (HTTP ${propio.estado})`);
  } else {
    if (propio.nombre !== PROYECTOS[ambiente]) {
      errores.push(`Cloudflare devolvió otro proyecto (${propio.nombre}) al pedir ${PROYECTOS[ambiente]}`);
    }
    for (const otro of otrosAmbientes(ambiente)) {
      if (propio.dominios?.includes(hostDe(otro))) {
        errores.push(`${PROYECTOS[ambiente]} sirve ${hostDe(otro)}, que es el dominio de ${otro}`);
      }
    }
  }

  for (const otro of otrosAmbientes(ambiente)) {
    const { estado } = proyectos[otro];
    if (estado === 200) {
      errores.push(`la cuenta de ${ambiente} también contiene ${PROYECTOS[otro]}: cada ambiente debe vivir en su propia cuenta de Cloudflare`);
    } else if (estado !== 404) {
      // Sin un «no existe» claro no se da por separada la cuenta.
      errores.push(`no se pudo comprobar que ${PROYECTOS[otro]} no está en la cuenta de ${ambiente} (HTTP ${estado})`);
    }
  }
  return errores;
}

/** Consulta un proyecto de Pages. El cuerpo solo se lee si la respuesta es 200. */
export async function consultarProyecto({ cuenta, token, proyecto }, pedir = fetch) {
  const respuesta = await pedir(`${API}/accounts/${cuenta}/pages/projects/${proyecto}`, {
    headers: { authorization: `Bearer ${token}` },
    redirect: 'error',
    signal: AbortSignal.timeout(LIMITE_MS),
  });
  if (respuesta.status !== 200) return { estado: respuesta.status };
  const { result } = await respuesta.json();
  return { estado: 200, nombre: result?.name, dominios: result?.domains ?? [] };
}

/** @returns {Promise<string[]>} Errores; nunca incluye el token ni cuerpos de respuesta. */
export async function comprobarDestino(ambiente, { cuenta, token }, pedir = fetch) {
  if (!Object.hasOwn(PROYECTOS, ambiente)) return [`ambiente desconocido: ${ambiente} (dev|prod)`];
  if (!ID_DE_CUENTA.test(cuenta ?? '')) return [`CLOUDFLARE_ACCOUNT_ID de ${ambiente} falta o no es un id de cuenta`];
  if (!token) return [`falta CLOUDFLARE_API_TOKEN de ${ambiente}`];

  const proyectos = {};
  for (const [otro, proyecto] of Object.entries(PROYECTOS)) {
    try {
      proyectos[otro] = await consultarProyecto({ cuenta, token, proyecto }, pedir);
    } catch (error) {
      // No poder comprobar es un fallo: no se despliega a ciegas.
      return [`no se pudo consultar ${proyecto} en Cloudflare (${error.name})`];
    }
  }
  return evaluarDestino(ambiente, proyectos);
}

async function principal([ambiente]) {
  if (!ambiente) {
    console.error('Uso: node scripts/comprobar-destino.mjs <dev|prod>');
    return 2;
  }
  const errores = await comprobarDestino(ambiente, {
    cuenta: process.env.CLOUDFLARE_ACCOUNT_ID,
    token: process.env.CLOUDFLARE_API_TOKEN,
  });
  if (errores.length > 0) {
    errores.forEach((error) => console.error(`ERROR ${error}`));
    return 1;
  }
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `proyecto=${PROYECTOS[ambiente]}\n`);
  console.log(`OK ${PROYECTOS[ambiente]} es el destino de ${ambiente} y su cuenta no contiene otro ambiente`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = await principal(process.argv.slice(2));
}
