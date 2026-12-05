import { Prisma } from '@prisma/client';

/**
 * «La ficha y sus absorbidas», written ONCE (PA-055, D-038 option C).
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * WHAT PROBLEM THIS IS, IN ONE SCENE
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * > Admissions correctly merges a patient's two charts. The absorbed one held
 * > her ALLERGY TO PENICILLIN. The doctor opens the surviving chart, sees no
 * > allergy, and prescribes.
 *
 * The merge was right, the trail is impeccable and the datum is in the
 * database. What was missing is somebody to READ it. REQ-008 demands allergies
 * be permanently visible during a consultation, and a merged chart hides them.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * THIS COMPLETES D-031, IT DOES NOT CONTRADICT IT
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * D-031 decided the merge RE-POINTS NOTHING: appointments, encounters,
 * documents, allergies, contacts and priority groups keep their `patient_id`
 * on the absorbed chart, and the survivor reads them BY FOLLOWING THE LINK.
 * That decision stands and this file does not touch it — no `UPDATE` is
 * issued here, and undoing a merge stays trivial precisely because nothing
 * moved. The link was always the mechanism; what never existed was the reader.
 * This is the reader.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * WHAT «HISTORY» IS, AND WHAT IS NOT — because not everything hanging off a
 * chart is read this way
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * HISTORY — what happened to the PERSON. It stays where it was written and is
 * read through this scope: `patient_priority_group`, `patient_allergy`,
 * `patient_contact`, `agenda_entry`, `waitlist_entry`, `encounter`,
 * `medical_certificate`, `referral`.
 *
 * NOT HISTORY, and each for its own reason:
 *
 *  - `patient_identifier` — ALREADY CONSOLIDATED into the survivor inside the
 *    merge transaction (PA-043). A document is not something that happened to
 *    the person, it is HOW SHE IS FOUND. It is the one child table whose
 *    `patient_id` a merge changes; scoping it on top would return the same
 *    row twice.
 *  - `patient_change_history` — a trail ABOUT the chart, not care received
 *    (D-032). «Who corrected this surname» is a question about the record.
 *  - `patient_merge` and `access_audit` — trails about the chart for the same
 *    reason, and neither even has a `patient_id` column.
 *  - `patient.mother_patient_id` — a column of ANOTHER chart pointing at this
 *    one, not content of this one.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * THE SHAPE: THREE FRAGMENTS, NO VIEW — and why
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * A SQL view (`patient_chart_scope`) was the obvious other answer and was
 * rejected AS OF TODAY: nothing in the code path would read it. Every read
 * that exists today is Prisma-shaped, so a view would be a THIRD statement of
 * one predicate that only the tests exercise — and three statements of one
 * predicate is how they end up disagreeing. `chartScopeIds` below is that
 * predicate for raw SQL, in the same file as the other two, so the day a
 * report needs it there is one place to change and one place to read. If a
 * raw statement ever needs it in a `JOIN` rather than an `IN`, THAT is when a
 * view earns a migration.
 *
 * ONE LEVEL, NEVER A TREE. `trg_patient_merge_not_chained` refuses A→B→C in
 * both directions (PA-046), so an absorbed chart can never itself have
 * absorbed one. That is why this is a flat `OR` and not a recursive CTE:
 * walking a tree that cannot exist would cost every read for a shape the
 * database forbids.
 *
 * UNDOING WORKS WITH NOBODY REMEMBERING ANYTHING. The scope is derived from
 * `merged_into_id` at read time and stored nowhere. Clearing the link is all
 * an undo does, and the history stops being visible from the former survivor
 * in the same instant.
 *
 * NOT A QUERY PER ROW AND NOT A SECOND ROUND TRIP. `chartScope` is a relation
 * filter that the planner resolves as a join; `chartScopeSelect` travels
 * inside the SAME statement as the row it hangs off (`relationJoins` is on,
 * see the header of `schema.prisma`). Both are answered by the PARTIAL index
 * `patient_absorbed_charts` (`WHERE merged_into_id IS NOT NULL`), which P4
 * created exactly «para recorrer el enlace hacia atrás».
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * AND IT IS NOT ENOUGH TO WRITE IT — see `patient-chart-scope.spec.ts`
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * A shared resolution a new module can ignore is option A with extra steps.
 * The spec beside this file walks the REAL source and fails when a history
 * table is read by a bare patient id, the same way `route-authorisation.spec`
 * walks the routes NestJS actually registered. Reading history without coming
 * through here breaks the build.
 */

/**
 * The Prisma relation filter, for any model that has a `patient` relation.
 *
 * Typed through `Prisma.PatientWhereInput` and not as the literal it happens
 * to be: Prisma models a required relation as an XOR between «la fila» and «un
 * filtro sobre la fila», and a hand-written literal lands in neither branch.
 */
export interface ChartScopeFilter {
  patient: Prisma.PatientWhereInput;
}

/**
 * The chart and its absorbed charts, as a `where` fragment.
 *
 * ```ts
 * this.prisma.patientPriorityGroup.findMany({ where: chartScope(chartId) })
 * ```
 *
 * THROUGH THE RELATION AND NOT THROUGH A LIST OF IDS: resolving the ids first
 * would be a second round trip on every read, and a stale list between the two
 * would be a merge or an undo that lands in the gap.
 */
export function chartScope(chartId: string): ChartScopeFilter {
  return { patient: { OR: [{ id: chartId }, { mergedIntoId: chartId }] } };
}

/**
 * PR-118 (D-169.2). The PERSON's whole scope, from ANY of her charts: up to
 * the chart that absorbed this one, if any, and down to every chart that one
 * absorbed — this one included.
 *
 * `chartScope` reads DOWN and never UP, which is right for a screen opened on
 * the surviving chart and wrong for an attention that was opened on the
 * duplicate before admissions merged it: the merge does not look at
 * attentions, so that attention is still open, and from it `chartScope` sees
 * only the duplicate. The surviving chart's penicillin allergy is invisible
 * there — and that is where a prescription gets issued.
 *
 * ONE LEVEL UP IS ALL THERE IS: `trg_patient_merge_not_chained` refuses A→B→C
 * (PA-046), so the survivor of an absorbed chart is never itself absorbed. The
 * person is therefore «the survivor and every chart it absorbed», where the
 * survivor is the chart that absorbed this one, or this one.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * TWO STATEMENTS, ON PURPOSE (audit M2, BT-06)
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * This used to be one relation filter with four branches, two of them
 * climbing through `mergedFrom.some`. PostgreSQL cannot turn that `OR` into
 * index conditions: with 300 000 attentions every read walked the WHOLE child
 * table (Hash Join over a Seq Scan, 52,9 ms for 375 rows), from write paths
 * such as issuing a prescription. Resolved first, the same read is a
 * `patient_id IN (…)` on the child's index: 1,8 ms.
 *
 * A merge or an undo landing between the two statements is harmless: the
 * merge re-points nothing (D-031), so the second statement reads what the
 * person's charts held a moment before the merge — the answer a read issued a
 * moment earlier would have given. The rows never move; only the list of
 * charts can be one instant old.
 *
 * Inside a transaction, pass the transaction: the list is then read in it.
 *
 * ⚠️ NOT A REPLACEMENT FOR `chartScope` EVERYWHERE. The prescription reads
 * through it (PR-118), and so does the band of an attention (EN-237), so the
 * doctor sees the list the prescription is checked against; the rest of an
 * attention's history resolves the survivor first (`chartOfRecord` in
 * `encounter`). Whether such an attention should exist at all is D-169.2.
 */
export async function personCharts(
  db: PersonChartsReader,
  chartId: string,
): Promise<PersonCharts> {
  const rows = await db.$queryRaw<{ id: string }[]>`
    WITH survivor AS (
      SELECT COALESCE(
               (SELECT merged_into_id FROM patient WHERE id = ${chartId}::uuid),
               ${chartId}::uuid) AS id
    )
    SELECT chart.id
      FROM patient AS chart, survivor
     WHERE chart.id = survivor.id OR chart.merged_into_id = survivor.id
     ORDER BY chart.merged_into_id NULLS FIRST, chart.id`;
  return rows.map((row) => row.id) as unknown as PersonCharts;
}

/** What `personCharts` needs: the client, or the transaction it runs in. */
export type PersonChartsReader = Pick<Prisma.TransactionClient, '$queryRaw'>;

declare const PERSON_CHARTS: unique symbol;

/**
 * The charts of one person, as `personCharts` resolved them. Branded so a
 * bare chart id cannot be passed where the person is meant.
 */
export type PersonCharts = readonly string[] & {
  readonly [PERSON_CHARTS]: true;
};

/**
 * The person's charts as a `where` fragment, for any model with a
 * `patient_id`. By the column and not by the relation: the planner answers it
 * from the child's own index.
 *
 * ```ts
 * const charts = await personCharts(this.prisma, chartId);
 * this.prisma.patientAllergy.findMany({ where: { ...chartScopeOfSurvivor(charts) } })
 * ```
 *
 * The call stays INSIDE the `where`: `patient-chart-scope.spec.ts` trusts only
 * a `chartScope…` call it can see there.
 */
export function chartScopeOfSurvivor(charts: PersonCharts): {
  patientId: { in: string[] };
} {
  return { patientId: { in: [...charts] } };
}

/**
 * The same scope when reading DOWN from a patient row that is already being
 * selected — one statement, no extra query.
 *
 * ```ts
 * ...chartScopeSelect('priorityGroups', PRIORITY_PERIOD_SELECT)
 * ```
 *
 * yields the chart's own rows AND the same selection on every chart it
 * absorbed. `chartScopeRows` puts the two halves back together, so no caller
 * writes that union by hand — a union written by hand is a union somebody
 * forgets on the second call site.
 */
export function chartScopeSelect<K extends string, S>(
  relation: K,
  select: S,
): Record<K, S> & { mergedFrom: { select: Record<K, S> } } {
  const own = { [relation]: select } as Record<K, S>;
  return { ...own, mergedFrom: { select: { ...own } } };
}

/** A row selected with `chartScopeSelect`, from the reader's side. */
export type ChartScopeRow<K extends string, R> = Record<K, readonly R[]> & {
  mergedFrom: readonly Record<K, readonly R[]>[];
};

/**
 * The chart's own rows followed by the absorbed charts', in one list.
 *
 * OWN FIRST on purpose: when a caller keeps only the newest of something, the
 * live chart is the one whose row should win a tie.
 */
export function chartScopeRows<K extends string, R>(
  row: ChartScopeRow<K, R>,
  relation: K,
): readonly R[] {
  return [
    ...row[relation],
    ...row.mergedFrom.flatMap((absorbed) => absorbed[relation]),
  ];
}

/**
 * The same scope for a raw statement: `WHERE patient_id IN ${chartScopeIds(id)}`.
 *
 * Raw SQL is how this project answers anything the ORM cannot express in one
 * pass — the register search, the eight counters of PA-049 — and the RDACAA
 * report will be more of it. Without this fragment the first such report would
 * either re-derive the predicate or quietly skip the absorbed chart.
 */
export function chartScopeIds(chartId: string): Prisma.Sql {
  return Prisma.sql`(
    SELECT chart.id
      FROM patient AS chart
     WHERE chart.id = ${chartId}::uuid
        OR chart.merged_into_id = ${chartId}::uuid
  )`;
}
