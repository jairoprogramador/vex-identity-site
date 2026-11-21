# Rotación normal de la llave de firma

**Objetivo:** cambiar la llave sin que ningún token sea rechazado.

| | |
|---|---|
| Cuándo | Rotación planificada (anual, o al cambiar de protección/tamaño). Si hay sospecha de abuso, usa `rotacion-emergencia.md` |
| Quién | El dueño, con su cuenta protegida por FIDO2 |
| Duración | ~26 h de reloj (dos esperas); ~20 min de trabajo |

## Requisitos

- `az login --tenant <tenant del ambiente>` con rol *Key Vault Crypto Officer* sobre el vault.
- `supabase` CLI con sesión, `gh`, `jq`, Node (ver `.node-version`).
- Los valores actuales de `OIDC_ACTIVE_KID` y `OIDC_ACTIVE_KEY_VERSION` guardados en el gestor de contraseñas (para deshacer).

```sh
export ENV=dev                         # o prod
export KV=kv-vex-identity-$ENV
export REF=<ref del proyecto de Supabase de este ambiente>
export BACKEND=<ruta local del repo del backend>
```

## Pasos

1. **Anotar la versión actual y crear la nueva.** Crear con el mismo nombre agrega una versión.
   ```sh
   VIEJA_URL=$(az keyvault key show --vault-name $KV --name vex-oidc-signing --query key.kid -o tsv)
   VERSION_VIEJA=${VIEJA_URL##*/}
   az keyvault key create --vault-name $KV --name vex-oidc-signing --kty RSA --size 2048 \
     --ops sign verify --protection software -o none
   NUEVA_URL=$(az keyvault key show --vault-name $KV --name vex-oidc-signing --query key.kid -o tsv)
   VERSION_NUEVA=${NUEVA_URL##*/}
   ```
   Cuidado: `az keyvault key show` sin `--id` devuelve siempre la última versión; por eso la vieja se anota **antes** de crear.
2. **Publicar las dos llaves.**
   ```sh
   node scripts/generar-jwks.mjs --vault $KV --key vex-oidc-signing \
     --incluir $VERSION_VIEJA --incluir $VERSION_NUEVA > sites/$ENV/jwks.json
   KID_NUEVO=$(jq -r '.keys[-1].kid' sites/$ENV/jwks.json)
   ```
   PR firmado, `validar` en verde, merge, aprobar el despliegue de `production`.
   Verifica: `curl -s https://<host>/jwks.json | jq '.keys | length'` → `2`. El monitor sigue en `VEX_MONITOR_OK`.
3. **Esperar 24 h** (caché del JWKS en Entra; si Azure documenta otro valor, usa el mayor).
4. **Cambiar la llave activa** (los dos secretos juntos; cambiar solo el `kid` produce `kid_inconsistente`).
   ```sh
   supabase secrets set OIDC_ACTIVE_KID=$KID_NUEVO OIDC_ACTIVE_KEY_VERSION=$VERSION_NUEVA --project-ref $REF
   for f in cli-cloud-token cli-cloud-connection-complete cli-cloud-connection-verify; do
     supabase functions deploy $f --project-ref $REF --workdir $BACKEND
   done
   ```
   Verifica con una emisión de prueba que el `kid` de la cabecera del JWT es el nuevo:
   `echo "$JWT" | cut -d. -f1 | base64 -d 2>/dev/null | jq -r .kid`.
5. **Esperar ≥ 2 h** (10 min del JWT + 1 h del token de Azure + margen).
6. **Retirar la vieja.**
   ```sh
   node scripts/generar-jwks.mjs --vault $KV --key vex-oidc-signing > sites/$ENV/jwks.json   # solo la más reciente
   ```
   PR, merge y aprobar. Cuando el sitio publique una sola llave:
   ```sh
   az keyvault key set-attributes --id $VIEJA_URL --enabled false
   ```
   **No se borra** la versión: puede hacer falta para investigar.
7. **Verificar.** Monitor en `VEX_MONITOR_OK`; una emisión de prueba canjea en Entra.

## Cómo deshacer

- En los pasos 1–3 no hay nada que deshacer: la llave activa no cambió. Para abandonar, publica de nuevo solo la vieja y deshabilita la versión nueva.
- En el paso 4: restaura los dos secretos anteriores (gestor de contraseñas) y redespliega las mismas funciones.
- Después del paso 6 no se vuelve atrás: se rota hacia adelante con una versión nueva.

## Qué comunicar

Nada a los usuarios (no hay corte). Anota fecha, versiones y duración en `registro-de-simulacros.md` si fue un ensayo, o en la bitácora de operación si fue real.
