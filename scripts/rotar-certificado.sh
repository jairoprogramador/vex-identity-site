#!/usr/bin/env bash
# Rota el certificado de un service principal del emisor (runbooks/rotacion-certificado.md).
#
# Uso:  VEX_BACKEND_DIR=<repo del backend> \
#         scripts/rotar-certificado.sh <dev|prod> <signer|audit> <ref-supabase> [--reemplazar-todas]
#
# Corre en la máquina del operador, con su sesión de az (en el tenant del ambiente)
# y de supabase. Añade una credencial nueva en paralelo, cambia los secretos de
# Supabase, redespliega y verifica que el certificado nuevo autentica. Se detiene
# al primer error; la credencial anterior sigue valiendo hasta que se borra.
# No imprime material sensible y no deja archivos: todo vive en una carpeta
# temporal privada que se borra al salir.
set -euo pipefail

info() { printf '>> %s\n' "$*" >&2; }
fallar() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
uso() { fallar "uso: VEX_BACKEND_DIR=... $0 <dev|prod> <signer|audit> <ref-supabase> [--reemplazar-todas]"; }

[[ $# -ge 3 && $# -le 4 ]] || uso
AMB=$1
CUAL=$2
REF=$3
REEMPLAZAR_TODAS=no
case "${4:-}" in
  '') ;;
  --reemplazar-todas) REEMPLAZAR_TODAS=si ;;
  *) uso ;;
esac

case "$AMB" in dev | prod) ;; *) uso ;; esac
[[ "$REF" =~ ^[a-z0-9]{20}$ ]] || fallar "ref de Supabase inválida (20 caracteres a-z0-9)"
# Funciones que leen estos secretos al arrancar; se pueden cambiar con VEX_FUNCIONES.
case "$CUAL" in
  signer)
    APP_NAME="vex-portal-signer-$AMB"
    PREFIJO="KV_CLIENT_CERT"
    FUNCIONES="${VEX_FUNCIONES:-cli-cloud-token cli-cloud-connection-complete cli-cloud-connection-verify}"
    ;;
  audit)
    APP_NAME="vex-audit-writer-$AMB"
    PREFIJO="AUDIT_CERT"
    FUNCIONES="${VEX_FUNCIONES:-cli-cloud-token}"
    ;;
  *) uso ;;
esac
[[ "$FUNCIONES" =~ ^[a-z0-9\ -]+$ ]] || fallar "VEX_FUNCIONES solo admite nombres de función separados por espacios"

for comando in az openssl supabase awk; do
  command -v "$comando" >/dev/null 2>&1 || fallar "falta el comando '$comando'"
done
[[ -d "${VEX_BACKEND_DIR:-}/supabase/functions" ]] \
  || fallar "VEX_BACKEND_DIR debe apuntar al repo del backend (el que contiene supabase/functions)"

base64url() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }

# El certificado tarda unos segundos en ser aceptado por Entra.
autentica_con_el_certificado_nuevo() {
  local intento
  for intento in 1 2 3 4 5 6; do
    if AZURE_CONFIG_DIR="$D/az" az login --service-principal --username "$APP_ID" --tenant "$TENANT" \
      --certificate "$D/ambos.pem" --allow-no-subscriptions -o none 2>/dev/null; then
      return 0
    fi
    sleep 10
  done
  return 1
}

TENANT=$(az account show --query tenantId -o tsv)
APP_ID=$(az ad app list --filter "displayName eq '$APP_NAME'" --query '[].appId' -o tsv)
[[ -n "$APP_ID" && "$APP_ID" != *$'\n'* ]] || fallar "debe existir exactamente una aplicación $APP_NAME en este tenant"
VIEJAS=$(az ad app credential list --id "$APP_ID" --cert --query '[].keyId' -o tsv)

umask 077
D=$(mktemp -d)
trap 'rm -rf "$D"' EXIT

info "1/5 certificado nuevo de 45 días para $APP_NAME"
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$D/llave.pem" 2>/dev/null
openssl req -new -x509 -key "$D/llave.pem" -out "$D/cert.pem" -days 45 -subj "/CN=$APP_NAME" -sha256

info "2/5 credencial nueva en paralelo (la anterior sigue activa)"
az ad app credential reset --id "$APP_ID" --cert "@$D/cert.pem" --append -o none

info "3/5 secretos ${PREFIJO}_* en Supabase ($REF)"
X5T=$(openssl x509 -in "$D/cert.pem" -outform der | openssl dgst -sha256 -binary | base64url)
{
  printf '%s_THUMBPRINT_S256=%s\n' "$PREFIJO" "$X5T"
  printf '%s_KEY_PEM="%s"\n' "$PREFIJO" "$(awk '{printf "%s\\n", $0}' "$D/llave.pem")"
} >"$D/secretos.env"
supabase secrets set --env-file "$D/secretos.env" --project-ref "$REF" >/dev/null

info "4/5 redespliegue para que las funciones lean el secreto nuevo"
for funcion in $FUNCIONES; do
  supabase functions deploy "$funcion" --project-ref "$REF" --workdir "$VEX_BACKEND_DIR" >/dev/null
done

info "5/5 verificación: el certificado nuevo autentica contra Entra"
cat "$D/llave.pem" "$D/cert.pem" >"$D/ambos.pem"
# Sesión aislada de az: la del operador no cambia.
autentica_con_el_certificado_nuevo \
  || fallar "el certificado nuevo no autentica; la credencial anterior sigue en Entra, pero Supabase ya usa la nueva: repite el script"

if [[ -z "$VIEJAS" ]]; then
  info "listo. No había credenciales anteriores."
elif [[ "$REEMPLAZAR_TODAS" == si ]]; then
  for id in $VIEJAS; do
    az ad app credential delete --id "$APP_ID" --key-id "$id" -o none
  done
  info "listo. Credenciales anteriores borradas (--reemplazar-todas)."
else
  info "listo. Tras verificar una emisión y esperar >= 1 h, borra las credenciales anteriores:"
  for id in $VIEJAS; do
    printf '  az ad app credential delete --id %s --key-id %s\n' "$APP_ID" "$id"
  done
fi
