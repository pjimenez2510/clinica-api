import {
  applyDecorators,
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
  SetMetadata,
  UseInterceptors,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { type Observable, tap } from 'rxjs';
import { z } from 'zod';

import {
  liveEventSchema,
  type LiveEvent,
  type SiteLiveEventKind,
} from './live-event';
import { LiveEventBus } from './live-event-bus';

/**
 * What a clinical write changed: an attention —or something that hangs from
 * one: a receta, an order, a certificate— or a person's chart.
 */
export type ClinicalSubject =
  | 'encounter'
  | 'prescription'
  | 'order'
  /** A diagnostic report: the one a correction replaces (ORD-050). */
  | 'report'
  | 'certificate'
  | 'patient';

/** Which subject, and the route parameter that names it. */
export interface ClinicalChangeTarget {
  subject: ClinicalSubject;
  param: string;
}

/**
 * EN-336. One site where a change is shown today, and the attentions of it
 * the change is about —the open attention screens that must read again—.
 * Empty where the person only has an appointment today, or for something that
 * hangs from no attention.
 */
export interface ClinicalChangePlace {
  siteId: string;
  encounterIds: string[];
}

/**
 * EN-285, EN-286, EN-336. Where a change of this subject is shown today. An
 * abstract class so it doubles as its own injection token; the database
 * answers it (`PrismaClinicalChangeSites`).
 */
export abstract class ClinicalChangeSites {
  /**
   * The site of the attention (or of the attention the receta, order or
   * certificate belongs to), with that attention; for a chart, those where
   * the person has an attention still open or on hold —with those
   * attentions— or an appointment today (EN-286). Empty when the subject
   * does not exist.
   */
  abstract placesOf(
    subject: ClinicalSubject,
    id: string,
  ): Promise<ClinicalChangePlace[]>;
}

export const ANNOUNCES_CLINICAL_CHANGE_KEY = 'live:announces-clinical-change';

/**
 * EN-285, EN-286 (D-187). «A write through this route changed what the open
 * attention shows»: after the handler answers successfully, find the site of
 * the subject the route names and publish `encounter` there —and `agenda`
 * too for a chart, which the boards show—.
 *
 * THE SIBLING OF `@AnnouncesChange`, for the routes whose site is NOT in the
 * URL: the attention, the receta, the chart. The site is read from the
 * database after the write, never from the body.
 *
 * ON THE CLASS IT COVERS EVERY WRITE; on a handler it REPLACES the class's
 * target, and `null` silences that handler (the note's draft, saved every
 * second and a half).
 */
export const AnnouncesClinicalChange = (
  subject: ClinicalSubject | null,
  param = 'id',
): ClassDecorator & MethodDecorator =>
  applyDecorators(
    SetMetadata(
      ANNOUNCES_CLINICAL_CHANGE_KEY,
      subject ? ({ subject, param } satisfies ClinicalChangeTarget) : null,
    ),
    UseInterceptors(AnnounceClinicalChangeInterceptor),
  );

/** What each subject says. A chart is also on the boards (EN-286). */
const KINDS: Record<ClinicalSubject, SiteLiveEventKind[]> = {
  encounter: ['encounter'],
  prescription: ['encounter'],
  order: ['encounter'],
  report: ['encounter'],
  certificate: ['encounter'],
  patient: ['encounter', 'agenda'],
};

/**
 * EN-307 (D-300, D-308). The response of a write that announces says so, with
 * the kinds it will publish: the screen that wrote it then knows the next
 * `encounter` of its site is its own echo, and does not read again what it
 * just saved and read. Only the kinds —no site, no id—: the sites are looked
 * up after answering (AU-058), and the channel itself stays `{ kind, siteId }`
 * and an opaque reference (AU-055, AU-097). Exposed by CORS in `bootstrap.ts`.
 */
export const LIVE_ANNOUNCES_HEADER = 'X-Live-Announces';

/** See `ANNOUNCING` in `announces-change.ts`: class AND handler, said once. */
const ANNOUNCING = Symbol('live:announcing-clinical');

const WRITES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const uuid = z.uuid();

@Injectable()
export class AnnounceClinicalChangeInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly bus: LiveEventBus,
    private readonly sites: ClinicalChangeSites,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const target = this.reflector.getAllAndOverride<
      ClinicalChangeTarget | null | undefined
    >(ANNOUNCES_CLINICAL_CHANGE_KEY, [context.getHandler(), context.getClass()]); // prettier-ignore
    const request = context.switchToHttp().getRequest<{
      method?: string;
      params?: Record<string, string | undefined>;
      [ANNOUNCING]?: true;
    }>();
    if (request[ANNOUNCING]) return next.handle();
    request[ANNOUNCING] = true;
    if (!target || !WRITES.has(request.method ?? '')) return next.handle();
    const id = request.params?.[target.param];
    if (!uuid.safeParse(id).success) return next.handle();

    // `tap` on the value: the write committed. The lookup is NOT awaited by
    // the response —announcing is a convenience over the truth in the
    // database (AU-058)— and it never throws.
    const response = context.switchToHttp().getResponse<{
      setHeader(name: string, value: string): void;
      once(event: 'close', listener: () => void): unknown;
    }>();
    return next.handle().pipe(
      tap(() => {
        // Set while the value passes, before the body is written.
        response.setHeader(LIVE_ANNOUNCES_HEADER, KINDS[target.subject].join(', ')); // prettier-ignore
        // EN-308 (revisión C1). Published once the response is out, not when
        // the value passes: another interceptor may hold the response back,
        // and an echo that overtook the response announcing it found the
        // screen with nothing to pair it
        // with —it read again, and the next event of another computer was
        // taken for the echo—. `close` also fires when the client went away:
        // the write committed all the same, and other screens must hear it.
        response.once('close', () => {
          void this.announce(target.subject, id!);
        });
      }),
    );
  }

  private async announce(subject: ClinicalSubject, id: string): Promise<void> {
    let places: ClinicalChangePlace[];
    try {
      places = await this.sites.placesOf(subject, id);
    } catch {
      // Losing the event leaves the screen as it was: it reads again on focus.
      return;
    }
    for (const { siteId, encounterIds } of places) {
      for (const kind of KINDS[subject]) {
        // EN-336. `encounter` once per attention it is about, so each open
        // attention reads only its own; once without one where there is
        // none (the bell and the orders queue still hear it). The rest, once
        // per site.
        const about = kind === 'encounter' && encounterIds.length > 0;
        for (const encounterId of about ? encounterIds : [undefined]) {
          // The same validation as on the way in from Redis (AU-055).
          const event = liveEventSchema.safeParse({
            kind,
            siteId,
            encounterId,
          });
          if (event.success) this.bus.publish(event.data as LiveEvent);
        }
      }
    }
  }
}
