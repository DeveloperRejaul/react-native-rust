// Declare your Rust functions here, then run `npm run rust:generate`.
// Implement them in rust/src/api/ and import them with: import { multiply } from './rust';
export interface RustApi {
  multiply(a: number, b: number): number;
  isPositive(value: number): boolean;
  greet(name: string): string;
  scaleValues(values: number[]): number[];
  annotateObject(value: object): object;
  calculateAsync(value: number): Promise<number>;
  inspectWithCallback(
    value: object,
    callback: (
      label: string,
      score: number,
      active: boolean,
      details: object
    ) => void
  ): void;
}

export * from './build/native/src';
