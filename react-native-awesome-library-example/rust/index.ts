// Declare your Rust functions here, then run `yarn rust:generate`.
// Implement them in rust/src/api/. The library exports them from src/index.tsx.
export interface AwesomeLibraryApi {
  multiply(a: number, b: number): number;
  subtract(a: number, b: number): number;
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
