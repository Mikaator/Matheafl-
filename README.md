# matheafl

A*-Algorithmus (und Dijkstra) auf OpenStreetMap, Schritt für Schritt animiert.

- Version 1: https://matheafl.mikaaaa.com
- Version 2: https://matheafl.mikaaaa.com/vers2 (mit „Zusammen ausprobieren“)

## Aufbau
- `public/` – statische Seiten (Version 1 und `vers2/`)
- `worker/index.js` – Cloudflare Worker: liefert `public/` aus und betreibt die Mehrspieler-Lobby (`/api/lobby…`) mit einem Durable Object pro Lobby (WebSocket)
- `wrangler.jsonc` – Worker-Name, Domain, Durable-Object-Binding und Migration
