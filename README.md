# matheafl

A*-Algorithmus (und Dijkstra) auf OpenStreetMap, Schritt für Schritt animiert.

- Neue Version: https://matheafl.mikaaaa.com
- Alte Version: https://matheafl.mikaaaa.com/Altenberg

## Aufbau
- `public/` – statische Seiten (neue Version unter `/`, alte unter `/Altenberg`)
- `worker/index.js` – Cloudflare Worker: liefert `public/` aus und betreibt die Mehrspieler-Lobby (`/api/lobby…`) mit einem Durable Object pro Lobby (WebSocket)
- `wrangler.jsonc` – Worker-Name, Domain, Durable-Object-Binding und Migration
