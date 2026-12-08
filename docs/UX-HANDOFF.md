# Faz3a 1.1 — UI/UX handoff

## What this deliverable is

Faz3a 1.1 is an interactive **frontend prototype** for reviewing request, available-help, and optional-account journeys on a phone. It uses Tunisian Derija, an RTL interface, and the approved dark charcoal/mint visual design. Visitors start as guests; the default demonstration profile after login is **Foulen**, unless its local name has been changed.

Requests, offers, people, conversations, counts, and meeting points are sample data. Changes are stored in the current browser. Demo controls show how the interface responds to the other participant and to loading, connection, and failure conditions. No account service, shared messaging service, notification service, matching service, or AI service is connected.

The team's next integration should preserve these screen behaviors and replace the local demonstrations with application data. The prototype's sign-in gates and private-location presentation express the intended UX; the downloaded sample data and browser flags are not a security or privacy boundary.

## Design intent

1. **Ease of use:** each screen explains the current situation and the next action.
2. **Minimalism:** retain three navigation destinations — قريب ليا, نشاطي, حسابي — and place secondary decisions in contextual panels.
3. **Performance:** reuse bundled icons/assets, keep motion brief, and avoid heavy visual dependencies.
4. **Phone first:** maintain readable Arabic, comfortable touch targets, scrollable panels, and a usable composer when the keyboard is open.

The main slogan remains **مع بعضنا تونس خير**, with the Tunisian flag badge. The desktop-only extra eyebrow line is removed. The request-aid action remains prominent without adding another permanent navigation destination.

## Screen map

| Route | Purpose | Main behavior to preserve |
|---|---|---|
| `#nearby` | Discover requests on the map or in a list | Search/category/filter selections stay coherent; tapping a pin reveals its summary |
| `#nearby/offers` | Discover available items and help | Nearby cards with category, availability, approximate location, and an optional photo |
| `#request/new` | Create a request | Three steps: need, location/timing, review; draft and errors preserve entered information |
| `#request/edit/<id>` | Edit an eligible own request | Prefill existing details and save to the same request rather than creating a duplicate |
| `#request/<id>` | Read a request | Show the essential information and one obvious action for the current user/state |
| `#active/<id>` | Follow a request's helper offer or help exchange | State summary, next action, participant, conversation, and authorized meeting-point presentation |
| `#offer/new` | Publish available help | Choose item/time, explain it, select location/availability, and review |
| `#offer/edit/<id>` | Edit an eligible own offer | Preserve the same offer identity and its separate edit draft |
| `#offer/<id>` | Read available help | Explain what is offered and how to express interest |
| `#offer/active/<id>` | Follow a giving/receiving exchange | Pending interest, reservation, private coordination, completion, and history |
| `#activity` | Guest drafts or signed-in activity | Guests see local new-draft entry points and an account invitation; signed-in users see current and past exchanges |
| `#profile` | Guest account entry or profile/preferences | Guests can choose login/signup; signed-in users can edit their profile, sign out, and access demonstration controls |
| `#auth/login` | Login template | Phone/password, visible validation, password visibility control, and safe return to the original screen |
| `#auth/signup` | Signup template | Name/phone/password with the same return behavior; no phone-verification step |

Map/list position and selected filters should survive opening a request and returning. A new location intentionally recenters the map. The location picker offers an explicit manual route when phone location is unavailable.

The two Nearby sections are **طلبات معاونة** and **معاونة متوفّرة**. Requests remain the default entry. Offers have no map layer and add no bottom-navigation destination. The contextual primary action is **نستحق معاونة** in requests and **نعرض معاونة** in available help. Public offer details and new-offer back actions return to the offers section; an active exchange returns to **نشاطي**.

Both discovery headers reuse the same intro and browsing-control markup, including the slogan/flag, section switch, location picker, search, and categories. `dist/discovery.css` keeps their charcoal/mint palette, typography, spacing, and filter treatment consistent when switching sections.

## Guest access and account templates

Browsing is the default experience. Opening the website does not display an account gate, and a guest can read public requests/offers, search, filter, choose a neighbourhood, and prepare either kind of new draft.

| Action | Guest behavior |
|---|---|
| Browse requests/offers and public details | Available immediately |
| Create or resume a new request/offer draft | Available; entered content stays local |
| Publish a request/offer | Ask for demo login before the final publication |
| Offer to help a requester or ask for an available offer | Ask for demo login before contacting the other participant |
| Open an own edit route or an active exchange | Ask for demo login, then return to that route |
| Open Activity/Profile | Show the guest-specific screen rather than private sample exchanges/profile controls |
| View exact meeting details | Requires the signed-in participant state and the existing exchange confirmation |

The form gives an early, quiet explanation that publication needs an account. When a relevant action asks for sign-in, preserve its draft and internal destination. A successful demo sign-in returns to the review/details screen; the person still explicitly presses the final publication/contact action. Closing or leaving sign-in returns to browsing or the saved draft without performing that action.

### Fields and input behavior

Login asks for **phone number and password**. Signup asks for **name, phone number, and password**. There is no SMS/OTP, phone-confirmation screen, email field, or repeated-password field in this version.

The visible fields are **اسمك**, **نومرو التليفون**, and **كلمة السر**. The login page uses **ادخل لحسابك / ندخل**; signup uses **نعمل حساب في فزعة / نعمل حساب**. A secondary text action switches between them. Password visibility uses an eye/eye-off icon button with a 44px touch target, Derija accessible labels **نوري كلمة السر / نخبّي كلمة السر**, and `aria-pressed` reflecting visibility. Guest entry screens offer **ندخل لحسابي**, **نعمل حساب**, and **نكمّل نتفرّج**. A publication prompt's exit says **نرجع لمسودّتي**; other authentication exits say **نكمّل من غير حساب**.

The phone field accepts a Tunisian eight-digit number with the optional `+216` prefix, ordinary spacing, and Arabic numerals. The signup name is a short display name, not an identity check. The signup password has a simple minimum-length hint; the login template checks that it is filled. These are demonstration form rules, not a complete production credential policy. Paste/autofill remain usable.

Invalid fields have inline messages and first-error focus. A busy state prevents repeat submission. The recovery entry explains that password recovery is not connected, and preserves the form; it never reports a fictitious SMS/email delivery.

### Local session and integration boundary

Any sample input that passes UI validation can enter the demo. No credential is authenticated and no real account is created. The form notice asks reviewers to use fictional information.

- `sessionStorage` holds `faz3a-ui-session-v1` with a boolean-like demo flag and `faz3a-ui-return-v1` with the allowlisted internal `{ reason, returnRoute }` context. Neither is an access token.
- The signup display name updates the existing local demonstration profile. Returning-user login retains that profile's name.
- Phone/password entries are not transmitted or persisted to browser storage. Password input is cleared when leaving the authentication screens.
- Signing out clears the demo session while retaining local drafts and sample activity. Guests do not see private activity through the normal UI.
- A signed-in account does not gain the official-source gold treatment or bypass the existing confirmation requirement for meeting details.

The integration team should replace the demo completion with its account service, enforce authorization outside the client, decide real session/recovery behavior, and return actionable errors to these existing field and submission states. The phone/password template must not be presented as connected authentication until that integration is complete.

The hosted prototype's ChatGPT access gate is separate from these Faz3a account screens. Guest UX inside the app does not change the hosted Site's audience.

### Profile preferences

Preference titles and descriptions occupy separate rows within `.setting-copy`, with explicit spacing, readable line heights, and natural wrapping. `dist/profile.css` keeps the text flexible beside a nonshrinking 44px switch target. The wrapping label makes the full row tappable; `aria-labelledby` and `aria-describedby` associate each checkbox with its title and supporting description.

## Request creation and editing

### Step 1 — What is needed

Choose a category and enter a short title and description. Guidance and examples help users explain the request. User-authored text keeps its direction and values across navigation.

### Step 2 — Where and when

Select the area/location and timing. Distinguish **public approximate location** from **private meeting point** in the copy. A failed or unavailable location selection must leave manual selection usable.

In this UI-only version, **استعمل بلاصتي** selects a clearly labeled sample location in central Tunis. It does not ask for device permission or read GPS. Choose an area from the list, or tap a point on the draft's map. The location-unavailable scenario demonstrates recovery without triggering an actual permission request. Displayed distances and time labels remain demonstration values.

### Step 3 — Review

Show the request as the user will recognize it, with a way to revise details. The primary button states whether it will publish a new request or save an existing one.

### Form state contract

| State | User-facing result |
|---|---|
| Saved draft | A later visit can resume entered information |
| Restored draft | A concise notice explains that the previous work was recovered |
| Invalid field | Inline explanation plus focus on the first field needing correction |
| Busy submission | The action communicates progress and cannot create a second submission |
| Failed submission | The form stays filled and offers a retry |
| Saved request | Open the request's current activity state |
| Discard | Ask before removing an existing draft |
| Request no longer editable | Explain why and provide a useful route back |

Editing applies to eligible unassigned own requests. Changing a request must preserve its identity and relevant history. Starting an edit should not silently erase an unrelated new-request draft.

## Available-help creation and exchange

Available help covers **حاجة نعطيها** (an item to give) and **وقت نعاون بيه** (one-time practical help). The first iteration has one recipient per offer. Lending/return tracking, split quantities, waiting lists, and recurring schedules are outside this implementation.

### Form and discovery

The three steps are **شنوة تعرض**, **وين ووقتاش**, and **نراجع**. Both types need a clear title, description, category, neighbourhood, private meeting point, and an availability end. Items also show condition and an optional photo; time/skill offers show **وقتاش تنجم تعاون؟**. The separate **العرض يبقى ظاهر حتى** field explains when new public interest stops. The final action is **ننشر المعاونة**, or **نحفظ التغييرات** when editing.

Offer creation uses inline field errors, a persistent draft, explicit discard, busy submission, and retry without losing entered data. New and edit drafts are separate. Editing is available for the owner's available offer when it has no pending interest. The form explains an ineligible edit and routes back to its active page.

Optional item photos accept JPEG, PNG, or WebP files up to 5 MB. The browser resizes the image to a maximum 800px edge (600px fallback) and compresses it before local storage, with a bounded data URL. It keeps the aspect ratio and allows replacement/removal. Photos are not uploaded to a service. If local draft storage fails, the form displays a persistent warning rather than claiming the draft was saved.

Public cards prioritize the title, item/time type, category, approximate location, and availability. A category icon provides a complete fallback when no photo is supplied. The offer's precise meeting point is absent from public details and pending-interest screens.

### Interest and reservation

| State | Giver experience | Interested person's experience | Public listing |
|---|---|---|---|
| Available | Edit, close, or wait for interest | Read and express interest | Visible as available |
| Interest pending | Review and confirm or decline | Wait for confirmation or withdraw | Remains available |
| Reserved | Coordinate with the confirmed recipient | Coordinate with the giver | Removed from available results |
| Completed | Review the closed exchange; optional rating | Review the closed exchange; optional rating | Removed |
| Arrangement cancelled | Reopen if availability is current | See the outcome in history | Available again, or expired |
| Offer closed by giver | See the closed listing in history | See that the offer closed | Removed |
| Expired | Renew after reviewing availability | See that the offer expired | Removed |

**Pending interest is a participant state.** Expressing interest alone does not reserve the offer. The local prototype stores one pending interest for review; it does not demonstrate a queue of competing recipients.

Recipients start with **نستحقّها** for items or **نستحق المعاونة** for time, then confirm **نبعث طلبي** with an optional note. The giver chooses **نأكّد الحجز**, or **ما يناسبنيش → نرفض الطلب**. Before confirmation, the recipient can **نسحب طلبي**. After confirmation, **نلغي الحجز** ends that arrangement; the separate **نسكّر العرض** action closes an available listing entirely.

Only a confirmed participant in a reserved exchange sees its private meeting point and active conversation. On cancellation/reopening, the previous conversation remains with its history record, so a new recipient does not inherit it. Closed exchanges hide the meeting point and retain any conversation as read-only history.

Expiry controls public availability. An already reserved exchange stays available to its participants for coordination/completion rather than disappearing when its original listing deadline passes. If an arrangement is cancelled after that deadline, its listing becomes expired rather than reopening as available.

The giver can mark **سلّمت الحاجة** or **كمّلت المعاونة**, then waits for the recipient's receipt confirmation. The recipient completes with **تسلّمت الحاجة** or **المعاونة وصلتني**, followed by **إي، وصلتني**. Completion is saved before the optional rating; **نعدّي** leaves it completed. Expired own offers can use **نجدّد المدّة → نجدّد المعاونة** to add one, three, or seven days, then edit their details if needed.

### Medicine route

The intended product policy excludes medicines from ordinary person-to-person offers. The health-category form has a contextual medicine-information route explaining a separate authorised healthcare-partner process, with a clear return to permitted offers. No pharmacy, partner, eligibility assessment, or referral service is connected in this prototype. Health-category examples cover equipment or nonclinical practical help. This copy expresses the UI policy; free-text fields are not a reliable medicine classifier or an implemented compliance check.

## Request help lifecycle

The normal individual-help journey has an explicit agreement step:

| Situation | Requester experience | Helper experience |
|---|---|---|
| Open request | Wait, edit, or cancel | Read and offer help |
| Offer pending | Review the helper and accept or decline | See that confirmation is pending; withdraw if needed |
| Accepted | See the confirmed participant and coordinate | Access the confirmed exchange and next step |
| In progress / arrived | Understand the helper's reported progress | Advance the local progress state |
| Awaiting completion | Confirm that help was received | See that requester confirmation is pending |
| Completed | Completion is saved; rating is optional | See the completed exchange |
| Cancelled / withdrawn | Understand whether the request closed or reopened | See the outcome in activity |
| Expired / no response | Renew, edit, close, or adjust the search as applicable | Do not offer help on an unavailable request |

**Completion and rating are separate.** Confirming receipt closes the exchange before the rating panel appears. Skipping the rating must leave the request completed.

An ordinary request has one confirmed helper at a time. The association example has multiple volunteer places; joining/leaving a participation must not close the association's whole request or produce a negative/over-capacity count.

The implemented local state names are `open`, `pending`, `accepted`, `progress`, `arrived`, `awaiting`, `completed`, `cancelled`, `expired`, `declined`, and `withdrawn`. When a confirmed helper withdraws, the request reopens and its prior exchange remains readable in history with the private location hidden.

### Private meeting point

Public request details show an approximate area. Pending offers do not reveal the private meeting point. The confirmed active exchange presents the meeting details to its participants. Closed/past states do not continue presenting the private point as an active destination.

## Conversation and attention states

- Reuse the conversation associated with the request, with quick replies for common updates.
- Keep typed but unsent text when the user navigates away and returns.
- Outgoing messages expose **sending**, **sent**, and **failed** states.
- Failed messages retain their text and offer retry without duplicating a successful message.
- Unread indicators represent incoming messages needing attention; opening the relevant conversation clears its unread state.
- Completed/cancelled exchanges remain readable where history exists, but do not present an active composer.

The local demonstration must not imply that another real person has received a message. Other-participant events are presented through identifiable review controls.

## Empty, loading, and failure states

| Condition | Expected recovery |
|---|---|
| No nearby results | Clear filters, change category, or broaden the radius |
| Map/list loading | Preserve the surrounding navigation and explain the wait |
| Content load failed | Show retry and a useful alternate way to continue |
| Location unavailable/refused | Continue with manual area/location selection |
| Offline demonstration | Explain the state; retain drafts and unsent content |
| Publish failed | Retry from the filled review/form state |
| Message failed | Retry that message |
| Request unavailable | Explain the change and return to nearby requests |

Important failures remain visible with their recovery action. A disappearing toast alone is not enough.

## Demonstrating the other participant

Once signed in to the demo, open **حسابي → سيناريوهات العرض** to jump directly to review states:

| Scenario label | What to review |
|---|---|
| فمّا شكون عرض المعاونة | Requester accepts or declines an offer |
| عرضي يستنّى في التأكيد | Helper waits for the requester |
| معاونة ماشية | Confirmed exchange, chat, and meeting point |
| مساج جديد | Unread badge before opening the conversation |
| طلب من غير جواب | Edit or widen an unanswered request |
| طلب وفى وقتو | Renew an expired request |
| طلب ما عادش متوفّر | Recover from an unavailable request |
| حومة من غير طلبات | Empty map/list state |
| الطلبات تتحمّل | Brief loading presentation |
| تحميل ما نجحش | Retry loading while retaining filter choices |
| الاتصال مقطوع | Preserved draft with a local offline state |
| النشر ما نجحش | The next publication fails once, then can be retried |
| مساج ما تبعثش | The next message fails once, then can be retried |
| تحديد البلاصة موش متاح | Sample location failure with manual fallback |

Available-help scenarios appear in the same gallery:

| Scenario label | What to review |
|---|---|
| شكون يستحق العرض متاعي | Giver reviews incoming interest and confirms a reservation |
| طلبت معاونة متوفّرة | Recipient waits for giver confirmation |
| معاونة محجوزة | Confirmed recipient, private conversation, and meeting point |
| عرض وفى وقتو | Owner renews expired available help |
| ما فمّاش عروض قريبة | Empty offers list, with a route to request help |
| العروض ما تحمّلوش | Retry the offers list |
| نشر العرض ما نجحش | Failed offer publication preserves the draft |
| مساج العرض ما تبعثش | Retry a failed offer-conversation message |

Use **نرجع للعرض العادي** to clear presentation flags. In the offline scenario, **نعاود الاتصال** clears the local offline flag. These actions simulate recovery; they do not change a device's real connection. Reloading starts with normal presentation flags while saved requests/drafts remain in that browser.

An active request can include a collapsed **عرض السيناريو** panel. It is a review aid, separate from the user's primary actions. Its buttons vary with the current role/state.

| Review path | Local demonstration |
|---|---|
| Own open request | **يوصل عرض معاونة** creates a sample offer to review; **ما يوصل حتى عرض** and **يوفى وقت الطلب** expose the corresponding alternate states |
| Helper awaiting confirmation | **صاحب الطلب يقبل** or **صاحب الطلب يرفض** demonstrates the requester's decision |
| Requester with a confirmed helper | Advance the other side through **المعاون في الثنيّة**, **المعاون وصل**, and **المعاون كمّل** |
| Helper waiting for completion | **صاحب الطلب يأكّد** completes the demonstration |
| Confirmed conversation | **يوصل مساج جديد** inserts a local sample message |

An incoming message in the currently open exchange is treated as read. Use a scenario that starts with unread messages to review the navigation/activity badge before opening its conversation.

In the current local model, **no response** is an open request with additional guidance; **expired** is a separate demonstrated state. These scenarios illustrate UI behavior rather than running a real dispatch or expiry service.

## Source map for the team

| File | UI responsibility |
|---|---|
| `dist/app.js` | Shared sample data, application shell, routes, and common helpers |
| `dist/auth.js` / `auth.css` | Login/signup templates, demo session, guest entry screens, contextual prompts, and return navigation |
| `dist/forms.js` / `forms.css` | Three-step form, new/edit draft recovery, validation, publication/retry states |
| `dist/flows.js` / `flows.css` | Request details, helper offers, activity, lifecycle, conversations, completion/rating |
| `dist/offers.js` / `offers.css` | Available-help data/helpers, card discovery, Nearby sections, and shared offer states |
| `dist/discovery.css` | Shared request/offer discovery header, palette, and control styling |
| `dist/profile.css` | Preference title/description stacking, wrapping, and switch touch targets |
| `dist/offer-forms.js` / `offer-forms.css` | Offer creation/editing, draft recovery, photo selection, and validation |
| `dist/offer-flows.js` / `offer-flows.css` | Offer detail, interest/reservation, conversation, completion/rating, and history |
| `dist/experience.js` / `experience.css` | Shared panels, location/filter experience, context restoration, and review states |
| `dist/styles.css` / `refinements.css` | Established base components, theme, RTL, responsive layout, and motion |
| `dist/index.html` | Document metadata, persistent navigation, asset/script order |

The prototype uses classic deferred scripts in the order declared by `index.html`. Preserve that order when moving the files. New-request and edit-request drafts use separate slots under `faz3a-request-drafts-v1`. New-offer and edit-offer drafts use their own slots under `faz3a-offer-drafts-v1`. Editing one item does not replace an unrelated new draft.

## Review checklist

These are acceptance checks for the handoff, not a claim that every browser/device has already been tested.

### Baseline V1.0 verification

Browser review covered desktop and phone frames sized **390 × 844** and **320 × 720**. Verified paths include inline validation, map-based area selection, draft recovery after reload, failed publication followed by retry, editing the same request, pending-offer privacy, requester approval, progress/arrival, completion with rating skipped, cancellation, helper withdrawal, failed-message retry, unread clearing, empty/error recovery, and manual location fallback. The offline notice remained visible after form validation and cleared on simulated reconnection. Returning from request details preserved the map's zoom and rendered position. The checked phone screens had no horizontal page overflow.

The original four application scripts passed JavaScript syntax checks; referenced shell assets and literal icon symbols were present. These baseline checks used a desktop browser with narrow frames and preceded the available-help additions. Physical iOS/Android keyboard behavior remains a real-device review item below.

### Main journeys

1. Create a request, leave midway, reload, and resume the saved draft.
2. Submit invalid fields; verify that the message is beside the correct field and the other fields keep their contents.
3. Publish, edit the still-open request, and verify that the same item changes.
4. Review a pending helper offer. Verify the private meeting point is absent before confirmation and available afterward.
5. Run the helper journey through progress and completion. Confirm that skipping rating does not undo completion.
6. Cancel an own request; withdraw as a helper; review the resulting active/past items.
7. Demonstrate a failed message, retry it, and check unread behavior using the other-participant controls.
8. Review no-results, loading, error, offline, location-unavailable, expired, and already-unavailable states.

### Available-help acceptance checks

1. Switch between Nearby requests and available help. Check the selected section, contextual CTA, and back navigation.
2. Create each offer type. Check its relevant fields, inline errors, review, saved draft, and successful publication.
3. Add/remove an optional item photo, and exercise invalid-file feedback without losing the other fields.
4. Express interest as a recipient. Verify the public listing remains available and private meeting/chat stay hidden until confirmation.
5. Confirm as giver. Verify one reserved recipient, correct activity labels, and the shared conversation/meeting-point experience.
6. Complete the exchange and skip its rating. Check that completion persists in history.
7. Distinguish withdrawing interest, cancelling a reserved arrangement, and closing the entire offer. Verify previous messages do not appear in a reopened exchange.
8. Expire an available offer, renew it, and cancel a reservation whose original deadline has passed.
9. Follow the medicine information route and return to the form without publishing a medicine listing.

### Phone and accessibility

- Narrow widths: **320px and 390px**. Also check a desktop layout at **1024px or wider**.
- Long Arabic titles, long Latin nicknames, mixed script, multiline descriptions, and increased text size.
- No horizontal page overflow; no clipping of important status/action text.
- Explicit close controls on panels; Escape/Tab focus behavior on a keyboard.
- Map credits clear of buttons/panels, and map/list context preserved on return.
- Reduced-motion setting leaves every state understandable.
- **Real-device check:** open the keyboard on iOS/Android and confirm the focused field, composer, and submit/retry actions remain reachable. A narrow desktop iframe does not establish phone-keyboard behavior.

### Authentication-template acceptance checks

1. Start as a guest and browse both Nearby sections and their public details without a sign-in interruption.
2. Start a request and an offer as a guest. At publication, confirm the draft survives sign-in and that nothing publishes until the final action is pressed again.
3. Start a person-to-person action and verify the details/next action return after demo login.
4. Visit login and signup directly. Check empty/invalid inputs, pasted and Arabic-numeral phone input, password show/hide, and mode switching.
5. Confirm the form remains usable at 320px and with the phone keyboard open. Inspect label/error readability, focus, and reachable submission controls.
6. Leave during busy demo submission. Confirm that no delayed action signs the visitor in after leaving.
7. Follow the password-recovery entry. Confirm it explains the unavailable template service and sends nothing.
8. Reload and sign out. Check the intended tab session, retained local drafts, guest avatar, and hidden private activity; verify phone/password values are absent from browser storage and URLs.
9. Open an own edit or active-exchange link as a guest. Confirm the intended UI gate and return path, while remembering this is not server authorization.

## Maintaining the handoff

Keep this document aligned with the actual routes and visible states. Review UI wording with Tunisian speakers, especially urgency, confirmation, cancellation, and location copy. Record product decisions beside the relevant flow instead of leaving ambiguous behaviors for the integration team to infer.

See [`COMPONENTS.md`](COMPONENTS.md) for the shared color, type, spacing, component, motion, and asset conventions.


### V1.1 available-help verification

These checks preceded the optional-account template; its completed review is recorded below.

- Browser-reviewed request map and offer discovery at 390 × 844 and 320 × 720, plus the desktop card grid. No horizontal overflow in the inspected discovery and narrow form screens.
- Exercised offer filtering, location selection, empty-state recovery, and the medicine-information return path.
- Completed an item form through inline validation, private-location selection, review, reload/draft recovery, simulated publication failure/retry, and editing the same offer.
- Confirmed the time-help form requires a clear availability window on the 320px layout.
- Exercised recipient request → simulated giver approval → private meeting map → message delivery → receipt confirmation → skipped optional rating.
- Exercised giver approval, reservation cancellation, return to available, expiry, and renewal. Previous exchanges remain separate from reopened listings.
- Exercised failed-message presentation and its retry action. Focused state checks separately confirmed retry updates the same message, reservation survives listing expiry, completion is counted once, and previous conversations are isolated.
- Reviewed the application console; no application errors were observed. Browser-extension diagnostics are outside the app.
- This verifies the local UI prototype. Backend permissions, real messages, cross-device synchronization, partner availability, and production moderation remain unconnected.

### V1.1 authentication-template verification

- Browser-reviewed the account screens at **390 × 844**, **320 × 720**, and **1348px desktop width**. No horizontal overflow was observed in the inspected authentication screens, and the application console showed no application errors.
- Verified that guest request maps, offer discovery, and public details remain open. Reviewed guest Profile/Activity and recovery of a saved offer draft.
- Completed signup as **Foulen** with an Arabic-numeral dummy phone number. Checked empty-field validation, password show/hide, and switching modes: the password clears while phone/name entries remain available. Password recovery displays its truthful unavailable-service message.
- Verified signup completion, sign-out, and persistence of the demo session across reload. Focused JavaScript VM checks covered phone normalization, the internal-route allowlist, cancelling pending completion, absence of credential storage, and logout.
- Followed guest request and offer publication through login and back to the same review step without automatic publication. A separate explicit request-publication action then succeeded.
- Followed offer contact through login and back to its detail screen without sending a message automatically; also verified the request-contact gate.
- Opened a protected active-exchange deep link as a guest. Its authentication redirect replaces the history entry, and browser Back returned to the guest profile without a redirect loop.

These checks cover the UI prototype in a desktop browser with mobile-sized frames. **Physical iOS/Android keyboard behavior remains a real-device check** as described above; no connected account service was involved.

### Final UI polish review

- Checked eye/eye-off controls in signup and login: the icon and accessible label change with password visibility, and the touch target is 44 × 44px.
- Reviewed the signed-in preferences at 320px width. Each title and description has a 6px gap, wraps without overlap, and stays clear of its switch. Toggling a preference still works.
- Compared request and offer discovery at 390 × 844: slogan, section switch, search, categories, and toolbar share their styling and vertical positions. Mobile page scrolling no longer introduces a width-changing scrollbar gutter.
- Checked both discovery views at 320px width without horizontal page overflow, plus the desktop offer grid. Category filters still update the appropriate results, and the offer filter panel opens from the shared toolbar.
- The map remains about 455px high at 390 × 844 and 333px at 320 × 720. These are browser-frame measurements, not physical-device measurements.
