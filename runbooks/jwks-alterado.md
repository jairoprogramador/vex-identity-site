# Respuesta a un JWKS alterado (`VEX_MONITOR_ALERTA`)

**Objetivos:** detección ≤ 5 min (la da el monitor), restauración ≤ 15 min.

| | |
|---|---|
| Cuándo | Llega la alerta `alerta-jwks-diferente`, o el aviso de Certificate Transparency muestra un certificado inesperado |
| Quién | El dueño. Anota la hora de la alerta |

## Requisitos

Acceso con FIDO2 a Cloudflare (cuenta dedicada), al registrador del dominio y a GitHub; `az` con lectura de Application Insights.

## Pasos

1. **Leer el mensaje.** Indica el objetivo (`prod`/`dev`) y la regla:

   | Regla | Significa |
   |---|---|
   | `jwks_llave_desconocida:<kid>` | Se publica una llave que no está en Key Vault: **trátalo como ataque** |
   | `jwks_kid_no_es_huella:<kid>` / `jwks_miembro_privado:<kid>` / `jwks_malformado` | El JWKS no es el que genera `generar-jwks.mjs` |
   | `jwks_sin_llave_activa` | Falta la llave activa: los tokens del portal no validan (¿rotación a medias?) |
   | `documento_distinto` | El documento de descubrimiento cambió |
   | `cert_emisor_no_permitido:<O>` | Certificado TLS de otra CA: ¿cambió Cloudflare de CA o es un secuestro de DNS? |
   | `http_estado:<n>` / `content_type:<valor>` | El sitio no responde 200 `application/json` (o redirige) |
   | `consulta_fallida:<origen>:<motivo>` | El monitor no pudo comprobar (red, Key Vault, TLS) |
   | `configuracion …` | Ajustes del monitor inválidos |

   Consulta de las últimas trazas:
   ```kusto
   traces | where message startswith "VEX_MONITOR" | order by timestamp desc | take 20
   ```
2. **Contener (≤ 15 min).** Usa el **rollback de Cloudflare**: *Workers & Pages → proyecto → Deployments → último despliegue bueno → Rollback to this deployment*. `gh workflow run publicar.yml` no basta si el repo mismo está comprometido. Si no se puede entrar a Cloudflare: cambiar el registro `id` en el DNS hacia un hosting de respaldo (pendiente de documentar aquí cuando exista).
3. **Investigar** quién cambió qué: *Audit log* de Cloudflare; `git log --show-signature` y la pestaña *Actions* del repo; historial del DNS y del registrador; certificados nuevos en `https://crt.sh/?q=%25.vexja.com`.
4. **Si hubo una llave ajena publicada** durante la ventana: es una posible emisión no autorizada → pasos 6–8 de `rotacion-emergencia.md` sobre las conexiones, **y** rotar la contraseña y las llaves de la cuenta implicada (Cloudflare, GitHub o registrador) y el token de Cloudflare del ambiente (`CLOUDFLARE_API_TOKEN_DEV` o `CLOUDFLARE_API_TOKEN_PROD`).
5. **Verificar y cerrar.** El monitor vuelve a `VEX_MONITOR_OK` y la alerta se resuelve. Anota el incidente (o el simulacro) en `registro-de-simulacros.md`.

## Cómo deshacer

El rollback de Cloudflare es reversible desde el mismo panel. Un falso positivo recurrente se corrige en `comprobar.js` del monitor por PR; nunca desactivando la regla de alerta.

## Qué comunicar

Si solo hubo indisponibilidad: nada. Si hubo una llave ajena publicada: la plantilla de `rotacion-emergencia.md`, indicando la ventana exacta.
