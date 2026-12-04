# Oculus

TypeScript SDK for website interaction analytics, with an API and interactive dashboard for local testing.

## Quick start

```sh
npm ci
npm test
npm run demo
```

Open [the demo](http://127.0.0.1:4173), start recording, and inspect the [dashboard](http://127.0.0.1:4173/dashboard).

```ts
import { Oculus } from 'oculus';

const oculus = new Oculus('/analytics/oculus');
oculus.start('product-detail'); // Call after opt-in.
```

For a script tag, use `dist/oculus.js` after building.

[Documentation wiki](docs/README.md) · [Apache 2.0](LICENSE)
