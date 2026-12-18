# Level Design Playbook — What Makes *There's Traffic Everywhere* Hard & Interesting

Distilled from frame-by-frame dissection of five *Bus Traffic Fever!* endgame benchmark levels:
- **Level 230** (*Super Hard*): Symmetrical diamond/shield silhouette, golden chained gatekeeper pairs, central VIP van, 40-seat coach persisting across the entire run.
- **Level 305** (*Hard*): 2 boulder bays (2/4 open), 2 vertical pull-pins dividing 3 corridors, 2 bulldozers, vertical pillar-gatekeeper buses locking horizontal brick stacks, shifting fog clouds.
- **Level 529** (*Super Hard*): 4-zone architectural masterpiece — top 5×5 horizontal brick wall, bottom-left 3×5 vertical FIFO drop-chute, bottom-center all-black `?` mystery vault (with diagonal 45° core) guarding 3 deep ambulances, bottom-right 2×8 horizontal side-chute.
- **Level 569**: Dense symmetric butterfly/T-vault combining horizontal brick stacks with tight vertical comb columns.
- **Level 719** (*Super Hard*): 80+ vehicle stitched quilt of alternating orthogonal and 45° diagonal blocks, 2 pull-pins, 2 deep ambulances, bold monochromatic 32–64+ rider loop waves (only 3 visible colors out of 10 on the board).

---

## The 6 Core Pillars of Great Puzzle Levels

### 1. Multi-Zone Architectural Stitching (Not One Uniform Grid)
A single repeated pattern (even a huge one) feels procedural and gives the player no mental landmarks. Iconic endgame boards stitch **2–4 distinct geometric zones** into one readable silhouette:
- **FIFO Drop-Chutes / Side-Chutes** (`build_mystery_vault_slots`): 3–5-deep single-direction columns where reaching a buried color forces draining the front vehicles into bays first.
- **Pillar-Gatekeeper Fortresses** (`build_pillar_fortress_slots`): Long vertical buses acting as sliding doors that lock entire horizontal brick stacks behind them.
- **Stitched Quilts** (`build_quilt_bastion_slots`): Orthogonal perimeter frames enclosing alternating 45° / 135° diagonal fan quadrants around a central VIP/ambulance vault.

### 2. Monochromatic Loop-Wave Compression
In real *Bus Traffic Fever* endgame boards, the circulating loop is **not** a noisy rainbow of 8-rider sprinkles. It holds **huge, bold monochromatic waves (24–64+ riders per color)** so only **2–4 distinct colors** are visible on the loop at once out of 8–10 colors on the board.
- **Why it works:** The board is *easier* to read at a glance, yet *dramatically harder* to solve — players must inspect the FIFO chutes to find which blocker chain hides the active wave color instead of blindly matching random outer cars.

### 3. Pillar-Gatekeeper & Bottleneck Traps
One or two long vehicles (buses/vans/coaches) blocking an entire stack of 4–6 perpendicular vehicles create natural dramatic tension: clearing that single pillar suddenly opens half the board, while clearing it too early (before its color is on the loop) sacrifices a precious bay.

### 4. Clustered Mystery Vaults (Not Random `?` Sprinkles)
Scattering `?` vehicles randomly adds mild annoyance. Clustering **10–20 `?` vehicles** into a cohesive inner **vault** guarding an ambulance or VIP limo (`assign_clustered_mystery_vault`) creates dread, suspense, and a clear strategic goal ("crack the vault before the ambulance hits 0").

### 5. Chained Convoys (`chainGroup`)
Linking two adjacent vehicles with golden chains forces them to launch together and consume **2 bays simultaneously** (`assign_chained_convoys`).
- Best placed on **corner gatekeepers** (Lv 230) or **side-by-side pairs** of different colors so at least one of the two sits idle in a bay, tightening bay economy without feeling unfair.

### 6. Partial-Fill / Size-Bait Traps & Feeder-Depth Delay
- Because our dense circulating loop holds **104–136 passengers**, feeder-depth blocker delays (`flush_k`) must be scaled by `1.45×–1.75×` so held blockers sit **genuinely past** `loopCapacity`.
- Splitting 40-seat coaches (`16 + 12 + 12` at `+10, +18`), 24-seat buses (`12 + 12` at `+11`), and 16-seat vans (`8 + 8` at `+9`) creates **size-bait traps**: sending a huge bus when only 8–12 matching riders are on the loop locks up a bay for multiple turns.

---

## Quantitative Quality Rubric

Measured with our zero-booster Rust solver (`solve_level(..., 50_000)`) and 80 greedy-matching playouts per level:

| Tier | Target Greedy Win Rate | Target Colors | Mechanics / Traps |
| --- | --- | --- | --- |
| **Lv 1–5** (Onboarding) | 55–85% | 6–7 | Gentle intro, 2-color opening lock from Lv 3, light mysteries |
| **Lv 6–10** (Early) | 30–60% | 8 | Delayed opening blockers, first garages & boulders |
| **Lv 11–20** (Beginner Finale) | 15–30% | 8–9 | Boulders, garages, deeper blocker delays, optional 1st chain pair |
| **Lv 21–35** (Mid) | 10–25% | 8–10 | Limos (Lv 23), `brown` (Lv 25), ambulances (Lv 26), angled garages (Lv 30), `chainGroup` (Lv 32), ice (Lv 33), bidirectional `↻` (Lv 35) |
| **Lv 36–55** (Hard) | 5–15% | 10–11 | Boom gates (Lv 38), `navy` (Lv 45), clustered `?` vaults, 20% coaches from Lv 50, `pullPins` debut (Lv 55) |
| **Lv 56–100** (World Tour Round 2–3) | 0–8% | 11–12 | `lavender` (Lv 65), `liftPlatforms` (Lv 70), `fogged` (Lv 80), `bulldozer` (Lv 90), 4×5 mega-tunnel + deep garage finale (Lv 100) |
| **Lv 101–120** (World Tour Expansion) | 0–6% | 12 | 4-level rhythm (`4, 4, 4, 5` bays), `fireTruck` (Lv 110), `clamps` (Lv 120) — all mechanics introduced by Lv 120 |
| **Lv 121–300 & Endless 301+** (Grandmaster) | 0–5% | 12 | Full mechanic mix across 28 base silhouettes + D4 transforms & 14 void cutouts (`298/300` unique layouts); Lv 300 (*Grandmaster Zenith*) 5-bay finale |

**Hard invariants (enforced by `campaign_levels.rs`):**
- 100% of levels must pass `validate_level` and `solve_level(..., 50_000)` **without boosters**.
- **Zero** OBB overlap (`margin = 0.0`) between any vehicle (initial or spawned) and any garage footprint.
- Every `GarageSpawned` strictly precedes `GarageCleared`, leaving the cleared garage footprint completely empty.
- Preserve dense `loopCapacity` (`104` on `oval`, `136` on all other shapes).

---

## Reusable Generator Modules (`scripts/gen_shaped_levels.py`)

**28 base lot silhouettes** (9 original + 3 previous multi-zone + 8 *Bus Traffic Fever*-inspired + 8 parametric outer contours) combined with **8 exact D4 symmetry transforms** and **14 symmetric void-cutout masks** (`298/300` unique geometric layouts across the campaign; `288` procedural mask combinations in Endless `301+`):
- Original 9: `diamond_45`, `true_heart`, `mixed_diagonal`, `star_pinwheel`, `hex_chevron`, `tilted_parquet_30`, `windmill_pinwheel`, `twin_columns_cap`, `hourglass_bowtie`.
- Previous 3 multi-zone:
  - `build_mystery_vault_slots` — 4-zone Lv 529-inspired layout (top wall + side chutes + diagonal `?` vault).
  - `build_pillar_fortress_slots` — Lv 305/569-inspired layout (vertical pillar gatekeepers + horizontal brick stacks + comb wings).
  - `build_quilt_bastion_slots` — Lv 230/719-inspired layout (orthogonal perimeter frame + 4 alternating diagonal quadrants).
- **8 new reusable silhouettes:**
  - `x_cross` (`build_x_cross_slots`, Lv 200) — Two thick 45°/135° diagonal arms forming a bold `X` with clean negative space and a horizontal top cap bar.
  - `butterfly_spine` (`build_butterfly_spine_slots`, Lv 275) — Single vertical center spine with symmetric 30°/150° or 45°/135° chevron wings fanning left and right.
  - `chevron_crown` (`build_chevron_crown_slots`, Lv 20/675) — Nested symmetric `V` chevrons pointing up or down (50% 180° flip), leaving a central mouth pocket for a garage.
  - `same_color_core` (`build_same_color_core_slots`, Lv 115) — 4–5 horizontal buses/coaches stacked dead center (painted one uniform non-opening color), boxed in by vertical pillars and outer wings.
  - `twin_garage_wall` (`build_twin_garage_wall_slots`, Lv 100) — Open top strip (for back-to-back twin garages firing left/right, or a wide downward mega-tunnel) above a massive uniform vertical FIFO drop-wall (3–4 deep).
  - `staggered_weave` (`build_staggered_weave_slots`, Lv 60/340) — Tight alternating horizontal (`0°`) and vertical (`90°`) woven checkerboard bands.
  - `diag_ortho_split` (`build_diag_ortho_split_slots`, Lv 690) — Top 65% tight 45° diagonal grid fused straight into 3 crisp horizontal orthogonal rows at the bottom.
  - `radial_swirl` (`build_radial_swirl_slots`, Lv 663) — Small orthogonal 2×3 core wrapped by an organic swirl of oblique-angle vehicles (`15°, 30°, 60°, 120°, 150°`).
- **8 parametric outer contours** (`build_procedural_contour_slots`, rotated `0°/30°/45°/60°` parking grids): `proc_octagon`, `proc_superellipse`, `proc_plus_cross`, `proc_shield`, `proc_arch_dome`, `proc_hex_plate`, `proc_ring_donut`, `proc_h_frame`.
- **Symmetry & architectural void-cutout layer** (`apply_silhouette_transform_and_cutout`): D4 transforms (`id`, `rot90`, `rot180`, `rot270`, `flip_x`, `flip_y`, `diag_t`, `anti_t`) + 14 symmetric void cutouts (`hollow_diamond`, `hollow_square`, `hollow_circle`, `twin_side_notch`, `twin_tb_notch`, `corner_chamfer`, `corner_bites`, `waist_h`, `waist_v`, `cross_slit`, `diag_corners`, `arch_bottom`, `twin_eyes`, `step_corners`), while protecting clean top strips on `twin_garage_wall` mega-tunnel levels.

**Modifier & stream modules:**
- Clustered mystery vaults (`mystery`) — clusters `?` vehicles around the deepest interior core/ambulances.
- Chained convoys (`chainGroup`) — links adjacent, dependency-free pairs (validated cycle-free via Kahn's algorithm).
- Monochromatic wave grouping inside the feeder-depth delay cycle.

---

## Implemented Endgame Mechanics (12 Colors + 9 New Mechanics)

All mechanics are implemented in `scripts/gen_shaped_levels.py` and scheduled across the 300-level campaign in `scripts/generate_campaign.py` (with optional schema fields emitted only when active, keeping Lv 1–20 clean for onboarding):

- **12-Color Standard Palette** (`ALL_COLORS`): Extends the 9-color base with `brown` (Lv 25), `navy` (Lv 45), and `lavender` (Lv 65).

1. **Spin (`↻`) Vehicles** (`bidirectional: true`, `bidirectional_frac`): Vehicles marked with a directional arrow + `↻` spin badge that smoothly rotate 180° in place every time any vehicle is parked into a bay (non-utility/non-ambulance/non-limo/non-opening), prioritized on `staggered_weave`, `radial_swirl`, and top brick walls.
2. **Deep Multi-Car Garages** (`garage_depth`): Scales garage queue depth from `3` up to `5–8` (up to `10` supported) on `twin_garage_wall` and `4` on Grandmaster phase 2–3 boards.
3. **Pull-Pins** (`pullPins`): Golden rods (`lengthMilli: 2800` / `2200`) placed in clear outer/mid gaps with unobstructed `swept_hit` exit rays so pins are always pullable and never create deadlock cycles.
4. **2-Layer Underground Lift Platforms** (`liftPlatforms`): Compact clusters of 3–4 adjacent early/mid vehicles whose exact vacated slots hold `hiddenVehicles` (`lift{k}_v{j}`, non-opening colors); their passenger runs are inserted strictly after the last top vehicle peels.
5. **Fog Clouds** (`fogged: true`, `fog_count`): Tight spatial cluster of 4–9 interior non-utility/non-mystery vehicles hidden by smoke until a neighbor departs or a `fireTruck` clears them.
6. **Bulldozers** (`kind: "bulldozer"`, `color: "yellow"`, `cap: 0`): Utility vehicle (0.40×0.82) paired with boulder bays to smash a boulder; excluded from `passengerRuns`, `mystery`, `frozen`, `chainGroup`, and `ambulance`.
7. **Wide Multi-Lane Tunnels** (`wideGroup: "mega_1"`, `wide_tunnel`): 3–4 adjacent top-row downward (`90°`) garages grouped under one wide tunnel canopy on select `twin_garage_wall`, `mystery_vault`, and milestone boards.
8. **Fire Trucks** (`kind: "fireTruck"`, `color: "red"`, `cap: 0`): Utility vehicle (0.42×1.34) paired with fog or ice to clear all fog and thaw 1 ice layer; excluded from `passengerRuns`, `mystery`, `frozen`, `chainGroup`, and `ambulance`.
9. **Wheel Clamps** (`clamps`): Lock 2–3 adjacent central vehicles for `remainingDepartures = min(10, safe_earlier - 2)` verified strictly safe against the peel order.

---

## 300-Level Campaign Debut Schedule (Option A)

Generated via `scripts/gen_shaped_levels.py` (`21..55`) and `scripts/generate_campaign.py` (`56..300`, supporting `--only` and `--range START END`, plus emitting lightweight `levels/manifest.json` for lazy loading; `101..300` cycles `ALL_REGIONS[((order - 1) // 10) % 6]` with 300 unique titles and a `4, 4, 4, 5` bay rhythm):

| Level | Debut / Milestone |
| --- | --- |
| **Lv 25** | 10th color: `brown` |
| **Lv 32** | `chainGroup` golden convoy pairs |
| **Lv 35** | `bidirectional` (`↻` 180° spin-on-park vehicles) |
| **Lv 45** | 11th color: `navy` |
| **Lv 55** | `pullPins` (golden pull-rod blockers) |
| **Lv 65** | 12th color: `lavender` |
| **Lv 70** | `liftPlatforms` (2-layer underground lift deck) |
| **Lv 80** | `fogged` (smoke-shrouded clusters) |
| **Lv 90** | `bulldozer` (utility boulder smasher) |
| **Lv 100** | `wideGroup` (`mega_1` 4-lane canopy) + `deepGarage` (`4 × 5 = 20` cars, 5-bay *World Tour Finale*) |
| **Lv 110** | `fireTruck` (utility fog-clear + ice-thaw) |
| **Lv 120** | `clamps` (wheel clamps locking 2–3 central vehicles) |
| **Lv 121–300** | Grandmaster Remix — mixes all mechanics across 28 base silhouettes + unique D4/cutout variants; Lv 300 is the 5-bay finale (*Grandmaster Zenith*) |
| **Lv 301+** | Endless procedural mode (`crates/bus-engine/src/endless.rs`) — mixes all 12 colors, all mechanics, and 288 procedural silhouette masks |

---

## Next-Up Proposals & Polish Backlog

1. **Daily Challenge Highscore Leaderboard** (`bus-server` + `web/`):
   - Add a `daily_scores` SQLite table indexed by `(date_key, grade_rank, elapsed_seconds, moves)` populated automatically inside `record_level_completion` for `daily-YYYY-MM-DD` clears (daily only — keeps campaign chill and makes every day's board a shared race).
   - Expose `GET /api/leaderboards/daily/:dateKey` (returns top clears + caller's own rank + player count).
   - Surface a compact leaderboard right inside the Daily Challenge card and Daily `OutcomeModal` (ranked by bay grade `A+ > A > B > C`, then fastest clear time, then fewest moves).
2. **Shareable Victory Cards (WhatsApp / Snapchat / Stories)** (`web/`):
   - Render a crisp portrait PNG victory card (`1080×1350` or `1080×1920`) client-side via HTML5 `<canvas>` right from `OutcomeModal`: region-themed gradient backdrop, level number + title (or Daily date + Daily rank `#1`), bay grade stamp (`A+ ★★★`), clear time, move count, and zero-booster ribbon.
   - Add a 1-tap **"Share Card"** button using the native Web Share API (`navigator.share({ files: [pngFile], text })`) — opens the phone's built-in share sheet for WhatsApp, Snapchat, Instagram, iMessage, etc. with zero per-platform SDKs — plus a **"Save Image"** / clipboard fallback for desktop and Snapchat/Story posting.
3. **First-Time Mechanic Intro Callouts:**
   - Show a brief, dismissible 1-line tip pill on each debut level (`Lv 35, 55, 70, 80, 90, 100, 110, 120`) the first time a player enters it.
4. **Real-Phone Playtest & Touch Polish:**
   - Verify pull-pin tap hit-targets, fog/clamp badge legibility, and DPR `2.0` frame rate on mobile devices over LAN (`npm --prefix web run preview -- --host`).
5. **Generator Fine-Tuning:**
   - Tighten pull-pin placement on `twin_garage_wall` boards so pins directly gate an active lane rather than flanking open side strips, and mix in a few `6–8` deep single/twin garages across `Lv 121–300`.
