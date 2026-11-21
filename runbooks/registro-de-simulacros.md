# Registro de simulacros

Una fila por ensayo o incidente real. Los tiempos son de reloj, medidos; las esperas reducidas en dev se anotan como tales.

| Fecha | Ambiente | Runbook | Inicio | Fin | Duración | Objetivo | ¿Cumplido? | Observaciones (pasos improvisados, correcciones al runbook) |
|---|---|---|---|---|---|---|---|---|
| | dev | `rotacion-llave.md` | | | | 0 emisiones fallidas | | |
| | dev | `rotacion-emergencia.md` | | | | ≤ 30 min | | |
| | dev | `rotacion-certificado.md` (signer) | | | | emisión en 200 durante y después | | |
| | dev | `rotacion-certificado.md` (audit) | | | | emisión en 200 durante y después | | |
| | dev | `jwks-alterado.md` | | | | detección ≤ 5 min, restauración ≤ 15 min | | |
