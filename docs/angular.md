# Angular

`@zhenglinlei/oculus/angular` adds Oculus to Angular 17 and later. It uses only functional APIs (providers, `inject`, signals), so it needs no `NgModule`, decorators or extra compiler step, and works with standalone and zoneless apps. A plain [script tag](build.md#script-tag-the-usual-case) also works in any Angular app.

```sh
npm install @zhenglinlei/oculus
```

```ts
// main.ts
import { bootstrapApplication } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { provideOculus, provideOculusRouter } from '@zhenglinlei/oculus/angular';

bootstrapApplication(AppComponent, {
  providers: [
    provideRouter(routes),
    provideOculus({
      endpoint: '/analytics/oculus',
      enabled: consent.analytics,      // a Signal<boolean> or a boolean
      moodConsent: consent.mood,       // separate consent for mood recognition
      options: { mood: true, focus: true }
    }),
    // Map each final URL to a stable label; return null to skip it.
    provideOculusRouter(url => url.split('?')[0].replace(/\/\d+/g, '/:id').slice(1) || 'home')
  ]
});
```

## `provideOculus(config)`

| Field | Meaning |
| --- | --- |
| `endpoint` | Base URL of the ingestion API, as for `new Oculus(endpoint)`. |
| `options` | [SDK options](sdk-reference.md), read once. |
| `page` | Label of the first page, used until the router reports one. Default `'page'`. |
| `enabled` | `boolean` or `Signal<boolean>`. Capture runs only while true; turning it false calls `stop()`. Default `true`. |
| `moodConsent` | `boolean` or `Signal<boolean>`. Mood telemetry also needs `options.mood`. Default `false`. |

The tracker stops when the application is destroyed. During server-side rendering nothing is created and `injectOculus()` returns `null`.

## `provideOculusRouter(label)`

Records a page view after each `NavigationEnd`, using `label(urlAfterRedirects)`. Keep labels free of IDs and personal data: they must match `[a-zA-Z0-9._:/-]{1,80}`.

## `injectOculus()`

Returns the app's `Oculus` instance (or `null` on the server) in any injection context: a constructor, a field initializer, or `runInInjectionContext`.

```ts
export class CheckoutComponent {
  private oculus = injectOculus();

  async pay() {
    const token = this.oculus?.beginAction('pay', { kind: 'btn', id: 'pay' });
    const ok = await this.payments.submit();
    if (token) this.oculus?.finishAction(token, ok ? 'success' : 'error');
  }
}
```

## `injectMood(options?)`

Runs an on-device [mood reader](mood-recognition.md) for the component's lifetime and returns a `Signal<MoodReading | null>`. It starts after the first render, only in the browser, and updates only when the state, the fast signal or the reaction (in steps of 0.05) changes. It sends nothing; telemetry comes from `options.mood`.

```ts
@Component({
  selector: 'app-checkout',
  template: `
    <form #form oculus-form="checkout">
      …
      @if (blocked()) {
        <p class="hint" [style.opacity]="mood()?.reaction">Accept the terms to enable payment</p>
      }
    </form>`
})
export class CheckoutComponent {
  private form = viewChild.required<ElementRef<HTMLFormElement>>('form');
  mood = injectMood({ scope: () => this.form(), reactTo: ['frustrated', 'confused'] });
  blocked = computed(() => this.mood()?.mood === 'frustrated' && !!this.mood()?.target?.disabled);
}
```

| Option | Meaning |
| --- | --- |
| `scope` | `'host'` for the component's own element, an `Element` or `ElementRef`, or a function returning one (for `viewChild`). Default: the whole document. |
| `reactTo`, `stepMs`, `windowMs`, `baselineKey`, `ignoreSelector`, `classifier`, `clock` | As for [`createMoodReader`](mood-recognition.md#api). |

The reader also sets `--mood` and `data-mood` on the scope element, so styles can react without change detection.

Keep reactions small and reversible, never move content under the pointer, and show mood-based help only to people who consented to mood recognition.
