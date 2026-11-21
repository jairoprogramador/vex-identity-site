# Rotación de emergencia de la llave de firma

**Objetivo:** ≤ 30 minutos de punta a punta. Sin esperas: se aceptan minutos de emisiones fallidas.

| | |
|---|---|
| Cuándo | La alerta `alerta-firma-sin-fila-<amb>` dispara sin explicación, o se sospecha que alguien firmó o tuvo el certificado del firmante |
| Quién | El dueño. Anota la hora de inicio antes de tocar nada |

## Requisitos

Los de `rotacion-llave.md`, más rol *Owner* o *User Access Administrator* en la suscripción (para quitar y devolver el rol del firmante).

```sh
export ENV=dev                         # o prod
export KV=kv-vex-identity-$ENV
export REF=<ref del proyecto de Supabase>
export BACKEND=<ruta local del repo del backend>
export KV_ID=$(az keyvault show -n $KV --query id -o tsv)
export SP_OID=$(az ad sp list --filter "displayName eq 'vex-portal-signer-$ENV'" --query '[0].id' -o tsv)
export VIEJA_URL=$(az keyvault key show --vault-name $KV --name vex-oidc-signing --query key.kid -o tsv)
```

## Pasos

1. **Cortar la firma ya.**
   ```sh
   az keyvault key set-attributes --id $VIEJA_URL --enabled false
   ```
   Desde aquí nadie (ni el portal) firma con esa versión: la emisión responde `signing_unavailable`. Anota la hora.
2. **Frenar al firmante** (se restituye en el paso 5).
   ```sh
   az role assignment delete --assignee $SP_OID --role vex-kv-signer --scope "$KV_ID/keys/vex-oidc-signing"
   ```
3. **Nueva versión de la llave.**
   ```sh
   az keyvault key create --vault-name $KV --name vex-oidc-signing --kty RSA --size 2048 \
     --ops sign verify --protection software -o none
   NUEVA_URL=$(az keyvault key show --vault-name $KV --name vex-oidc-signing --query key.kid -o tsv)
   VERSION_NUEVA=${NUEVA_URL##*/}
   ```
4. **Publicar solo la nueva.**
   ```sh
   node scripts/generar-jwks.mjs --vault $KV --key vex-oidc-signing > sites/$ENV/jwks.json
   KID_NUEVO=$(jq -r '.keys[0].kid' sites/$ENV/jwks.json)
   ```
   PR, merge, aprobar `production`. Los tokens firmados con la llave vieja dejan de validar en cuanto Entra relee el JWKS.
5. **Certificado nuevo, rol y llave activa.**
   ```sh
   VEX_BACKEND_DIR=$BACKEND scripts/rotar-certificado.sh $ENV signer $REF --reemplazar-todas
   az role assignment create --assignee-object-id $SP_OID --assignee-principal-type ServicePrincipal \
     --role vex-kv-signer --scope "$KV_ID/keys/vex-oidc-signing"
   supabase secrets set OIDC_ACTIVE_KID=$KID_NUEVO OIDC_ACTIVE_KEY_VERSION=$VERSION_NUEVA --project-ref $REF
   for f in cli-cloud-token cli-cloud-connection-complete cli-cloud-connection-verify; do
     supabase functions deploy $f --project-ref $REF --workdir $BACKEND
   done
   ```
   Si también se sospecha del sumidero: `scripts/rotar-certificado.sh $ENV audit $REF --reemplazar-todas`.
6. **Revisar la auditoría.** En la base:
   ```sql
   select * from cloud_token_issuances where issued_at > '<hora de inicio de la sospecha>' order by issued_at;
   ```
   En Log Analytics (workspace `law-vex-identity-<amb>`):
   ```kusto
   AzureDiagnostics
   | where ResourceProvider == "MICROSOFT.KEYVAULT" and OperationName has "Sign"
   | project TimeGenerated, CallerIPAddress, identity_claim_appid_g, ResultType
   ```
   Toda firma sin fila en `VexIssuance_CL`/`cloud_token_issuances` es ajena: identifica las conexiones afectadas.
7. **Si hubo firmas ajenas:** revoca las conexiones afectadas
   ```sql
   update cloud_connections set status = 'revoked', revoked_at = now() where id in (...);
   ```
   y avisa a sus dueños para que ejecuten `vex disconnect <amb>` (retira la credencial federada y los roles).
8. **Comunicar** (plantilla abajo).

## Cómo verificar

- Durante el paso 1: la emisión responde 502 `signing_unavailable`.
- Al terminar: una emisión de prueba responde 200 con el `kid` nuevo y canjea en Entra; el monitor está en `VEX_MONITOR_OK`; `az ad app credential list --id <appId>` muestra solo la credencial nueva.

## Cómo deshacer

No se deshace: la llave vieja se considera comprometida y queda deshabilitada (no borrada, para la investigación). Si algo falla a mitad, se continúa desde el paso que falló.

## Qué comunicar

> **Qué pasó:** detectamos <qué> el <fecha y hora UTC>.
> **Desde cuándo:** <ventana de exposición>.
> **Qué hicimos:** deshabilitamos la llave de firma, publicamos una nueva y rotamos las credenciales del portal. <Revocamos N conexiones.>
> **Qué debes hacer:** vuelve a ejecutar `vex <paso> <ambiente>`; las conexiones activas siguen valiendo. <Si tu conexión fue revocada: `vex disconnect <amb>` y `vex bootstrap`.>
