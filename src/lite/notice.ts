/** Shared by the lite build's stand-ins: says once which option needs the full build. */
const told = new Set<string>();

export function needsFullBuild(feature: string): void {
  if (told.has(feature)) return;
  told.add(feature);
  console.warn(`Oculus lite: ${feature} is not included in this build. Load oculus.js or oculus.min.js instead.`);
}

export function unavailable(feature: string): never {
  throw new Error(`Oculus lite: ${feature} is not included in this build. Load oculus.js or oculus.min.js instead.`);
}
