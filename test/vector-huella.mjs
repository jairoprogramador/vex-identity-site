// Llave pública fija (solo n y e; la privada se descartó al generarla) y el kid que
// calcula openssl para ella:
//   printf '{"e":"%s","kty":"RSA","n":"%s"}' "$E" "$N" | openssl dgst -sha256 -binary \
//     | openssl base64 -A | tr '+/' '-_' | tr -d '='
// vex-identity-monitor usa este mismo vector: si cambia aquí, cambia allí.
export const VECTOR = {
  n: 'yazK9CJ65tFX8zMvXiCrFp7Eve2KP9h8tqH9yo8FDxoguHMXREhMY5t8iwIzLjhw3b7_-AaWkvvUrzdsNR439s51YWHam9kNj7QCU3mxmka61bxpa_wtKOyxOJ7Y5JpZAtSDmdTOirEithMchDYEWR6MDk0Uzlwby-uPO7KMoqo6DSpzuhLegtXUOP1WZx7bzLTFqsUsfMPAkIfYmj9Oe5z1-O-qHdx_tshQBBNcN1Pk14X0JE3DNSUDFA9ZQVpk53i81QO7T4MA-7-hQ-pIKxE9kLAxcSJ155-lYpD3z9fQatxxuWv4EFSNTBiJkpLVpcN5tFcul8ZtImdzpBykCw',
  e: 'AQAB',
  kid: 'yu5IiuIO3B47zndqQyUpes9bI1R3SCMftihU1K_5omI',
};
