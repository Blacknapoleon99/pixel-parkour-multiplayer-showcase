```markdown
# Design System Strategy: Tactical Command Interface

## 1. Overview & Creative North Star

### Creative North Star: "The Sovereign Vanguard"
This design system is a high-fidelity fusion of modern tactical warfare interfaces and nostalgic arcade precision. It moves beyond the "standard military game" aesthetic by treating the UI as a literal Command Center—an authoritative, glass-based projection system. We are not building a flat menu; we are building a high-tech HUD (Heads-Up Display) that feels heavy, intentional, and expensive.

The experience breaks the "template" look through **Kinetic Asymmetry**. By utilizing overlapping glass panels, animated corner brackets, and shifting gradients of red and navy, we create a layout that feels like it’s being live-processed by a supercomputer. The signature is the contrast between the cold, authoritative navy backgrounds and the "vibrant heat" of red interactive zones.

---

## 2. Colors

The palette is engineered to evoke a sense of high-stakes intelligence and patriotic fervor.

### Core Palette
- **Primary (Patriot Red):** `#FFB3B3` (Surface) transitioning to `#4B000C` (Container). Used for mission-critical actions and high-alert status.
- **Secondary (Command Navy):** `#B1C5FF` (Surface) transitioning to `#294687` (Container). This defines the structural backbone of the interface.
- **Tertiary (Cyber Cyan):** `#00DAF3`. Used exclusively for "Active Data" states, scanlines, and glowing interactive micro-details.
- **Background (Deep Void):** `#111318`. A near-black navy that allows glowing glass effects to pop.

### The "No-Line" Rule
Traditional 1px solid borders are strictly prohibited for sectioning. Structural boundaries must be defined through:
1.  **Background Color Shifts:** Use `surface_container_low` for sections resting on the `background` main stage.
2.  **Luminous Depth:** Use the "Ghost Border" (outline-variant at 20% opacity) combined with a backdrop-blur.

### Surface Hierarchy & Nesting
Treat the UI as a stack of physical transparent plates.
- **Base Level:** `surface` (The void).
- **Secondary Panels:** `surface_container_low` (The tactical map area).
- **Active Modules:** `surface_container_high` (The deployment console).
Each inner container must use a slightly higher tier than its parent to simulate a physical "lift" toward the user.

### Signature Textures
To add "soul," incorporate a 2% opacity **Micro-Grid** overlay across all main containers and a 5% **Scanline** overlay on active glass panels. Use gradients transitioning from `secondary` to `secondary_container` to give buttons a curved, tactile "bulge" rather than a flat, dead appearance.

---

## 3. Typography

The typography scale is designed to feel like it was stenciled onto a steel casing or projected onto a visor.

- **Display (Space Grotesk):** Massive, blocky, and unapologetic. Used for mission titles and score totals. The high-contrast scale between `display-lg` (3.5rem) and `body-md` (0.875rem) creates the editorial "high-end" feel.
- **Headline & Labels (Space Grotesk):** All-caps for labels. This is the "Data" font. It conveys authority and technical precision.
- **Body & Titles (Inter):** Highly legible and neutral. This acts as the "Software Interface" font, balancing the aggression of the headline font with modern digital clarity.

---

## 4. Elevation & Depth

We avoid the "card-on-canvas" look by utilizing **Tonal Layering** and **Atmospheric Effects**.

- **The Layering Principle:** Depth is achieved by "stacking" surface tiers. A `surface_container_lowest` card placed on a `surface_container_low` background creates a natural recession, mimicking a carved-out interface.
- **Ambient Shadows:** Shadows are never black. Use a tinted version of `on_secondary` (the deep navy) with a blur of 16px–24px at 8% opacity. This simulates the soft glow of a screen in a dark room.
- **Glassmorphism & The Chrome Effect:** For high-priority floating modules (like the Mission Clock), apply a 12px `backdrop-filter: blur()`. The borders should be a dual-tone gradient: Red to Blue, simulating the "glowing edge" of a high-tech glass pane.
- **The "Ghost Border":** Use `outline_variant` at 15% opacity. This provides a "hint" of a boundary that only catches the light at certain angles.

---

## 5. Components

### Buttons (The Tactile Switch)
- **Primary (Combat Ready):** Gradient fill from `primary` to `primary_container`. Beveled edges using `rounded-sm`. On hover, add a `tertiary` (Cyan) outer glow.
- **Secondary (Tactical):** Glass background with a `secondary` glow border.
- **Tactile State:** On `active` (click), the button should shift downward by 1px and the internal gradient should invert, simulating a mechanical press.

### Inputs (The Data Feed)
- **Text Fields:** Use `surface_container_lowest`. Forgo a full border; use a single bottom-stroke of `outline` and "Animated Corner Brackets" in `tertiary` (Cyan) that pulse when the field is focused.

### Progress Bars (Vital Integrity)
- Use a dual-layered approach. The track is `surface_container_highest`. The fill is a vibrant gradient from `primary` to `error`. Overlay a repeating "diagonal stripe" pattern (10% opacity) to add mechanical texture.

### Tactical Modules (Cards)
- Forbid divider lines. Use `spacing-8` (2rem) of vertical whitespace to separate header data from body content. Every module must feature a `label-sm` in the top-left corner as a "Serial Number" or "Module ID" to reinforce the military theme.

---

## 6. Do's and Don'ts

### Do:
- **Use "Tech Detailing":** Add non-functional micro-labels (e.g., "SYS_VER_4.0") in `label-sm` near the corners of large panels.
- **Embrace Asymmetry:** Let the "Red" side of a glow border be slightly thicker or brighter than the "Blue" side to create visual tension.
- **Maintain High Contrast:** Ensure `on_background` white text is always crisp against the navy surfaces.

### Don't:
- **Don't use Rounded Corners:** Stick to `none` (0px) or `sm` (0.125rem). Military tech is rigid and angular; avoid soft, "bubbly" UI shapes.
- **Don't use Solid Black Shadows:** This kills the "glow" of the command center. Shadows must always be navy-tinted.
- **Don't use Standard Dividers:** Never use a horizontal rule `<hr>`. Use a shift in `surface-container` color or a deliberate gap in the micro-grid texture.

---

## Director's Final Note
This system thrives on **Intentional Friction**. The UI should feel like a powerful tool that requires clearance to operate. By using the Space Grotesk/Inter pairing and the sophisticated navy/red tonal shifts, you are elevating a pixel art game into a premium digital experience that commands the player's attention. Keep the borders glowing and the grids subtle.```