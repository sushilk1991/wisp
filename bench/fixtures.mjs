export const fixtures = [
  ['baby', 'baby/baby', 843, 1185],
  ['mochi', 'mochi/mochi', 720, 480],
  ['weather', 'proof/weather/weather', 873, 1144],
  ['weather-rain', 'proof/weather/weather', 873, 1144],
  ['toggle-rest', 'ui-kit/toggle', 160, 96],
  ['toggle-moving', 'ui-kit/toggle', 160, 96],
]

export const dt = 1 / 60
export function drive(name, frame, set) {
  if (name === 'toggle-moving' && frame % 12 === 0) set('on', (frame / 12) % 2 === 0)
  if (name === 'weather-rain' && frame === 0) set('condition', 2)
}

export function stats(values) {
  const sorted = values.toSorted((a, b) => a - b)
  return {
    mean: values.reduce((a, b) => a + b, 0) / values.length,
    p50: sorted[Math.floor(sorted.length / 2)],
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
  }
}
