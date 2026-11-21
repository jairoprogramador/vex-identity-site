# Rotación del certificado de los service principals

Certificados de 45 días que se rotan cada 30: `vex-portal-signer-<amb>` (firma) y `vex-audit-writer-<amb>` (sumidero de auditoría), en dev y en prod. El día 1 de cada mes el workflow `recordatorio-rotacion.yml` abre un *issue* que lo recuerda.

| | |
|---|---|
| Cuándo | Cada mes (issue automático), o de inmediato si se sospecha de la llave privada del certificado |
| Quién | El dueño, en su máquina |
| Duración | ~5 min por certificado, más un borrado una hora después |

## Requisitos

- `az login --tenant <tenant del ambiente>` con permiso para gestionar las aplicaciones `vex-portal-signer-*` y `vex-audit-writer-*` (su propietario, o *Application Administrator*).
- `supabase login` con acceso al proyecto del ambiente; `openssl`.
- El repo del backend clonado y al día en la rama desplegada (el script redespliega sus funciones).

## Pasos

1. **Rotar** (uno por certificado y ambiente):
   ```sh
   export VEX_BACKEND_DIR=<ruta local del repo del backend>
   scripts/rotar-certificado.sh dev signer <ref-dev>
   scripts/rotar-certificado.sh dev audit  <ref-dev>
   ```
   El script, en este orden y deteniéndose al primer error: genera llave y certificado en una carpeta temporal privada, añade la credencial **en paralelo** (`--append`), cambia los secretos `KV_CLIENT_CERT_*` o `AUDIT_CERT_*` en Supabase, redespliega las funciones que los leen y comprueba que el certificado nuevo autentica contra Entra (en una sesión de `az` aislada: la tuya no cambia). Al final imprime los comandos para borrar las credenciales anteriores.
2. **Verificar una emisión** real (la prueba de 05.11): debe responder 200.
3. **Una hora después**, borrar las credenciales anteriores con los comandos que imprimió el script (`az ad app credential delete --id <appId> --key-id <id>`).
4. **Comprobar** que queda una sola: `az ad app credential list --id <appId> --cert --query '[].{id:keyId,fin:endDateTime}' -o table`.
5. Cerrar el *issue* con la fecha y la edad del certificado anterior.

**Emergencia:** con `--reemplazar-todas` el script borra las credenciales anteriores en el mismo acto (lo usa `rotacion-emergencia.md`).

## Cómo deshacer

Mientras no se borre la credencial anterior no hay corte posible, pero su llave privada ya no existe en ningún sitio (solo vivía en Supabase): no se "vuelve" a ella. Si el script falla:

| Falló en | Estado | Qué hacer |
|---|---|---|
| Pasos 1–2 del script | Supabase sigue con el certificado anterior; puede quedar una credencial nueva sin usar en Entra | Repetir el script; borrar después la credencial huérfana |
| Pasos 3–5 del script | Supabase puede tener ya el certificado nuevo | Repetir el script hasta que termine; no borrar nada antes |

## Qué comunicar

Nada: no hay corte. Si la rotación fue por sospecha, sigue además `rotacion-emergencia.md`.
