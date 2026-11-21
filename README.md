# vex-identity-site

Sitio estático del emisor OIDC de vex. Publica, por ambiente, los dos documentos que Entra ID lee para confiar en los tokens que firma el portal:

| Ambiente | Issuer | Documentos |
|---|---|---|
| prod | `https://id.vexja.com` | `/.well-known/openid-configuration`, `/jwks.json` |
| dev | `https://id-dev.vexja.com` | ídem |

Solo contiene datos públicos. La llave privada de firma vive en Azure Key Vault y no es exportable; aquí se publica únicamente su parte pública, y el CI rechaza cualquier llave del JWKS que no exista en Key Vault.

## Estructura

| Ruta | Para qué |
|---|---|
| `sites/<amb>/` | Lo que se despliega: documento de descubrimiento, `jwks.json` y `_headers` (Cloudflare Pages) |
| `scripts/validar-sitio.mjs` | Valida la forma: documento exacto, JWKS sin miembros privados ni extra, `kid` = huella RFC 7638, sin duplicados, cabeceras |
| `scripts/validar-jwks-keyvault.mjs` | Compara cada llave del JWKS con las versiones habilitadas de Key Vault |
| `scripts/generar-jwks.mjs` | Genera el `jwks.json` desde Key Vault |
| `scripts/comprobar-destino.mjs` | Antes de desplegar: el token y la cuenta de Cloudflare del *environment* son los de ese ambiente |
| `scripts/rotar-certificado.sh` | Rota el certificado de un service principal (corre en la máquina del operador) |
| `runbooks/` | Procedimientos de rotación y de respuesta a incidentes |
| `test/` | Pruebas de los scripts (`node --test`) |

## Uso local

Requiere Node (versión en `.node-version`); sin dependencias.

```sh
node --test                                             # pruebas de los scripts
node scripts/validar-sitio.mjs sites/dev dev            # forma del sitio
node scripts/validar-sitio.mjs sites/prod prod

# Con `az login` y lectura sobre la llave:
node scripts/generar-jwks.mjs --vault kv-vex-identity-dev --key vex-oidc-signing > sites/dev/jwks.json
node scripts/validar-jwks-keyvault.mjs --vault kv-vex-identity-dev --key vex-oidc-signing --jwks sites/dev/jwks.json
```

## Cómo se publica

Todo cambio entra por PR con commits firmados. El workflow `publicar.yml`:

1. `validar (dev)` y `validar (prod)`: pruebas y forma del sitio. Ejecutan código del PR, así que no tienen `id-token` ni secretos.
2. `llaves (dev)` y `llaves (prod)`: comparación del JWKS con Key Vault. Es el único job con `id-token` (login federado de solo lectura) y **no ejecuta código del PR**: usa los scripts de la rama base y del PR solo lee `sites/` como datos.
3. Tras el merge despliega **dev** (canario) y luego **prod**, que espera la aprobación manual del *environment* `production`. Antes de cada despliegue, `comprobar-destino.mjs` exige que el proyecto del ambiente exista en la cuenta de ese *environment*, que no sirva el dominio del otro ambiente y que el proyecto del otro ambiente **no** esté en la misma cuenta.

`validar (…)` son *checks* obligatorios de `main`; `llaves (…)` se añaden a la protección como indica la guía 05.01 (A2.4). Aunque no lo fueran, el despliegue depende de los cuatro.

El despliegue es *Direct Upload* a Cloudflare Pages con `wrangler` en una versión fija (`wranglerVersion` en `publicar.yml`; se sube por PR, nunca a una versión publicada hace menos de dos semanas); los proyectos no tienen repositorio Git conectado. Un despliegue malo se revierte desde Cloudflare (*Deployments → Rollback*) y después con `git revert` por PR.

### Configuración del repo en GitHub

| Nombre | Tipo | Dónde | Para qué |
|---|---|---|---|
| `CLOUDFLARE_API_TOKEN_DEV` | secreto | *environment* `dev` | Token `Cloudflare Pages · Edit` de la cuenta de **dev** |
| `CLOUDFLARE_ACCOUNT_ID_DEV` | variable | *environment* `dev` | Cuenta de Cloudflare de dev |
| `CLOUDFLARE_API_TOKEN_PROD` | secreto | *environment* `production` | Token `Cloudflare Pages · Edit` de la cuenta de **prod** |
| `CLOUDFLARE_ACCOUNT_ID_PROD` | variable | *environment* `production` | Cuenta de Cloudflare de prod (otra cuenta) |
| `AZURE_CLIENT_ID_LECTOR_DEV`, `AZURE_TENANT_ID_DEV`, `AZURE_SUBSCRIPTION_ID_DEV` | variables | repo | Identidad federada de solo lectura sobre la llave de dev |
| `AZURE_CLIENT_ID_LECTOR_PROD`, `AZURE_TENANT_ID_PROD`, `AZURE_SUBSCRIPTION_ID_PROD` | variables | repo | Ídem para prod (otro tenant) |
| `KEY_VAULT_DEV`, `KEY_VAULT_PROD` | variables (opcionales) | repo | Solo si el vault no se llama `kv-vex-identity-<amb>` |

Mientras un ambiente no tenga su `AZURE_CLIENT_ID_LECTOR_<AMB>`, el CI exige que su `jwks.json` esté vacío: no se puede publicar una llave sin compararla con Key Vault.

### Por qué dev y prod no comparten cuenta de Cloudflare

El permiso `Cloudflare Pages · Edit` es de **cuenta**: no se puede limitar a un proyecto. Si los dos proyectos viven en la misma cuenta, el token de dev publica el JWKS de prod, y con él quien controle un workflow que use el *environment* `dev` o un `wrangler` comprometido en ese job. El código lo acota (nombres distintos por *environment*, `wrangler` fijado, comprobación del destino), pero la barrera real es de configuración y se hace a mano (guía 05.01, sección «Refuerzo A2»):

- Una cuenta de Cloudflare para prod y otra para dev, cada una con su token.
- Los *environments* `dev` y `production` solo admiten despliegues desde `main`; `production` además exige revisor.
- Secretos y variables de Cloudflare **solo** a nivel de *environment*, nunca de repositorio.

## Runbooks

- [Rotación normal de la llave](runbooks/rotacion-llave.md)
- [Rotación de emergencia](runbooks/rotacion-emergencia.md)
- [Rotación del certificado de los service principals](runbooks/rotacion-certificado.md) — recordatorio mensual: `.github/workflows/recordatorio-rotacion.yml`
- [JWKS alterado (alerta del monitor)](runbooks/jwks-alterado.md)
- [Registro de simulacros](runbooks/registro-de-simulacros.md)

## Dominio

Estado de los controles de `vexja.com` (se actualiza en cada revisión; trimestral para los CNAME).

| Control | Estado | Última revisión |
|---|---|---|
| DNSSEC activo y DS en el registrador | | |
| Registrar lock | | |
| CAA | | |
| CT monitoring | | |
| Sin CNAME colgantes | | |
| Cuenta de Cloudflare: solo FIDO2, un miembro, sin SMS | | |
