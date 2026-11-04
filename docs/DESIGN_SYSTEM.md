# UI/UX Design System

The direction is fresh, calm and dairy-clean: white surfaces on a very light cool background, one confident blue for actions, green for positive states, soft borders, restrained shadows. The tokens live in `packages/design-tokens` and generate both the Tailwind preset (web) and the React Native theme (mobile), so the two apps cannot drift apart.

## 1. Colour

> **Updated 23 Nov 2026 (DEC-040):** the Saffron tokens in `packages/design-tokens/src/tokens.ts` are now the source of truth: brand orange #EF6A17 (fill only), primary #C9480A, orange text #963509, warm stone neutrals, Saffron status and chart colours, radii 8/12/16, Saffron shadows and focus ring. Where the Nest palette is described below, read the Saffron role of the same name.

> **Updated 21 Nov 2026 (DEC-028): the Shwetdhara "Nest" palette replaces the blue palette below.** The business chose Brand `#3BB77E`, Hover `#29A56C`, Mint `#DEF9EC`, Yellow `#FDC040`, Heading `#253D4E`, Text `#7E7E7E` and Body `#F4F6FA`. These exact colours are used for fills, washes, borders, icons and chart series. Where text sits on a colour, a deeper shade of the same hue keeps WCAG AA (NFR-UX-01):
>
> | Role                                  | Token                                      | Value                                          | Why                              |
> | ------------------------------------- | ------------------------------------------ | ---------------------------------------------- | -------------------------------- |
> | Filled button with white text         | `primary` / `primary-hover`                | `#2B855B` / `#236F4C`                          | White on `#3BB77E` is 2.54:1     |
> | Green text, active menu text on mint  | `primary-text`                             | `#287D56`                                      | `#29A56C` on mint is 2.82:1      |
> | Secondary text                        | `text-muted`                               | `#666666`                                      | `#7E7E7E` on body is 3.75:1      |
> | Brand fills, chart series, icon chips | `brand` / `brand-hover` / `primary-accent` | `#3BB77E` / `#29A56C`                          | exact                            |
> | Mint washes, active menu, hero        | `primary-soft` / `primary-soft-hover`      | `#DEF9EC` / `#BCE3C9`                          | exact                            |
> | Yellow accent                         | `accent` / `accent-soft`                   | `#FDC040` / `#FFF5DB`                          | exact                            |
> | Headings and body text                | `text`                                     | `#253D4E`                                      | exact                            |
> | Page background, borders              | `bg` / `border`                            | `#F4F6FA` / `#ECECEC`                          | exact                            |
> | Icon chip hues from the mock-up       | `info*`, `orange*`                         | `#3E8EB0` on `#D1E8F2`, `#F59758` on `#FFF2E5` | text shades `#2F6D87`, `#B8510B` |
>
> The sidebar is white with a hairline border; the active item is mint with green text, inactive icons grey. Stat-card icons sit in soft tinted squares (mint, blue, yellow) with a coloured icon, never a solid block. `tokens.test.ts` checks every text pair. The sections below describe the earlier blue palette and are kept for history.

### 1.1 Contrast check of the brief's palette

All ratios are WCAG 2.1 contrast against white (#FFFFFF). Normal text needs ≥ 4.5:1.

| Brief colour   | Hex     | vs white | Verdict                                                    | Used for                                          |
| -------------- | ------- | -------- | ---------------------------------------------------------- | ------------------------------------------------- |
| Primary Blue   | #2478C8 | 4.6:1    | Passes on white, **fails (4.3) on the #F7F9FC background** | Buttons (white text on blue passes), icons, focus |
| Secondary Text | #718096 | 4.0:1    | **Fails**                                                  | Replaced by #64748B (4.8:1)                       |
| Fresh Green    | #65A879 | 2.8:1    | **Fails as text**                                          | Fills, icons, chart series only                   |
| Success        | #55A477 | 2.9:1    | **Fails as text**                                          | Fills or icons; text uses success-700             |
| Warning        | #E9A23B | 2.2:1    | **Fails as text**                                          | Fills or icons; text uses warning-700             |
| Error          | #D96C6C | 3.3:1    | **Fails as text**                                          | Fills or icons; text uses danger-700              |

The brief's colours are kept for their visual role, and every semantic colour gets a **-700 text variant** that passes AA on both white and its own tinted background.

### 1.2 Tokens

| Token           | Hex     | Use                                                                                                   |
| --------------- | ------- | ----------------------------------------------------------------------------------------------------- |
| `primary-50`    | #EAF4FC | Selected chip, tinted panels (the brief's Soft Sky Blue)                                              |
| `primary-100`   | #D3E7F8 | Hover on tinted surfaces                                                                              |
| `primary-300`   | #8CC0EA | Disabled primary, chart secondary                                                                     |
| `primary-400`   | #5AA5DE | Secondary blue: illustrations, header gradient end                                                    |
| `primary-500`   | #2478C8 | **Primary**: buttons, active tab, focus ring                                                          |
| `primary-600`   | #1E6CB6 | Button hover                                                                                          |
| `primary-700`   | #1D64A8 | Links and blue text on any background (6.1:1)                                                         |
| `success-50`    | #EDF7EF | Success panels (the brief's Soft Green)                                                               |
| `success-500`   | #55A477 | Success icons, badges' dot                                                                            |
| `success-700`   | #357048 | Success text (5.9:1)                                                                                  |
| `fresh-500`     | #65A879 | Brand accent, charts                                                                                  |
| `warning-50`    | #FDF4E6 | Warning panels                                                                                        |
| `warning-500`   | #E9A23B | Warning icons                                                                                         |
| `warning-700`   | #9A6212 | Warning text (5.1:1)                                                                                  |
| `danger-50`     | #FBEDED | Error panels                                                                                          |
| `danger-500`    | #D96C6C | Error icons, destructive outline                                                                      |
| `danger-700`    | #B54545 | Error text, destructive button background (white text 5.4:1)                                          |
| `bg`            | #F7F9FC | App background                                                                                        |
| `surface`       | #FFFFFF | Cards, sheets, tables                                                                                 |
| `surface-muted` | #F1F5F9 | Table header, input fill (mobile)                                                                     |
| `border`        | #E5EAF0 | Dividers, card borders                                                                                |
| `border-strong` | #CBD5E1 | Decorative emphasis (table header rule, segmented control). Too light for control boundaries (1.5:1). |
| `border-input`  | #7B8BA0 | Input, checkbox and stepper outlines. Meets the 3:1 non-text contrast rule (3.5:1).                   |
| `text`          | #263746 | Primary text (12.2:1)                                                                                 |
| `text-muted`    | #64748B | Secondary text, helper text (4.8:1 on white, but only 4.3:1 on `surface-muted`, so not used there)    |
| `text-neutral`  | #475569 | Text on `surface-muted`, e.g. neutral status badges (6.9:1)                                           |
| `text-disabled` | #94A3B8 | Disabled only (exempt from contrast rules)                                                            |

**Status colour mapping** (order and crate badges: tinted background with -700 text, plus an icon, so meaning never depends on colour alone):

| Status                 | Badge                                         |
| ---------------------- | --------------------------------------------- |
| DRAFT                  | neutral (surface-muted / text-neutral)        |
| SUBMITTED              | primary-50 / primary-700                      |
| CONFIRMED              | success-50 / success-700                      |
| PROCESSING, DISPATCHED | primary-50 / primary-700 with a distinct icon |
| DELIVERED              | success-50 / success-700 with a check icon    |
| CANCELLED              | neutral, struck icon                          |
| REJECTED               | danger-50 / danger-700                        |
| Pending (dashboard)    | warning-50 / warning-700                      |

Dark mode is **not in release 1**. Tokens are semantic, so it can be added later without touching components.

### 1.3 Brand chrome (added 20 Nov 2026)

At the business's request the admin panel is no longer plain white:

- **Sidebar:** a deep navy gradient (`sidebar` #103B68 to `sidebarDeep` #0B2A4C) with `sidebarText` #EEF5FC and `sidebarTextMuted` #A9C6E6 group labels. The active item is a white pill with primary text.
- **Header:** a soft gradient from `primarySoft` through white to `freshSoft` #EAF6EE. The language switch is a primary-soft pill with a gradient active option; the bell and account button are white chips with a light ring.
- **Brand block:** a gradient milk-drop badge with "Shwetdhara" in Outfit bold above a small spaced-out "DISTRIBUTOR" label, with 80 px header height on desktop.
- **Stat cards:** a wash of the tone's soft colour, an even border tinted with the tone (no thick side edge, which bent at the rounded corners) and a gradient icon chip; neutral cards use soft grey, never near-black. Chart and ranking panels use the same style: a soft wash of their colour (trend blue, demand and top distributors green, lowest distributors amber) and an even tinted border.
- **Page background** is `bg` #F2F6FB, so `textMuted` was darkened to #5B6B80 to keep 4.5:1 on it. Every new text/background pair is in the contrast test.

- **Date picker:** dates are never the browser's native box. `DatePicker` opens a calendar with a blue gradient month header, the selected day as a gradient pill, today ringed, past or out-of-range days struck through and disabled, and Today / Tomorrow shortcuts. Month and weekday names follow the app language. Keyboard: arrows move by day or week, Page Up/Down by month, Home/End to the week's ends, Enter picks.
- **Filter controls:** page filters (dashboard date and cycle, list status, category, availability and price level) use the tinted variant: a primary-soft gradient, a tinted border and, where given, a gradient icon chip. Inputs inside forms keep the plain white style so forms stay calm.

- **Dropdowns:** open panels and menus use a soft primary-soft wash, a tinted border and rounded corners; the selected item is bold primary with a check. Lists longer than 7 options (distributors, products, routes) use `SearchSelect`: a search box on top that also matches the secondary line (codes, SKUs), arrow keys to move and Enter to pick. Filter rows put a date's label inside the box so every control in the row lines up.

## 2. Typography

- **Fonts:** Nunito (English body text; tabular figures enabled for numbers) and Outfit (English headings: `h1`–`h3` and the display, title, heading and subheading styles), both chosen by the business on 20 Nov 2026 and replacing Inter. Tiro Devanagari Hindi is the Hindi font (chosen by the business). Tiro has one weight (400), so Hindi bold is browser-synthesised. The body stack is `"Nunito Variable", "Tiro Devanagari Hindi", system-ui, sans-serif` and the heading stack is the same with Outfit first, so mixed-script strings (Hindi product names with "1 L") render with each script's proper font.
- **Scale** (web px / mobile dp, line height in brackets; Hindi line height is ×1.15):

| Style        | Size                         | Weight            | Use                               |
| ------------ | ---------------------------- | ----------------- | --------------------------------- |
| `display`    | 28 (36)                      | 700               | Dashboard KPI numbers             |
| `title`      | 22 (30)                      | 600               | Page titles                       |
| `heading`    | 18 (26)                      | 600               | Section headings                  |
| `subheading` | 16 (24)                      | 600               | Card headings, list primary text  |
| `body`       | 15 (22) mobile / 14 (20) web | 400               | Body                              |
| `label`      | 13 (18)                      | 500               | Form labels, chips, table headers |
| `caption`    | 12 (16)                      | 400               | Helper text, meta                 |
| `numeric`    | inherits                     | 600, tabular-nums | Prices, quantities, totals        |

Minimum on-screen text is 12 px. Prices and quantities always use `tabular-nums`, so columns line up.

## 3. Spacing, radius, elevation

- **Spacing scale (4-pt):** 4, 8, 12, 16, 20, 24, 32, 40, 48. Mobile screen padding 16; card padding 16; web content padding 24–32.
- **Radius:** `sm` 6 (inputs, chips), `md` 10 (buttons, cards), `lg` 16 (sheets, modals), `full` (avatars, steppers, badges).
- **Elevation:** a 1 px `border` is the default separation. Shadows only for floating elements:
  - `shadow-sm`: `0 1px 2px rgba(38,55,70,.06)`, for cards on hover
  - `shadow-md`: `0 4px 12px rgba(38,55,70,.08)`, for the sticky cart bar, dropdowns
  - `shadow-lg`: `0 12px 32px rgba(38,55,70,.12)`, for modals and bottom sheets
- **Icons:** Tabler icons through `react-icons/tb` (DEC-029, 21 Nov 2026; Lucide before), 20 px (web inline), 24 px (mobile, nav), 2 px stroke. Import with the `Tb` name; a component that takes an icon types it as `IconType` from `react-icons`.

## 4. Components (shared spec, platform implementations)

| Component                               | Notes                                                                                                                                                                                                       |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Button                                  | Variants: primary, secondary (primary-50 bg), outline, ghost, destructive. Sizes 36/44 web, **48 mobile**. Loading state keeps width. One primary button per view.                                          |
| Input / Select / DatePicker             | Label above, helper or error below, never placeholder-only. Mobile number input has a fixed `+91` prefix and a numeric keypad. OTP input: 6 boxes with autofill (Android SMS Retriever, iOS one-time-code). |
| QuantityStepper                         | `− [ 20 ] +`: 48 dp buttons, the centre field is tappable for keyboard entry, long-press repeats, steps by `order_multiple`, haptic tick on mobile, shows a min/multiple hint on violation                  |
| ProductCard (mobile) / ProductRow (web) | Image 64 px (lazy, blurhash placeholder), name, pack label, price (numeric style), stepper. An unavailable state greys out with a reason chip.                                                              |
| CartBar                                 | Sticky bottom: `View cart (4) · ₹3,340.00`, in the thumb zone, animated in when the first item is added                                                                                                     |
| StatusBadge                             | See the status mapping. Icon plus text.                                                                                                                                                                     |
| StatCard                                | Label, big number, optional delta and icon. Tappable cards act as filters (the retailer stats tiles).                                                                                                       |
| CycleCard                               | AM (sunrise icon) and PM (sunset icon): status, value, countdown to cutoff, primary action                                                                                                                  |
| DataTable (web)                         | Server-side pagination, sort, column visibility, sticky header, row actions menu, density toggle, CSV export button, empty and error states inside the table                                                |
| FilterBar                               | Search, chips for active filters, "Clear all". On mobile it opens as a bottom sheet.                                                                                                                        |
| EmptyState                              | Line illustration (soft blue), one sentence, one action                                                                                                                                                     |
| Skeleton                                | Matches the final layout. Shimmer is disabled under reduced motion.                                                                                                                                         |
| OfflineBanner                           | Persistent and slim: warning-50 with warning-700 text, "Offline · 2 items waiting to sync"                                                                                                                  |
| Toast                                   | Bottom on mobile, top-right on web, 4 s, with an undo action when applicable                                                                                                                                |
| ConfirmDialog                           | For destructive actions. Names the object ("Cancel order AM250902-000123?").                                                                                                                                |
| Money / DateText                        | Formatting components. Components never format strings by hand.                                                                                                                                             |

## 5. Layout

**Mobile:** header (title, up to 2 actions), content, bottom tab bar (5 tabs, labels always visible, active = primary-500 icon with a primary-50 pill). The header uses a soft gradient (`primary-500 → primary-400`) only on the dashboard. Other screens use a white header with dark text, which is calmer than the reference's solid blue on every screen and saves the blue for emphasis.

**Web admin:** a 248 px collapsible sidebar (icons + labels, grouped: Overview, Orders, Distributors & Retailers, Catalogue, Crates, Reports, Masters, Administration), a top bar (global search, language switch, notifications, user menu), content capped at 1440 px. Below 1024 px the sidebar becomes a drawer; below 640 px tables turn into card lists.

**Web distributor portal:** the same dark sidebar as the admin panel from 1024 px (changed 20 Nov 2026): links grouped (the "New order" button at the top was removed on 23 Nov 2026; laptops order from the home screen, phones and tablets keep their New order button), as Ordering (Home, Orders), My business (Retailers, Crates, Reports) and Account (Notifications with the unread count, More), and a card at the foot with the firm name, code and home route. Between 768 and 1024 px it is a drawer opened from the header; below 768 px the bottom tabs and the floating new-order button take over. Content is capped at 1440 px, and the catalogue keeps its 2-column layout on desktop (products | sticky cart summary).

### 5.1 Report and filter screens (added 20 Nov 2026)

- **Controls card:** a tinted title bar (icon chip, title, one-line description, actions on the right), then labelled sections ("Dates", "Filters") under a thin divider. Section labels are small uppercase primary text with an icon.
- **Date range:** From and To side by side, with quick ranges as one segmented control below them (same 44 px height as the date boxes, the active segment filled with the primary gradient). Never loose pills of a different size.
- **Filters:** searchable tinted dropdowns in an even grid (1, 2 or 3 columns), so rows line up with the date boxes above.
- **Summary figures:** the shared `StatCard`, one tone (info) for every figure on a screen; the icon tells figures apart. Use colour for meaning only (a status), never to decorate a row of figures.
- **Wide tables** sit below the side list at full page width, one line per cell, scrolling sideways only on phones.

### 5.2 Ordering and account screens (added 21 Nov 2026)

- **Ordering in three steps:** a step bar (Products, Cart, Review) under the page title; the current step filled with the primary gradient, finished steps mint with a tick. Later steps open only once the cart has something in it. The step is kept in the address (`?step=cart`), so Back works.
- **Products:** each product shows **Add to cart** (outline, cart icon) until it is in the cart, then the quantity stepper. The sticky green bar reads "View cart (n items)" with the value.
- **Cart:** one bordered list with stepper, line value and remove per line, a mint totals strip, then "Add more products" and "Continue to review".
- **Review:** products read-only on the left; delivery details, totals, the GST note and the actions (Place order, Save as draft, Back to cart) on the right.
- **Crates and loose pieces:** products sold by the crate show an info badge ("28 per crate") and two small steppers labelled Crates (n each) and Loose pieces, with "Total n pieces" below in primary text; extra pieces roll over into crates. Elsewhere the quantity is shown as the number with "2 crates + 1 pc" beneath.
- **Product pictures:** the dairy's own photos; without one, a category picture on a soft tinted square (milk blue, curd yellow, paneer orange, ghee amber, beverages mint).
- **Money owed:** account tiles use the shared `StatCard`: Billed (info), Short-supply credit (warning), Paid (success), Outstanding (danger when money is owed, success when paid in advance). The statement tags each row Bill, Credit or Payment and shows credits and payments in primary text.

### 5.3 Icons per concept (added 23 Nov 2026)

Every concept has one icon, defined in `apps/web/src/lib/icons.ts` and used by the sidebars and every page: orders clipboard, crates box, retailers shop, distributors warehouse, products package, accounts wallet, reports bar chart, routes map pin, delivery cycles stopwatch. Trucks mean dispatch and delivery only. Downloads to Excel use the spreadsheet icon.

## 6. Motion

Subtle and purposeful, using Framer Motion on web and Reanimated on mobile:

- Durations 120 ms (micro: press, toggle), 200 ms (enter/exit), 280 ms (sheets, page transitions). Easing `cubic-bezier(.2,.8,.2,1)`.
- Used for: cart bar entrance, badge count bump, stepper number tick, bottom-sheet drag, list item removal (layout animation), success check on order confirmation.
- Never: animated backgrounds, parallax, motion on data tables, or anything that delays input.
- `prefers-reduced-motion` / OS reduce-motion disables all non-essential motion.

## 7. Content and tone

Short, plain and action-led. "Place order", not "Submit order request". Numbers come first ("₹3,340 · 4 items"). Errors say what happened and what to do: "AM ordering for 2 Sep closed at 2:00 PM. You can still order for 3 Sep." Hindi copy is written as natural Hindi, not literally translated, and reviewed by the business (Q-31).

## 8. Illustration and imagery

Product photography on a white or very light background, square crop. Line illustrations for empty states in `primary-300` and `fresh-500` strokes. No stock-photo hero banners inside the app. The dairy's own brand assets (logo, splash art) are pending (Q-01). Third-party brand assets from the reference PDF will not be used.

## Motion (web, GSAP; added 25 Nov 2026)

One motion system in `apps/web/src/lib/motion.ts` (GSAP 3 with `@gsap/react`). Motion explains a change; it never decorates or delays.

| Token     | Value                                                                 | Used for                                    |
| --------- | --------------------------------------------------------------------- | ------------------------------------------- |
| Durations | micro 180 ms, component 320 ms, screen 420 ms, number count 700 ms    | presses, cards and dialogs, pages, figures  |
| Easing    | `power3.out` (entrances), `power2.out` (rows, counts), `power2.inOut` |                                             |
| Distance  | page 8 px, item 10 px, table row 6 px (60 % on phones under 640 px)   | small rises, never slides across the screen |
| Stagger   | items 45 ms, rows 25 ms, at most 12 elements staggered                |                                             |

- **Pages:** only the routed content region animates (`RouteTransition` in both shells); header, sidebar and bottom bar stay still. The page fades in with a small rise and its top-level sections stagger. Query-string changes (filters, tabs) do not replay it.
- **Dashboards:** card grids stagger in when their data appears (`staggerChildren`); figures count from the previous value to the new one (`AnimatedNumber`), and the last frame is always the real figure.
- **Tables:** visible rows ease in when a different set of rows arrives (load, filter, sort, page); a background refresh of the same rows does not replay it.
- **Dialogs and drawers:** open with GSAP (fade, small rise, 97 % → 100 % scale; the drawer slides from the left); close with short CSS keyframes, which Radix waits for. Menus and selects fade and scale in and out in CSS (160 / 120 ms). Focus trapping, Escape, scroll locking and z-index are unchanged.
- **Buttons:** 98 % press scale with the colour transition.
- **Safety:** animations use `from` tweens in layout effects (content is never hidden if JavaScript fails), animate only transform and opacity, clear their inline styles when done, and are reverted on unmount. Reduced motion (OS setting) and the test environment switch them off. The few Motion (Framer) animations that existed before are unchanged.
