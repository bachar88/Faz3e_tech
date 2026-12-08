# Faz3a 1.1 — UI component guide

This guide describes the visual language of the interactive frontend prototype. Keep the approved charcoal/mint identity, Tunisian Derija copy, Arabic wordmark, and existing Lucide symbols when connecting or extending the interface.

## Design tokens

The shared CSS variables live in [`dist/styles.css`](../dist/styles.css). Later stylesheets refine the responsive layout and component states.

| Token | Value | Use |
|---|---|---|
| `--bg` | `#111B1F` | Page canvas |
| `--surface` | `#19262B` | Header, cards, panels |
| `--surface-raised` | `#223238` | Inputs and secondary layers |
| `--ink` | `#EDF4F2` | Primary text |
| `--muted` | `#A9BBB8` | Supporting text |
| `--primary` | `#6BD0BE` | Main actions and active navigation |
| `--primary-dark` | `#83DDCB` | Brighter interaction state |
| `--primary-soft` | `#1D3A35` | Subtle selection background |
| `--on-primary` | `#0C2925` | Text/icons on mint buttons |
| `--border` | `#35484C` | Panel separators |
| `--control-border` | `#728C8F` | Input/control boundaries |
| `--danger` | `#F39BA2` | Errors and destructive actions |
| `--danger-soft` | `#402A32` | Destructive-action background |

### Category colors

Category color supplements its label and icon. Never make color the only way to distinguish categories or states.

| Category | Icon symbol | Foreground | Background |
|---|---|---|---|
| نقل | `car` | `#80B6E8` | `#1D3549` |
| صحّة | `heart` | `#F08C96` | `#412D36` |
| ضروريات | `shopping-bag` | `#7BC591` | `#233D31` |
| طاقة | `zap` | `#E8BC65` | `#3F3625` |

## Typography and direction

- Document language/direction: `lang="ar-TN"`, `dir="rtl"`.
- Interface stack: `"Noto Sans Arabic", "Segoe UI", Tahoma, Arial, sans-serif`; the root size is `16px`.
- The bundled **Faz3a Arabic** font is a small wordmark subset. Use it for **فزعة** only, not arbitrary body text.
- Keep body and input text readable on phones; inputs use `1rem`. Supporting metadata may be smaller, but primary actions and important instructions must remain easy to read.
- User-authored titles, descriptions, nicknames, and messages use `dir="auto"` or an isolated `<bdi>` value. Arabic placeholders remain right aligned.
- Do not apply Latin letter spacing to Arabic text. Let long titles and mixed Arabic/Latin content wrap rather than clip.
- Keep geography and map controls in their intended map coordinate direction; surrounding UI remains RTL.
- Use **نومرو التليفون** for phone number throughout the Derija interface, including field labels, privacy guidance, and validation.

## Layout and spacing

Use the existing spacing rhythm: **4, 8, 12, 16, 20, 24, 32px**. Match the nearest existing component instead of introducing a new arbitrary offset for each screen.

| Element | Guideline |
|---|---|
| Phone page gutter | Usually 20px; 16px on compact phones |
| Card/panel padding | Usually 20px; compact variants around 16–19px |
| Shared panel radius | `--radius: 14px`; phone variants may use 12px |
| Button radius | 9px |
| Main phone navigation | Three destinations; 60px in portrait, 72px in landscape, plus safe-area accommodation |
| Phone header | 56px in portrait; 62px in landscape |
| Responsive break | Phone layout at 760px and below; compact adjustments at 370px |

Avoid fixed content heights for forms and conversation text. Panels must scroll when the viewport shrinks or text grows. Fixed/sticky actions need enough document padding to keep the final content reachable.

## Core components

| Component | Purpose | Required interaction states |
|---|---|---|
| `.btn.primary` | The main action for the current task | Default, hover, focus, pressed, disabled, busy |
| `.btn.secondary` | Alternative or back action | Default, hover, focus, pressed, disabled |
| `.btn.ghost` / `.text-button` | Lower-emphasis contextual action | Default, focus, pressed; readable label |
| `.btn.danger` | Confirm cancellation or removal | Confirmed choice in a dialog; not the default selected action |
| `.icon-button` | Close, map control, compact action | Accessible name plus visible focus |
| `.form-field` | Labeled input and supporting text | Empty, filled, focused, invalid, disabled |
| `.category-option` / `.urgency-option` | Single choice | `aria-pressed` mirrors selection; icon and label remain visible |
| `.panel` | Related content/actions | Consistent heading, spacing, and action hierarchy |
| `.status-label` | Request lifecycle status | Text explains meaning independently of color |
| `.modal.sheet` | Focused choice or confirmation | Open, scrollable content, explicit close, Escape, focus return |
| `.toast` | Brief non-blocking confirmation | Announced with a polite live region; never the only record of a critical failure |

### Main request action

The **نستحق معاونة** action remains the strongest action on the nearby screen. Its phone target is **56px high**; the desktop header variant is **50px high**. The original plus icon stays inside a subtle circular treatment. The static dark ring/shadow separates it from the map.

Keep it clear of the bottom navigation, map attribution, and the selected-request panel. Do not add a repeating pulse or other continuous attention animation.

### Nearby sections and offer action

The compact section switch inside **قريب ليا** separates **طلبات معاونة** from **معاونة متوفّرة**. It uses the existing mint selection treatment and clear text. This is a choice of content within Nearby, so it adds no bottom-navigation destination. Keep the slogan and flag, and protect the map's usable phone height when placing the switch. In portrait, use a 34px-high visual track inside 44px-high choices, with 13px of visible separation below the slogan. Decorative backgrounds do not intercept taps, and the keyboard focus outline covers the full target. The map fills the space reclaimed from the header, navigation, and discovery controls; its zoom controls and main request action retain their existing touch targets. These portrait adjustments live in `dist/portrait.css` and preserve the desktop and landscape layouts.

Request and offer discovery reuse shared intro/control markup for the slogan, flag, section switch, location, search, and category choices. `dist/discovery.css` supplies a common palette, typography, spacing, and filter treatment. Keep this header consistent as people switch between request map/list content and available-help cards.

The primary action changes with the selected section: **نستحق معاونة** for requests, **نعرض معاونة** for available help. Its position, shape, icon treatment, and touch target should feel like the same component. Offer detail/active screens must use wording that distinguishes receiving help from giving it.

The portrait spacing revision was browser-reviewed at 390 × 844 and 320 × 720. After the slogan/switch spacing refinement, map height increased from the original 402px to 455px and from 281px to 333px respectively (rounded CSS pixels; browser chrome and device safe areas can change the available space). The section choices remain 44px high, category controls are at least 44 × 46px, bottom-navigation targets are at least 52px high, map controls remain 44 × 44px, and the request action remains 56px high. The request preview, return to the main action, offer switching, and translated login validation were checked without application console errors. The refined switch was visually reviewed in both Nearby sections, with successful switching and no horizontal overflow at either phone width.

For portrait viewports up to 660px high, place the map's main request action in the opposite corner from its zoom/recenter controls, with enough bottom clearance for the map credit. Limit the selected-request preview to the available map height and let its contents scroll. At 320 × 568, browser review confirmed the action clears both controls and attribution, the selected-request preview stays within the map, and the page has no horizontal overflow.

### Forms

- Keep labels visible after typing; a placeholder does not replace a label.
- Put an error beside the relevant field, link it through `aria-describedby`, and set `aria-invalid` only while invalid.
- Focus the first invalid field after submission. Preserve every other entered value.
- Busy submission disables repeat activation and uses action-specific wording.
- An unsuccessful submission preserves the draft and offers retry.
- Discarding a draft is an explicit confirmed action.

### Login and signup

The account screens use the same charcoal surfaces, mint primary action, rounded fields, and Arabic typography as the rest of the app. Keep the focus on a compact form; there is no decorative hero image, new icon family, or additional bottom-navigation destination.

- Login contains phone number and password. Signup adds one name field. Do not add email, phone verification, a second password field, or a profile-completion questionnaire to this template.
- Use visible labels, 16px input text, comfortable vertical spacing, and primary actions at least 48px high.
- Phone values display left to right inside the RTL form; Arabic labels and helper/error copy remain right aligned. Accept pasted spaces and Arabic numerals rather than forcing re-entry.
- Use the existing Lucide `eye` / `eye-off` symbols in a 44px password-visibility button. Keep **نوري كلمة السر / نخبّي كلمة السر** as its accessible labels, update `aria-pressed` with visibility, and retain visible keyboard focus. Keep paste and password-manager autofill available; use the appropriate current/new-password autocomplete purpose.
- Keep the alternate login/signup path and guest continuation visible without giving them the same emphasis as the form's main action.
- An inline error identifies the field and how to fix it. Submission focuses the first invalid field and preserves the other values.
- Busy feedback prevents repeat submission. Leaving the screen clears password input and invalidates an unfinished local login attempt.
- The short demo notice distinguishes a reviewable template from a connected account service. Password-recovery feedback must not claim that a code or message was sent.

Guest profile/activity screens use the existing user and activity symbols. The guest header should not show initials implying an authenticated account. Account state never substitutes for the separate official-source flag or for confirmation of a private meeting.

### Profile preferences

Each `.setting-copy` stacks the title and description with a 6px gap and independent line heights. Allow both to wrap; keep the text column flexible with `min-width: 0` and the switch target at 44 × 44px without shrinking. The whole row remains a native wrapping label, with the title and description associated through `aria-labelledby` and `aria-describedby`. These rules live in `dist/profile.css`.

### Request and activity cards

Prioritize title, category, timing, approximate area/distance, status, and the next action. Keep secondary details visually quieter. A card must remain understandable with a long title and without relying on a particular sample name.

### Available-help cards

Offer cards display the item/time type, category, title, approximate area, and availability. An optional small item photo must preserve its aspect ratio; the existing category icon is the fallback. Avoid requiring an image to understand or publish an offer. Keep long Arabic descriptions out of the main card hierarchy and show the full content in details.

Use a text label to distinguish **available**, **awaiting confirmation**, **reserved**, and **completed** states. A pending interest belongs to the participant's activity; public availability changes only after giver confirmation. Category colour explains the kind of help, the Nearby section explains request versus offer, and gold identifies an official source.

The offer form reuses the request form's panel, field, error, review, and action conventions. Condition/photo fields belong to item offers; availability wording belongs to time/skill offers. Keep the optional photo control secondary to completing the essential text fields.

### Official-source map pins

Requests whose existing sample data has `official: true` use a muted gold border (`--official-accent: #D6B76A`) around the original pin. The category fill, icon, urgent indicator, and touch area remain the same. The selected preview includes **مصدر رسمي** with the existing badge-check symbol, and the marker's accessible name announces its source status. Gold identifies the source; it does not indicate urgency, selection, or a paid tier. This is a presentation of the existing official-source flag, not a new verification service.

### Messages

Show delivery status with text as well as icon/color. A failed outgoing message keeps its contents and exposes retry. New incoming messages contribute to the unread indicator until their conversation is opened. Avoid presenting a local mock response as a real network receipt in handoff documentation.

## Touch, focus, and overlays

- Use at least **44px hit areas** for newly introduced close, retry, and common secondary controls; icons themselves can remain smaller.
- Preserve the visible mint focus outline.
- Opening a dialog moves focus into it; Tab stays within it; Escape/close returns focus to its trigger where possible.
- Do not depend on swipe, hover, or drag as the only route to an action.
- Allow the last field, the message composer, and action buttons to scroll above an on-screen keyboard.
- Keep the OpenStreetMap attribution link readable and unobstructed. The map credit is intentionally small metadata.

## Motion

The existing motion is brief: approximately **110ms press feedback**, **180ms panel/modal entry**, and **210ms phone-sheet entry**. Prefer transform and opacity for new transitions. Keep motion decorative rather than necessary to understand a state.

Honor `prefers-reduced-motion: reduce`; loading states must remain understandable when movement is disabled. Preserve static layout dimensions while showing loading feedback to avoid abrupt jumps.

## Asset rules

Reuse symbols from [`dist/assets/icons.svg`](../dist/assets/icons.svg); available names are listed in [`dist/assets/icon-names.json`](../dist/assets/icon-names.json). Keep the bundled Leaflet, icon, and font licenses. The Tunisian flag remains its original red/white artwork within the existing dark-theme badge.

The local map raster and sample pins are presentation assets for this prototype. A replacement data/map layer should retain the same UI hierarchy, touch access, and attribution placement.
