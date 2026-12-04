# Integration recipes

## Checkout

Annotate the checkout summary and payment step with stable `oculus-section` IDs. Add `oculus-form="checkout"` to the form and label its submit button. Measure payment response time with `beginAction` and `finishAction` and emit a registered `purchase_complete` event after server confirmation. Use `section_visible → form_start → business/purchase_complete` in the funnel builder. Exclude payment widgets and personal fields with `oculus-exclude` where granular capture is unnecessary.

## Documentation or help center

Label section headings and article navigation. Report actual opens and closes of accordions with `component()`. Use the path explorer around a help link to learn which articles precede it. Use section heatmaps to see where pointer and click samples concentrate. Record helpfulness as a predefined enum in the business registry.

## Onboarding

Use stable page labels for each onboarding step. Use registered business events for confirmed progress and a single explicit conversion event. Compare same-session completion with visitor-level completion over several days. Anchor retention on the first successful signup to see which cohorts return after one, seven and thirty days.

## Account settings

Label controls that can be analyzed without recording values. Wrap saves in `confirmedAction()`, record result categories, and use the integration health report to compare action latency. Use an opt-in support form if the visitor wishes to attach a pseudonymous replay. Do not send names, contact details or form contents as annotation labels or analytics properties.

## Experiments and releases

Emit a registered exposure after the variant is actually shown. Use a distinct event name per experiment or build project-specific selectors. Record the release shown on the same page view if you want to compare labeled sections across versions. Compare aggregate rates, confidence intervals and cohort sizes before interpreting changes.
