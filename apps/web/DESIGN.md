---
name: FixMap
description: Tell your AI coding tool which files to check first. The site is a pull request under review.
colors:
  canvas: "#0b0e12"
  surface: "#10151b"
  surface-2: "#151b23"
  surface-3: "#1b2330"
  code-bg: "#0d1217"
  line: "#222b36"
  line-strong: "#364353"
  text: "#e8edf3"
  text-soft: "#a9b5c3"
  text-faint: "#8492a3"
  green: "#4cc38a"
  green-strong: "#6fdba4"
  green-fill: "#1b7f4b"
  green-fill-hover: "#23935a"
  green-wash: "rgba(76, 195, 138, 0.12)"
  green-line: "rgba(76, 195, 138, 0.42)"
  amber: "#e2ac46"
  blue: "#74b4ff"
  mark-node: "#8fe0b4"
  syntax-keyword: "#ff8f80"
  syntax-string: "#9ecbff"
  syntax-number: "#f7c46c"
  light-canvas: "#ffffff"
  light-surface: "#f6f8fa"
  light-surface-2: "#eef2f5"
  light-surface-3: "#e4e9ee"
  light-line: "#d8dee4"
  light-line-strong: "#b5bfc9"
  light-text: "#16202a"
  light-text-soft: "#47525e"
  light-text-faint: "#5f6b77"
  light-green: "#137a46"
  light-green-strong: "#0d6339"
  light-green-fill: "#157a46"
  light-green-fill-hover: "#0f6a3b"
  light-amber: "#8a5b00"
  light-blue: "#0b63c9"
  light-mark-node: "#4fae7c"
typography:
  display:
    fontFamily: "Archivo, system-ui, sans-serif"
    fontSize: "clamp(36px, 4.4vw, 58px)"
    fontWeight: 700
    lineHeight: 1.03
    letterSpacing: "-0.035em"
    fontVariation: "'wdth' 84"
  headline:
    fontFamily: "Archivo, system-ui, sans-serif"
    fontSize: "clamp(28px, 3.4vw, 40px)"
    fontWeight: 700
    lineHeight: 1.08
    letterSpacing: "-0.03em"
    fontVariation: "'wdth' 86"
  title:
    fontFamily: "Archivo, system-ui, sans-serif"
    fontSize: "22px"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.02em"
    fontVariation: "'wdth' 90"
  lede:
    fontFamily: "Archivo, system-ui, sans-serif"
    fontSize: "18px"
    fontWeight: 400
    lineHeight: 1.5
  body:
    fontFamily: "Archivo, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.55
  label:
    fontFamily: "Archivo, system-ui, sans-serif"
    fontSize: "14.5px"
    fontWeight: 500
    lineHeight: 1.4
  meta:
    fontFamily: "Archivo, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 600
    lineHeight: 1.4
  code:
    fontFamily: "Fragment Mono, ui-monospace, monospace"
    fontSize: "13.5px"
    fontWeight: 400
    lineHeight: 1.7
    fontFeature: "'liga' 0, 'calt' 0"
rounded:
  inline: "4px"
  control: "6px"
  container: "8px"
  pill: "999px"
  avatar: "50%"
spacing:
  shell-desktop: "32px"
  shell-tablet: "20px"
  shell-mobile: "16px"
  row-tight: "12px"
  row: "16px"
  event-gap: "22px"
  column-gap: "40px"
  section-gap: "64px"
components:
  button-primary:
    backgroundColor: "{colors.green-fill}"
    textColor: "#ffffff"
    rounded: "{rounded.control}"
    padding: "0 16px"
    height: "40px"
    typography: "{typography.label}"
  button-primary-hover:
    backgroundColor: "{colors.green-fill-hover}"
  button-quiet:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.text}"
    rounded: "{rounded.control}"
    padding: "0 16px"
    height: "40px"
  button-quiet-hover:
    backgroundColor: "{colors.surface-3}"
  state-pill:
    backgroundColor: "{colors.green-fill}"
    textColor: "#ffffff"
    rounded: "{rounded.pill}"
    padding: "0 12px"
    height: "30px"
  label-chip:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.text}"
    rounded: "{rounded.pill}"
    padding: "0 9px"
    height: "24px"
  label-chip-green:
    backgroundColor: "{colors.green-wash}"
    textColor: "{colors.green-strong}"
    rounded: "{rounded.pill}"
    padding: "0 9px"
    height: "24px"
  preset-chip:
    backgroundColor: "transparent"
    textColor: "{colors.text-soft}"
    rounded: "{rounded.pill}"
    padding: "0 10px"
    height: "28px"
  preset-chip-pressed:
    backgroundColor: "{colors.green-wash}"
    textColor: "{colors.green-strong}"
  task-input:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.text}"
    rounded: "{rounded.control}"
    padding: "7px 10px"
    height: "38px"
  comment:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.container}"
    padding: "16px"
  comment-head:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.text-soft}"
    padding: "10px 16px"
  diff-file:
    backgroundColor: "{colors.code-bg}"
    textColor: "{colors.text-soft}"
    rounded: "{rounded.container}"
    typography: "{typography.code}"
  diff-line-hit:
    backgroundColor: "{colors.green-wash}"
    textColor: "{colors.text}"
  install-tab:
    backgroundColor: "transparent"
    textColor: "{colors.text-soft}"
    rounded: "{rounded.control}"
    padding: "0 14px"
    height: "34px"
  install-tab-selected:
    backgroundColor: "{colors.surface-3}"
    textColor: "{colors.text}"
  copy-command:
    backgroundColor: "{colors.code-bg}"
    textColor: "{colors.text}"
    rounded: "{rounded.control}"
    padding: "11px 14px"
    typography: "{typography.code}"
  nav-link:
    textColor: "{colors.text-soft}"
    rounded: "{rounded.control}"
    padding: "8px 12px"
  nav-link-current:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.text}"
  avatar:
    backgroundColor: "{colors.surface-3}"
    textColor: "{colors.text-soft}"
    rounded: "{rounded.avatar}"
    size: "40px"
---

# Design System: FixMap

## Overview

**Creative North Star: "The Code Review"**

The site is a pull request under review. The homepage title is the PR title (with the release number in faint type where a PR number would sit), a green "Ready to review" state pill sits under it, a sticky tab strip (Try it / How it works / Checks / Use it) stands in for the PR tabs, and everything below is one review conversation: the visitor's task, then FixMap's review comment with a thread pinned under the matching line of code, then How it works, Checks and Merge as further events on the same timeline. A right sidebar carries the reviewer, check summary, labels and live npm activity, the way a PR sidebar does. The read pages (Docs, Evidence, Changelog) stay in the same world as files and releases: a mono file-view header over prose, release tags beside release cards.

The material is a code host's: near-black canvas (dark is the default; a light theme remaps the same roles), hairline borders, flat stepped surfaces, one green for approval and action, amber for "about even" and caution, faint grey for "not run". Density is a developer tool's, not a marketing page's: 14 to 16px working text, tight rows, numbers in tabular figures. Display type is Archivo pulled narrow on its width axis, so headlines read condensed and firm without a second display family.

The honesty of a review is part of the look. Checks show the about-even result and the unrun study in the same list as the passes, at the same weight, and the status icons carry the verdict rather than decoration.

**Key Characteristics:**
- One continuous review timeline with avatars on a 2px rail.
- Flat rows separated by hairlines inside a single bordered container; no cards nested in cards.
- Green means approved or primary action; amber means about even or careful; faint grey means not run.
- Archivo on the wdth axis (84% to 100%) for all text; Fragment Mono only for code, paths and numeric results.
- Dark default with a full light remap on `data-theme="light"`.

## Colors

A code-host neutral ramp on near-black, with one green carrying approval and action, amber carrying uncertainty, and blue reserved for inline links. Frontmatter values are the dark (default) theme; `light-*` keys are the same roles under `[data-theme="light"]`.

### Primary
- **Approval Green** (`green`): approval icons, the hit-line marker in the diff, the active-tab underline, the bot avatar's mark and ring. In light mode it deepens to `light-green` for contrast on white.
- **Merge Fill Green** (`green-fill`, hover `green-fill-hover`): solid fills only, always with white text: primary button, "Ready to review" state pill, the first-rank badge, the Merge event avatar, the skip link.
- **Green Wash / Green Line** (`green-wash`, `green-line`): the translucent tint and border pair that marks "FixMap is speaking": the review comment border and tinted head, the highlighted diff line, pressed presets, green labels, the merge box border.

### Secondary
- **Even Amber** (`amber`): the "about even" check and status row, the "Careful" review item, the empty "Not sure where to start" heading. It means uncertain, never error.

### Tertiary
- **Link Blue** (`blue`): inline text links only. Buttons, tabs and nav never use it.
- **Route Node Mint** (`mark-node`): the solid end node of the route mark, nothing else.

### Neutral
- **Canvas** (`canvas`): page background; also the inner fill of the bot avatar and the task box.
- **Surface steps** (`surface`, `surface-2`, `surface-3`): container bodies; then heads, hovers and quiet buttons; then count pills, selected install tabs and inline code chips. Depth is these steps, not shadow.
- **Code Ground** (`code-bg`): diff files, copy commands and code blocks.
- **Hairline / Strong Hairline** (`line`, `line-strong`): `line` divides rows inside a container and runs the timeline rail; `line-strong` outlines containers and controls.
- **Text ramp** (`text`, `text-soft`, `text-faint`): headings and strong labels; body and descriptions; line numbers, meta and notes.
- **Syntax** (`syntax-keyword`, `syntax-string`, `syntax-number`; comments in `text-faint` italic): diff highlighting only, with darker light-theme counterparts in the stylesheet.

### Named Rules
**The Verdict Color Rule.** Green, amber and faint grey are check verdicts (pass, about even, not run). Use them for state, not decoration, and never paint an unrun or uncertain result red.

**The White-On-Fill Rule.** Anything filled with `green-fill` carries white text and a border mixed 70% toward black. Tinted green surfaces use `green-wash` with `green-strong` text instead.

## Typography

**Display Font:** Archivo (variable, wdth axis), fallback system-ui, sans-serif
**Body Font:** Archivo
**Label/Mono Font:** Fragment Mono 400, fallback ui-monospace, monospace

**Character:** One grotesque family does all the talking, narrowed for headings (wdth 84% to 92%) and left at full width for small labels. The mono is a quiet, ligature-free code face that appears only where a reviewer would expect code.

### Hierarchy
- **Display** (700, clamp(36px, 4.4vw, 58px), 1.03, -0.035em, wdth 84%, max 23ch): the homepage PR title. Read-page heads use the same recipe at clamp(34px, 4.6vw, 56px); the closing band at clamp(30px, 4vw, 48px).
- **Headline** (700, clamp(28px, 3.4vw, 40px), 1.08, -0.03em, wdth 86%, max 24ch): timeline section heads, each followed by one 17px sentence at 64ch.
- **Title** (700, 22px to 26px, -0.02em, wdth 88% to 90%): merge box heading, release card headings, prose h2 (26px with a hairline under it).
- **Lede** (400, 18px, 1.5, max 72ch): the line under a page title; 17px on mobile.
- **Body** (400, 16px, 1.55): base text; prose and check descriptions cap at 70ch.
- **Label** (500 to 600, 13.5px to 15px): nav, tabs, buttons (15px 600), row titles, comment heads.
- **Meta** (600, 13px, wdth 100%, no tracking, sentence case): sidebar block headings and table headers.
- **Code** (Fragment Mono 400, 13.5px, 1.7 in diffs; 12.5px on mobile): code, paths, commands, release tags, numeric check results.

### Named Rules
**The Mono Means Code Rule.** Fragment Mono appears only on code, file paths, commands, version tags and numeric results (such as a check's `n/40`). Sidebar numbers, counts in prose and the title's release number stay in Archivo with tabular figures.

**The Narrow-Up Rule.** Width tightens as size grows: display 84%, headline 86%, titles 88% to 92%, small labels 100%. Small labels are never uppercased or letter-spaced to pass as headings.

## Layout

A centered shell (max 1240px) carrying horizontal padding only (`padding-inline` 32px; 20px at 860px and below; 16px at 640px and below). Vertical rhythm belongs to each section, not to the shell.

The homepage is a PR page: header block, a sticky tab strip pinned under the 60px sticky site header, then a two-column grid (timeline `1fr`, sidebar 280px, gap 40px). The timeline is a grid of events (40px avatar column, 14px gap, events 22px apart) with a 2px `line` rail behind the avatars. Below the demo, How it works, Checks and Merge continue as events on a second timeline, 64px apart. The sidebar is not boxed: blocks are separated by hairlines.

**The One Timeline Rule.** Above 1060px the demo rail runs to the bottom of its block and the lower rail starts 24px above its own top, so they read as one line from the task to the merge. At 1060px and below the sidebar stacks between them (two columns, one column at 640px) and the line breaks around it on purpose. Do not "fix" that gap on narrow screens.

Breakpoints:
- **1060px**: sidebar drops under the demo; rails stop joining.
- **960px**: the closing band (copy plus film) goes single column.
- **860px**: shell padding 20px; read pages lose the sticky TOC (it becomes a wrapped row of outlined links); release meta sits inline above its card.
- **640px**: shell padding 16px; avatars shrink to 32px and the rail moves with them; title actions and buttons go full width; tab icons hide; the brand wordmark and GitHub label hide; diff lines wrap; check results drop under their text.

Read pages use a 220px sticky TOC beside a file view (gap 48px); the changelog uses a 180px meta column beside release cards. `scroll-padding-top` is 112px so anchors clear both sticky bars.

## Elevation & Depth

Flat. Nothing in the build casts a shadow. Depth comes from the three surface steps over the canvas and from hairline borders; the only translucency is the sticky header (canvas at 88%, 12px blur) and tab strip (92%, 10px blur). The only `box-shadow` uses are structural strokes: a 2px inset green underline on the current nav link, a 2px inset green bar on the hit line number, and a 3px `green-wash` ring on the focused task box.

### Named Rules
**The Flat Review Rule.** Surfaces never lift. Emphasis is a green border or a green wash, not a shadow.

## Shapes

Small, consistent corners: 4px on inline code chips; 6px on every control (buttons, inputs, nav links, install tabs, copy commands, focus rings); 8px on every container (comments, diff files, threads, checks, merge box, release cards, table wraps, the film). Pills (999px) for the state pill, labels, presets, counts and badges; circles for avatars and the rank badge. Borders are 1px throughout; dashed only on the empty "not sure" review.

**The Flat Rows Rule.** A container is one 8px bordered box and its contents are rows split by 1px `line` hairlines. Commits, checks, status rows, review items and sidebar blocks all follow this. The only nested boxes are the diff file inside the review comment and the thread inside the diff, because that is what a code review shows.

## Components

### Buttons
Compact and confident, code-host weight.
- **Shape:** 6px corners, 40px min height, 0 16px padding, 15px 600 label.
- **Primary:** `green-fill` with white text; hover to `green-fill-hover`. One primary per cluster.
- **Quiet:** `surface-2` fill, `line-strong` border; hover to `surface-3` with a `text-faint` border.
- **Hover / Focus:** background and border transition 160ms ease; focus is the global 2px `focus` outline at 3px offset.

### Chips
- **Labels:** 24px pills, 12.5px 600. Neutral (`surface-2`, `line-strong`) for "Works with"; green (`green-wash`, `green-line`, `green-strong` text) for "Runs" facts.
- **Presets:** 28px transparent pills beside the task box; pressed takes the green wash.
- **State pill:** 30px `green-fill` pill with a pull-request icon, homepage header only.

### Cards / Containers
- **Corner Style:** 8px.
- **Background:** `surface`, heads on `surface-2`; FixMap's own comment and the merge box take a `green-line` border, and the review head a 70% `green-wash` tint.
- **Shadow Strategy:** none (see Elevation & Depth).
- **Border:** `line-strong` outside, `line` between rows.
- **Internal Padding:** 16px body; rows 12px to 16px vertical, 18px to 20px horizontal (14px at 640px).

### Inputs / Fields
- **Task box:** 16px Archivo on `canvas`, `line-strong` border, 6px corners, 38px min height, no resize handle. It grows without script: the textarea and a `::after` copy of its `data-value` share one grid cell, so the hidden copy sets the height. Keep both boxes' font, padding, border and wrapping identical or the height drifts.
- **Focus:** border turns `green` with a 3px `green-wash` ring.

### Navigation
- **Site header:** sticky, 60px, translucent canvas, hairline bottom. The brand is the route mark (30px, green) plus "FixMap" at 19px 700, wdth 88%. Nav links are 14.5px 500 `text-soft`; hover and current get `surface-2`, and current adds a 2px inset green underline. The GitHub link (with star count) and theme toggle are 34px outlined controls.
- **PR tabs:** sticky under the header; icon, label and count pill; the current tab has a 2px green bottom border and 600 weight. Scrolls horizontally without a visible scrollbar.

### Review Timeline (signature)
Each event is an avatar (40px circle: a person's initial on `surface-3`; the bot is canvas with a `green-line` ring and the route mark in green; the Merge avatar is solid `green-fill`) beside one container. The review comment holds a diff file: a head with a rank badge, the mono path and "open this first"; lines on a 52px number / 18px sign / code grid; the matching line in `green-wash` with a green bar; and a thread pinned directly under it that enters with a 520ms `cubic-bezier(0.16, 1, 0.3, 1)` rise and clip reveal. Below the diff, flat review items name the test to run, related code and an amber careful note.

### Checks
One container: a head with the count summary, then rows of icon, title and description (70ch) and a right-aligned mono result. Pass is a filled green check, about even an amber minus, not run a faint dashed circle with the result "not run".

### Merge Box
A `green-line` bordered container that opens with status rows (the check verdict and the privacy fact), then the heading, then install tabs (34px, 6px corners, selected on `surface-3`, arrow keys move between them), a copy command per command, and the two buttons.

### Copy Command
A `code-bg` row: the mono command scrolls horizontally, and a `surface-2` copy button sits behind a `line-strong` divider.

### Route Mark
The logo: a hollow start node, a small step and a solid end node filled `mark-node`, joined by a rounded 3px route, drawn in `currentColor`.

### Loop Film
A 16:9, 8px-cornered, `line-strong` framed muted loop over its poster; it pauses under reduced motion.

## Do's and Don'ts

### Do:
- **Do** add new homepage content as a timeline event (avatar plus one container) on the existing rail.
- **Do** separate rows with 1px `line` hairlines inside one 8px `line-strong` container.
- **Do** show about-even and unrun checks in the same list as passes, labeled plainly.
- **Do** define every new color as a role in both `:root[data-theme="dark"]` and `[data-theme="light"]`.
- **Do** use Fragment Mono for code, paths, commands, version tags and numeric results, and tabular figures for numbers in Archivo.
- **Do** keep motion short and functional (160ms state transitions, the 520ms thread reveal) and let the global `prefers-reduced-motion` rule flatten it.
- **Do** space the shell with `padding-inline` and give vertical spacing to the section itself.

### Don't:
- **Don't** claim token, time or cost savings, or show invented customers, testimonials or success rates in any check, label or stat; an unmeasured study stays "not run".
- **Don't** add drop shadows or hover lift; the build has none.
- **Don't** nest bordered cards inside bordered cards beyond the diff-in-comment and thread-in-diff pattern.
- **Don't** set headings, labels, buttons or prose in mono.
- **Don't** put uppercase tracked kicker labels above headings; a section head is a heading and one sentence.
- **Don't** use red for "not run" or "about even", or blue for anything but inline links.
- **Don't** join the two timeline rails below 1060px.
