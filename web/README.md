# Faz3a interactive prototype

## Live mode

The same pages run on the real backend when `config.js` says `live: true`. The Render image
(infra/render/Dockerfile) serves this folder at `/`, the admin console at `/admin/` and the API
at `/api`, and writes that `config.js` (with the Turnstile site key). `live.js` then replaces the
sample data with the API: account sign-in, nearby pins on an OpenStreetMap map of Tunisia,
posting a request, accepting one, private chat, confirming and rating. `live-offers.js`
connects the available-help screens to persistent offer, reservation, chat and rating endpoints.
Offer updates are checked while the relevant page is open. Demo scenarios stay hidden in live mode.
Anywhere else (Vercel, `py -m http.server`), `config.js` says `live: false` and this stays the
prototype below.

Tunisian Arabic Derija in Arabic script with a right-to-left layout, designed for mobile first, with a desktop map and request list.

# Start Here :

RUN LOCALLY
1. Extract the ZIP.
2. Open a terminal in the faz3a-website folder.
3. Run: py -m http.server 8080 --directory web
4. Open http://localhost:8080/ in your browser.

No package installation or build step is required.
Serve the site over HTTP instead of opening index.html directly, so SVG icons
and all other assets load consistently.

MAIN FILES
- web/index.html: page shell
- web/app.js: screens, interactions and sample data
- web/styles.css and dist/refinements.css: styling and responsive layout
- web/assets/: icons, Arabic wordmark font, Tunisian flag and Tunis map
- web/vendor/: bundled Leaflet map library and license
- README.md: prototype scope and project notes

This is the complete frontend prototype. Requests and profile edits are saved
in the browser's local storage. A production backend is not included.

## Interface

The charcoal-and-teal dark theme keeps the original Lucide icons and category identities. The interface uses system Arabic fonts. The Arabic wordmark uses a tiny, locally bundled Noto Kufi Arabic Bold subset with its OFL license. Map imagery stays geographically unchanged with muted colors for legibility. Phone spacing gives the map more room while retaining large touch controls. The header Prototype button is removed; the explanation of demonstration data remains in Profile.

Theme foundation: `#111B1F` canvas, `#19262B` surface, `#223238` raised surface, `#EDF4F2` text, `#A9BBB8` secondary text, and `#6BD0BE` primary action with `#0C2925` text. Inspired by [Carbon’s dark layering guidance](https://www.carbondesignsystem.com/building-blocks/foundations/color/overview); foreground/background pairs were checked against [WCAG contrast guidance](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html).

Button presses and panel openings use brief CSS transform/opacity effects and honor reduced-motion preferences. Arabic fields and placeholders stay right aligned. Compact OpenStreetMap attribution is linked and kept clear of the request button.

The community slogan is «مع بعضنا تونس خير», paired with a compact Tunisian flag badge. The Request help action has a larger touch area, heavier label, an inset plus icon and a static dark separation ring; its placement is unchanged.

## Scope

Nearby map/list, search and category/urgency/radius filters, a three-step request form, requester and helper journeys, organization participation, private meeting-point states, request messages, completion and ratings, and editable profile/preferences.

All people, requests, conversations, trust counts, and meeting points are fictional demonstration data. Changes stay in this browser's local storage. Matching, notifications, account authentication, identity verification, and AI are not connected to production services. The optional writing guide uses local examples. Demo controls explicitly simulate an accepting helper or a requester's confirmation. Reset is in Profile.

The privacy states demonstrate the intended interface. A production backend must independently enforce authorization and avoid delivering private coordinates to unauthorized clients; this client-side prototype is not a security implementation.

## Assets

Leaflet 1.9.4 and selected Lucide icons are bundled locally with their licenses. The central Tunis basemap is a local OpenStreetMap raster mosaic; attribution appears on the map. Map labels use the source map's native names. Geography is real; request locations are illustrative.

The bundled Tunisian flag SVG is from [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Flag_of_Tunisia.svg), listed as public domain; its original red/white artwork is unchanged.

## Demo paths

1. Nearby → a flat-tire request → Accept request → I'm on my way → I've arrived → Help completed → Demo confirmation.
2. Request help → fill the three steps → publish → Demo helper acceptance → confirm help → rate.
3. Medical filter → the official donation request → join → review a volunteer participation without closing the whole organization request.

The Site hosting manifest is in `.openai/hosting.json`.
