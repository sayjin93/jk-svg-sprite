/**
 * Tiny helpers for compile-only type tests (checked by `npm run test:types`, never executed).
 *
 * Usage: `type _ = Expect<Equal<typeof value, Expected>>;` fails to compile if the types differ.
 */

/** Exact type equality (not mere assignability). */
export type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;

/** Compile error unless `T` is `true`. */
export type Expect<T extends true> = T;

/** Compile error unless `value` is assignable to `T`. */
export declare function expectType<T>(value: T): void;
