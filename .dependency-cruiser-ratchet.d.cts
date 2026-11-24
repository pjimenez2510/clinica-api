/** Types of `.dependency-cruiser-ratchet.cjs`, for the spec that reads it. */
type Pair = readonly [importer: string, target: string];

declare const ratchet: {
  readonly CONTROLLER_IMPORTS: readonly Pair[];
  readonly SHARED_CLINICAL_FILES: readonly string[];
  readonly SHARED_CLINICAL_IMPORTS: readonly Pair[];
};

export = ratchet;
