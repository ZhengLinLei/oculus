# Analytics guide

## Analytics in the demo

- **Funnel.** The ordered signup stages are section exposure, click or open, form start, and account creation. Each row groups observed sessions by viewport width, first observed pointer type and visit status. Device labels describe the captured viewport and input. The first session in the loaded dataset is the first observed visit.
- **Friction.** Repeated activation means three pointer clicks or taps on an annotated control within one second and within 24 CSS pixels of the final activation. A quick return is an A → B → A sequence within five seconds of reaching B. An annotated form starts on first edit and counts as abandoned if the page is left before a submit event. Forms can submit without completing a server-side action. Use `track('account_created')` after the application confirms completion.
- **Touch gestures.** A swipe moves at least 48 CSS pixels in up to 650 ms. A long press lasts at least 600 ms and stays within 12 CSS pixels of its start. A pinch is a two-contact distance change of at least 15%. The gesture pad lets browsers deliver these interactions to the demo. Capture in a regular page depends on the page's native touch behavior.
- **Mood coverage.** Per input (pointer, touch, keyboard): page views that used it, moods recognized and moods per 100 views. Keyboard and touch give the reader fewer signals, so a low rate there does not mean those visitors were fine.
- **Mood.** Scorecards for frustrated, confused and lost moments and the share of sessions affected, a stacked daily chart, triggers (rage, disabled, shake, orbit) and the annotated targets where states began. Replay shows mood markers on its timeline. Friction lists each state as a signal for its target. The reference backend serves the same summary at `GET /mood`, suppressed below the project's minimum audience.
- **Section heatmaps.** Positions use the nearest annotated section's bounding box at event time and are relative to that section. The panel groups samples by viewport width: compact under 600 px, medium from 600 through 1023 px, wide at 1024 px and above. Heatmap color scales are local to each group. Compare the displayed counts for absolute volume. When the page was recorded with `domReplay`, each group is drawn over the recorded section itself (the render of that viewport group, or the nearest one), as density or **By element**: every point is credited to the control under it and the heat takes that control's shape, with a count. Containers covering most of the section are skipped, so stray clicks do not paint the whole section. Without a render, the square grid and the optional reference screenshot are used.
- **Interaction density (3D).** The newest recorded render of the selected page lies on the floor at full document height, with event counts as columns over it. Drag to rotate and tilt. Viewport units in the recorded CSS are fixed to the recorded viewport, so a `100vh` hero keeps its real height.
- **Attention map.** For each 40 px band of the page: seconds on screen, summed over views, from replay scroll offsets and the viewport height. Time with the tab hidden, after leaving and while AFK does not count. Cold bands are dimmed. Dashed lines mark where 75, 50 and 25 % of views stopped scrolling.
- **Signals.** Dead clicks, error clicks, rage taps and missed taps per target. Click prediction precision, how often the visitor went to another control instead, lead time and calibration (a well-calibrated 70–80 % bucket is clicked about 75 % of the time), and each visitor's accuracy with the model's probability next to the one fitted to them. Form fields: visits, mean time, corrections, invalid and empty rates, abandonment at the field. Presence: reloads, back/forward returns, departures, returns with time away, AFK stretches and pinch-zooms. Help component offers by trigger and **does it help?**: progress, stuck-again, left and timeout rates per offer group, and the progress rate of offered visitors against the held-out control group (`holdout`). The maths is in `analytics/signals.js`.
- **Presence in replay.** The replay timeline flags reloads (↻), departures (⇥) and returns (↩), and shades time away and AFK stretches longer than a minute with diagonal stripes.


## Report workspace

Open **Reports** from the demo dashboard. Use **Generate synthetic sessions** to populate the local demo with fabricated visitor journeys. The demo report source is the latest 5,000 events. Retention and returning-visitor classifications therefore reflect the observed window.

| Report | What you can analyze | What you need to supply |
| --- | --- | --- |
| Custom funnel | Ordered conversion stages, same-session versus cross-session completion, median and p90 time, recovery after abandonment | Event kinds or `business/name`, optionally with `@target-id`. Mark optional steps with `?`. Choose a time window. |
| Mood by funnel step | Frustrated, confused and lost states counted against the last funnel step reached when they began, and completion with and without frustration | The same funnel steps as the custom funnel. Only sessions with mood consent contribute. |
| Retention cohorts | Daily cohorts and return at day 1, 7 and 30 | First observation or an explicit anchor event. Recent cohorts stay ineligible until the full UTC day can be seen. |
| Return activity | Frequency, days since last visit, adoption | A feature selector when you want feature uses. |
| Path explorer | Frequent paths before or after a selected event | An event selector and a direction. The report uses one matching path per session. |
| Behavioral segments | Sessions with repeated activation, quick returns, uncompleted forms or a recognized mood state (Frustration, Confusion, Lost navigation) | Labeled controls and form annotations. Segments describe recorded behavior. |
| Trends and weekday comparison | UTC day counts and Wilson intervals for observed session rates | A goal selector. Each active UTC day counts as a separate exposure in the weekday report. |
| Cohort comparison and experiments | Differences in outcomes between observed groups | For experiments, send a variant exposure. Exposures across more than one variant are excluded. Both reports suppress groups below five visitors. |
| Integration health | Missing click labels, rough action latency and browser errors | Annotate key controls and opt into action, performance and error observations. |
| Release comparison | Counts and completion for sections visible on each release | Emit a release label for the page view and consistent section IDs across releases. Results are descriptive. |
| Support requests | List of explicitly shared pseudonymous sessions | Ask before recording a support attachment and use a fixed vocabulary for topics. Open the attached view directly and update the status to open, in review or resolved. |

Save named query presets in your browser, add shared notes to an aggregate report query, copy its reproducible URL, or export the resulting table to CSV. Daily trend charts can also be exported as PNG. A report URL includes its query parameters. It does not include events or credentials.

## Keyboard and release analysis

Use **Keyboard focus paths** for observed forward and backward transitions between annotated targets. **Keyboard activation** counts associated activations by target. These reports use focus and activation rather than key contents.

In **Daily trends**, amber markers indicate when a release or experiment variant first appears in the loaded data. For **Release change analysis**, select two release labels and use consistent section labels. Emit a `business/release_change` event with the changed section as its target if the integrator has confirmed a modification. The table compares observed rates and Wilson intervals. A lower rate associated with a changed section does not establish cause.

## Replay and heatmaps

Choose a session, then a page view. For layouts captured with replay enabled, use [page reconstruction](session-replay.md) to play the cursor and scroll against the recorded page, and inspect timestamped actions and movement percentages. The page transitions panel lists observed routes into and out of the selected page and links to adjacent views in the current session. The optional second session advances with the same relative playhead. The replay shows pointer coordinates, timeline tracks, searchable event markers, configurable speed and a jump to the next recorded friction signal. Notes are local to the same browser.

Section heatmaps support local, shared and percentage intensity scales and a minimum sample count. Heatmaps weight by the combined session and pointer inclusion probabilities. Session funnels weight each observed session by its inclusion probability. Browser-level visitor and retention reports still describe observed visits; a session sample cannot recover a visitor's complete history. Select a reference image of the section to inspect density over that crop; the demo keeps the image in memory and does not upload it. Use comparable screenshot and section dimensions when comparing releases.

## Conversion model benchmark

Run `node server/calibration.mjs ./labels.json` with an array of records containing `visitor`, `segment`, `converted` and `consent`. Use consented, pseudonymous labels and a descriptive segment derived from observed interaction. The benchmark assigns a visitor entirely to training or held-out data, then compares a smoothed segment model with a baseline using Brier score, log loss and calibration bins. It outputs aggregate metrics and does not deploy a prediction model.
