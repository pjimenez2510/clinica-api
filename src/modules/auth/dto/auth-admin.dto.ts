import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

// AU-022: las cuentas desactivadas viajan solo si se piden EXPLÍCITAMENTE.
import { explicitFlag } from '../../../shared/http/query-flag';

import { Cedula } from '../../../shared/domain/value-objects/cedula.vo';

/**
 * The administration contract, requests and responses (A2).
 *
 * Kept apart from `auth.dto.ts`, which is the session half: the two share the
 * `app_user` table and nothing else, and a single file would make it hard to
 * see that nothing in the administration screens can reach a password field.
 *
 * Responses are schemas too, not bare interfaces: `clinica-web` generates its
 * types from the OpenAPI document, and a response Swagger cannot see arrives
 * on the other side typed as `never`. Wording follows ADR-005.
 */

// --- Accounts (AU-020..AU-025) ---------------------------------------------

/** A first or last name; `what` names the field in the Spanish messages. */
const nameSchema = (what: string) =>
  z
    .string({ error: `Indique el ${what}` })
    .trim()
    .min(2, `El ${what} debe tener al menos 2 caracteres`)
    .max(120, `El ${what} no puede superar 120 caracteres`);

/**
 * AU-020. THE CHECK DIGIT IS CHECKED HERE, with the same `Cedula` value object
 * `staff` and the patient register use, so the three cannot disagree about
 * what a valid document is.
 *
 * ⚠️ THIS USED TO BE `z.string().trim().max(10)` and a comment claiming the
 * `Cedula` value object and the database's `is_valid_cedula()` covered it.
 * BOTH CLAIMS WERE FALSE: `is_valid_cedula()` was attached to
 * `patient_identifier` and to nothing else, and nothing under `modules/auth/`
 * ever imported `Cedula`. `PATCH /auth/users/:id {"cedula":"abc"}` answered
 * 2xx, and this column is what `staff` serves and what RDACAA demands on every
 * row (REQ-021), so the typo would have surfaced months later as a report the
 * Ministry rejects. The base now carries `app_user_cedula_valid` as well; this
 * boundary is what turns its refusal into a message pointing at a field.
 *
 * An empty string is how a browser form sends a cleared field; it is read as
 * «sin cédula» and stored NULL. Most accounts have none — reception and
 * billing staff are not practitioners.
 */
const cedulaSchema = z
  .string({ error: 'Indique la cédula' })
  .trim()
  .refine((value) => value === '' || Cedula.isValid(value), {
    message: 'La cédula no es válida: revise los diez dígitos',
  })
  .transform((value) => (value === '' ? null : value));

export const listAccountsQuerySchema = z.object({
  includeInactive: explicitFlag,
  /** Name or email. Never the cedula: that confirms a person, it does not browse. */
  search: z.string().trim().max(120).optional(),
});
/** Query of GET /auth/users. */
export class ListAccountsQueryDto extends createZodDto(
  listAccountsQuerySchema,
) {}

export const createAccountSchema = z.object({
  email: z
    .email('Indique un correo institucional válido')
    .max(255, 'El correo no puede superar 255 caracteres'),
  firstName: nameSchema('nombre'),
  lastName: nameSchema('apellido'),
  cedula: cedulaSchema.nullish(),
});
/** Body of POST /auth/users. No password field: AU-021 forbids an administrator choosing one. */
export class CreateAccountDto extends createZodDto(createAccountSchema) {}

/**
 * AU-050. The EMAIL is correctable: the audit trail keys on the user id, not
 * on the address, so correcting a mistyped address rewrites nothing about who
 * did what — and the first-credential invitation that went to the wrong inbox
 * is annulled and sent again (AU-027). Its previous value is kept by the trail
 * (AU-052).
 *
 * Still absent on purpose:
 *   - any password field: AU-021 forbids an administrator choosing somebody
 *     else's password, which is how the requirement is enforced rather than
 *     remembered;
 *   - `active`: AU-022 and AU-023 make activation its own endpoint, because
 *     deactivating has a second half — killing the open sessions — that a
 *     generic PATCH would invite somebody to forget.
 */
export const updateAccountSchema = z
  .object({
    email: z
      .email('Indique un correo institucional válido')
      .max(255, 'El correo no puede superar 255 caracteres')
      .optional(),
    firstName: nameSchema('nombre').optional(),
    lastName: nameSchema('apellido').optional(),
    cedula: cedulaSchema.nullish(),
  })
  .refine((value) => Object.values(value).some((v) => v !== undefined), {
    message: 'Indique al menos un cambio',
  });
/** Body of PATCH /auth/users/:id; an empty body is refused. */
export class UpdateAccountDto extends createZodDto(updateAccountSchema) {}

export const accountSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  cedula: z.string().nullable(),
  /** AU-022: `false` means the account cannot sign in and has no sessions. */
  active: z.boolean(),
  /** AU-005: whether the second factor is confirmed. Never its secret. */
  mfaEnabled: z.boolean(),
  /**
   * AU-021: the account exists and cannot sign in yet, because no credential
   * has been delivered. **D-013 has not been answered**, so nothing in this
   * API delivers one: the screen must show this and tell the administrator the
   * account is not usable yet.
   */
  credentialPending: z.boolean(),
  /**
   * AU-050. Only on the answer to an email correction: whether the new
   * invitation left for the corrected address (AU-029).
   */
  invitationSent: z.boolean().optional(),
});
/**
 * ═══════════════════════════════════════════════════════════════════════════
 * `UserAccountDto` Y NO `AccountDto`, PORQUE «CUENTA» SIGNIFICA DOS COSAS
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Una CUENTA DE USUARIO es quien entra al sistema. Una CUENTA DEL PACIENTE
 * —`billing/dto/billing.dto.ts`— es lo que se le cobra. Las dos se llamaban
 * `AccountDto`, y el nombre de una clase ES el nombre del esquema en el
 * documento OpenAPI: la segunda sobrescribía a la primera, así que
 * `GET /api/v1/auth/users/{id}` quedaba publicado devolviendo `payerId` y
 * `priceListId`. La interfaz, que genera sus tipos de ese documento, dejó de
 * compilar entera — y lo habría hecho igual un cliente ajeno, sin aviso.
 *
 * El prefijo no es decoración: es lo único que impide que el choque vuelva.
 */
export class UserAccountDto extends createZodDto(accountSchema) {}

/**
 * What creating an account answers, and what re-sending its invitation
 * answers (AU-021, AU-027, AU-029).
 *
 * `invitationSent` IS NOT A COURTESY FIELD. D-013 chose delivery by e-mail,
 * which means creating an account now depends on a mail server the clinic may
 * not have configured or that may be down — and AU-029 says the account is
 * created regardless. Without this flag the screen would show a green «cuenta
 * creada» over a person who will never receive anything, and the two would
 * only find out on Monday when she cannot open the agenda.
 *
 * `false` is therefore a NORMAL answer to a 201, not an error dressed as one:
 * the account exists, has an id, can be given roles, and its invitation can be
 * sent again from the same screen.
 */
export const invitationOutcomeSchema = z.object({
  /** `false` = the account exists and the message did not leave. */
  invitationSent: z.boolean(),
  /** When the link stops working, so the screen can say the date (72 h). */
  invitationExpiresAt: z.iso.datetime(),
});
/** Response of POST /auth/users/:id/invitation, the re-send. */
export class InvitationOutcomeDto extends createZodDto(
  invitationOutcomeSchema,
) {}

/** The account, plus what happened to its invitation. */
export const createdAccountSchema = accountSchema.extend(
  invitationOutcomeSchema.shape,
);
/** Response of POST /auth/users. */
export class CreatedAccountDto extends createZodDto(createdAccountSchema) {}

// --- Grants (AU-032) --------------------------------------------------------

export const grantSchema = z.object({
  roleId: z.uuid(),
  roleCode: z.string(),
  roleName: z.string(),
  /** `null` = todas las sedes. */
  siteId: z.uuid().nullable(),
  /**
   * AU-083 (D-380 §3). El nombre de la sede, aunque quien lee la cuenta no lea
   * esa sede. `null` con `siteId: null`.
   */
  siteName: z.string().nullable(),
});
/** One grant; no route returns it on its own, it travels inside `GrantListDto`. */
export class GrantDto extends createZodDto(grantSchema) {}

export const grantListSchema = z.object({
  items: z.array(grantSchema).readonly(),
});
/** Response of reading an account's roles. */
export class GrantListDto extends createZodDto(grantListSchema) {}

export const replacedGrantsSchema = grantListSchema.extend({
  /**
   * AU-078 (D-378 §1). `true` when this change took away the account's last
   * live grant and deactivated it in the same gesture: the screen says so.
   */
  accountDeactivated: z.boolean(),
});
/** Response of replacing an account's roles. */
export class ReplacedGrantsDto extends createZodDto(replacedGrantsSchema) {}

export const accountListSchema = z.object({
  /**
   * AU-047. Each row carries its live grants, so the table names each person's
   * roles without one request per row. Only here: the account's own page reads
   * them from `/users/:id/roles`, where they are granted and revoked.
   */
  items: z
    .array(
      accountSchema.extend({
        grants: z.array(grantSchema).readonly(),
        /**
         * AU-081 (D-378 §5). Whether whoever asks may edit this account's
         * name and cedula: `user:manage` at the sites of its grants AND where
         * its practitioner file attends. A yes or no and not those sites, so
         * the list does not tell one site where somebody works at another.
         */
        identityEditable: z.boolean(),
        /**
         * AU-082, AU-084 (D-380 §1, D-381 §1). `identityEditable` also says
         * whether the caller may deactivate it, reactivate it and re-send its
         * invitation; this one, whether it
         * may reset its second factor (`user:reset-mfa`), at the same sites.
         */
        mfaResettable: z.boolean(),
      }),
    )
    .readonly(),
});
/** Response of GET /auth/users. */
export class UserAccountListDto extends createZodDto(accountListSchema) {}

/**
 * AU-032. The whole set, not a delta: the screen sends the checkbox state, and
 * a set makes «lo que esta persona tiene» one fact instead of the outcome of a
 * sequence somebody could interrupt halfway.
 *
 * An EMPTY list is legitimate and means «esta persona no tiene ningún rol» —
 * an account that exists and can do nothing, which is what a suspension
 * without deactivation looks like.
 */
export const replaceGrantsSchema = z.object({
  grants: z
    .array(
      z.object({
        roleId: z.uuid('Seleccione un rol de la lista'),
        /** Absent or null = every site, including sites opened later. */
        siteId: z.uuid('Seleccione una sede de la lista').nullish(),
      }),
    )
    .max(50, 'Demasiados roles para una sola cuenta'),
});
/** Body of PUT /auth/users/:id/roles. */
export class ReplaceGrantsDto extends createZodDto(replaceGrantsSchema) {}

/** Body of POST /auth/users/:id/roles/attendance-impact: the set it WOULD be. */
export class AttendanceImpactQueryDto extends createZodDto(
  replaceGrantsSchema,
) {}

/**
 * AU-068. The sites where the person attends that the proposed set takes
 * away, with their appointments still to happen there. Empty: nothing lost.
 */
export const attendanceImpactSchema = z.object({
  items: z
    .array(
      z.object({
        siteId: z.uuid(),
        siteName: z.string(),
        futureAppointments: z.number().int(),
        /** Checked in or being attended there now (D-367 review). */
        inClinicNow: z.number().int(),
      }),
    )
    .readonly(),
});
/** Response of POST /auth/users/:id/roles/attendance-impact. */
export class AttendanceImpactDto extends createZodDto(attendanceImpactSchema) {}
export type AttendanceImpactResponse = z.infer<typeof attendanceImpactSchema>;

// --- Roles (AU-030..AU-034) -------------------------------------------------

/**
 * AU-030, mirrored from the CHECK `role_code_shape`. A role code is an
 * identifier, not a label: it appears in seeds, in logs and in support
 * conversations, and a lowercase or spaced code makes those unsearchable.
 */
const roleCodeSchema = z
  .string({ error: 'Indique el código del rol' })
  .trim()
  .regex(
    /^[A-Z][A-Z0-9_]{2,47}$/,
    'El código va en mayúsculas, sin espacios ni tildes, y tiene entre 3 y 48 caracteres. Por ejemplo: AUDITOR_EXTERNO',
  );

const roleNameSchema = z
  .string({ error: 'Indique el nombre del rol' })
  .trim()
  .min(2, 'El nombre debe tener al menos 2 caracteres')
  .max(120, 'El nombre no puede superar 120 caracteres');

const roleDescriptionSchema = z
  .string()
  .trim()
  .max(500, 'La descripción no puede superar 500 caracteres');

export const listRolesQuerySchema = z.object({
  includeInactive: explicitFlag,
});
/** Query of GET /auth/roles. */
export class ListRolesQueryDto extends createZodDto(listRolesQuerySchema) {}

export const createRoleSchema = z.object({
  code: roleCodeSchema,
  name: roleNameSchema,
  description: roleDescriptionSchema.nullish(),
});
/** Body of POST /auth/roles. No `isSystem`: a role created here is the clinic's, and a system one could never be deleted (AU-031). */
export class CreateRoleDto extends createZodDto(createRoleSchema) {}

/**
 * AU-051. The CODE of a clinic role is correctable: grants and permissions
 * point at the role by id, so the code is a label. A system role's code still
 * never changes — the service refuses it with `SYSTEM_ROLE_PROTECTED`, and
 * `trg_role_protect_system` refuses it anyway.
 *
 * `isSystem` stays absent: it says who OWNS the role — the product or the
 * clinic — and letting the application set it would make a role undeletable by
 * the very person who created it by mistake (AU-031).
 */
export const updateRoleSchema = z
  .object({
    code: roleCodeSchema.optional(),
    name: roleNameSchema.optional(),
    description: roleDescriptionSchema.nullish(),
    /** AU-031: deactivating is what is offered instead of deleting. */
    active: z.boolean({ error: 'Indique si el rol está activo' }).optional(),
  })
  .refine((value) => Object.values(value).some((v) => v !== undefined), {
    message: 'Indique al menos un cambio',
  });
/** Body of PATCH /auth/roles/:id; an empty body is refused. */
export class UpdateRoleDto extends createZodDto(updateRoleSchema) {}

export const roleSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  /** AU-031: ships with the product. Editable, never deletable. */
  isSystem: z.boolean(),
  active: z.boolean(),
  /** How many accounts hold it right now. Zero is what makes it deletable. */
  liveGrants: z.number().int(),
});
/** Response of creating and updating a role. */
export class RoleDto extends createZodDto(roleSchema) {}

export const roleListSchema = z.object({
  items: z.array(roleSchema).readonly(),
});
/** Response of GET /auth/roles. */
export class RoleListDto extends createZodDto(roleListSchema) {}

/**
 * AU-033. A plain string, and NOT `z.enum(PERMISSIONS)` — which is what this
 * was first, and it was wrong.
 *
 * With the enum, an unknown code is rejected by Zod as a generic schema
 * failure and the client receives `VALIDATION_FAILED`. The SPEC fixes
 * `UNKNOWN_PERMISSION` for exactly this case, and it fixes it because the two
 * mean different things to the screen: one is «este cuerpo está mal formado»,
 * the other is «ese permiso no existe en el sistema, actualiza la pantalla».
 * The service owns the check against the catalogue and names the offending
 * codes in the response.
 *
 * The closed list still reaches `clinica-web`: `GET /auth/permissions` is the
 * catalogue, and it is what the screen builds its checkboxes from.
 */
const permissionCodeSchema = z
  .string({ error: 'Indique el código del permiso' })
  .trim()
  .max(64);

export const replacePermissionsSchema = z.object({
  /**
   * The whole set, not a delta. An EMPTY list means «este rol no concede
   * nada», which is a real state: a role kept for its name while the clinic
   * decides what it should carry.
   */
  permissions: z.array(permissionCodeSchema).max(100),
});
/** Body of PUT /auth/roles/:id/permissions. */
export class ReplacePermissionsDto extends createZodDto(
  replacePermissionsSchema,
) {}

/**
 * AU-075. Body of POST /auth/roles/:id/attendance-impact: the state the role
 * WOULD have. Whatever is left out stays as it is; the permissions, as in the
 * `PUT`, are the whole set.
 */
export const roleAttendanceImpactQuerySchema = z
  .object({
    active: z
      .boolean({ error: 'Indique si el rol quedaría activo' })
      .optional(),
    permissions: z.array(permissionCodeSchema).max(100).optional(),
  })
  .refine(
    (value) => value.active !== undefined || value.permissions !== undefined,
    { message: 'Indique el estado o los permisos propuestos' },
  );
export class RoleAttendanceImpactQueryDto extends createZodDto(
  roleAttendanceImpactQuerySchema,
) {}

/**
 * AU-075. Per site, how many practitioners would stop being able to attend
 * and their pending appointments there; and the totals. Counts only: no
 * patient, no name.
 */
export const roleAttendanceImpactSchema = z.object({
  practitioners: z.number().int(),
  futureAppointments: z.number().int(),
  inClinicNow: z.number().int(),
  bySite: z
    .array(
      z.object({
        siteId: z.uuid(),
        siteName: z.string(),
        practitioners: z.number().int(),
        futureAppointments: z.number().int(),
        inClinicNow: z.number().int(),
      }),
    )
    .readonly(),
});
export class RoleAttendanceImpactDto extends createZodDto(
  roleAttendanceImpactSchema,
) {}
export type RoleAttendanceImpactResponse = z.infer<typeof roleAttendanceImpactSchema>; // prettier-ignore

export const rolePermissionsSchema = z.object({
  roleId: z.uuid(),
  permissions: z.array(z.string()).readonly(),
  /**
   * AU-034. Present and empty when there is nothing to say; never a refusal.
   *
   * The operation ALREADY SUCCEEDED when this travels. A small clinic where
   * the owner is also the doctor is a real situation, and refusing it outright
   * pushes them to share one account — which is strictly worse for the trail,
   * because then nothing can be attributed to anybody.
   */
  warnings: z.array(z.string()).readonly(),
});
/** Response of reading and replacing a role's permissions. */
export class RolePermissionsDto extends createZodDto(rolePermissionsSchema) {}

export const permissionSchema = z.object({
  code: z.string(),
  /** Grouping for the screen: patient, agenda, record, billing, admin. */
  resource: z.string(),
  /** AU-033: what it allows, in Spanish, for whoever is granting it. */
  description: z.string(),
});
/** One catalogue entry; no route returns it on its own, it travels inside `PermissionListDto`. */
export class PermissionDto extends createZodDto(permissionSchema) {}

export const permissionListSchema = z.object({
  items: z.array(permissionSchema).readonly(),
});
/** Response of GET /auth/permissions, the catalogue the screen builds its checkboxes from. */
export class PermissionListDto extends createZodDto(permissionListSchema) {}

/** Response types inferred from the published schemas; see agenda.dto.ts. */
export type AccountResponse = z.infer<typeof accountSchema>;
export type AccountListResponse = z.infer<typeof accountListSchema>;
export type CreatedAccountResponse = z.infer<typeof createdAccountSchema>;
export type InvitationOutcomeResponse = z.infer<typeof invitationOutcomeSchema>;
export type GrantListResponse = z.infer<typeof grantListSchema>;
export type ReplacedGrantsResponse = z.infer<typeof replacedGrantsSchema>;
export type RoleResponse = z.infer<typeof roleSchema>;
export type RoleListResponse = z.infer<typeof roleListSchema>;
export type RolePermissionsResponse = z.infer<typeof rolePermissionsSchema>;
export type PermissionListResponse = z.infer<typeof permissionListSchema>;
