# Agenda

Een snelle, offline-first agenda + takenapp met slepen, slimme voorstellen en koppeling met Google.

## Wat kan het

- **Weekoverzicht**, tik op een dag voor de **dagweergave** (swipe links/rechts om te bladeren).
- **Slepen**: afspraken verplaatsen (ook naar een andere dag), onderkant slepen om de duur te wijzigen,
  taken vanuit de lijst/lade **in de agenda slepen** om er tijd voor te blokken, of op een dagkop laten vallen om de deadline te zetten.
  Op de telefoon: **even vasthouden** en dan slepen.
- **Typen in gewone taal**: `morgen 14:00 tandarts`, `vrijdag 9-10:30 overleg @ kantoor`, `half 3 koffie met Anna 30 min`,
  `taak boodschappen zaterdag`, `12 december kerstborrel hele dag`. Je ziet live wat er wordt aangemaakt. Ook inspreken (🎤) kan.
- **Voorstellen (neemt zelf initiatief)**:
  - afspraken en taken uit je berichten (Gmail automatisch, WhatsApp/sms via plakken of *Delen → Agenda*);
  - taken met een deadline automatisch in een vrij blok plannen, en waarschuwen als er geen ruimte meer is;
  - een pauze na lange reeksen afspraken, reistijd voor afspraken met een locatie, “voorbereiden”-taken voor presentaties/gesprekken;
  - waarschuwing bij een overvolle dag.
  - Optioneel: **✨ Slim analyseren** met Claude (eigen Anthropic API-sleutel) voor veel betere herkenning in rommelige berichten.
- **Google**: tweerichtings-sync met Google Agenda en Google Taken, Gmail alleen-lezen.
- **Stabiel**: alles wordt eerst lokaal opgeslagen; wijzigingen gaan via een wachtrij naar Google met retries, dus offline werken
  of een verlopen sessie kost nooit data. Ongedaan maken (ook met `z`), back-up export/import, foutscherm in plaats van een crash.

Sneltoetsen (desktop): `n` of `/` nieuw item · `←`/`→` bladeren · `t` vandaag · `w`/`d` week/dag · `z` ongedaan maken.

## Starten

```bash
cd agenda
npm install
npm run dev        # ontwikkelen op http://localhost:5173
npm run build      # productie-build in dist/
npm test           # unit-tests (parser, voorstellen, sync)
npm run build && npm run e2e   # browsertest: slepen, touch, voorstellen, herladen
```

`dist/` is een statische site: zet hem op Firebase Hosting, Netlify, GitHub Pages, App Engine (static handlers) of je eigen server.
Gebruik **https**, anders werken Google-login, installeren als app en inspreken niet.

## Google koppelen (eenmalig, ±5 minuten)

1. Ga naar <https://console.cloud.google.com/>, maak een project (bijv. “Agenda”).
2. **APIs & Services → Library**: zet **Google Calendar API**, **Google Tasks API** en (optioneel) **Gmail API** aan.
3. **OAuth consent screen**: type *External*, vul naam en e-mail in, voeg jezelf toe als **test user**.
4. **Credentials → Create credentials → OAuth client ID** → type *Web application*.
   Bij **Authorized JavaScript origins** zet je het adres waar de app draait, bijv. `http://localhost:5173` en `https://jouw-domein.nl`.
5. Kopieer de **Client ID** naar *Instellingen → Google OAuth Client ID* in de app (of zet `VITE_GOOGLE_CLIENT_ID` in `.env.local`) en klik **Verbind met Google**.

Tokens blijven in je browser; er is geen server tussen jou en Google.

## Op je telefoon

Open de app in Chrome/Safari en kies **Toevoegen aan beginscherm**. Daarna verschijnt *Agenda* in het deelmenu (Android):
deel een WhatsApp-bericht met de app en je krijgt meteen voorstellen.

## Opbouw

| Bestand | Wat |
|---|---|
| `src/lib/parser.ts` | Nederlandse tekst → afspraak/taak, en berichten → kandidaten |
| `src/lib/suggestions.ts` | Proactieve voorstellen (puur, deterministisch) |
| `src/lib/store.ts` | Lokale opslag, wachtrij (outbox), ongedaan maken |
| `src/lib/sync.ts` / `google.ts` | Google Agenda/Taken/Gmail, retries, token-vernieuwing |
| `src/lib/drag.ts` | Eén sleepsysteem voor muis en touch |
| `src/lib/ai.ts` | Optionele analyse met Claude (alleen met eigen sleutel) |
| `src/components/TimeGrid.tsx` | Week-/dagraster |
