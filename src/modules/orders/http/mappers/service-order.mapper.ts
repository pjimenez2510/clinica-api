import type { ServiceOrderView } from '../../domain/service-order.repository';
import type { ServiceOrderResponse } from '../../dto/service-order.dto';

/** Instants leave as ISO 8601; the client renders them in Ecuadorian time. */
export function toOrderResponse(order: ServiceOrderView): ServiceOrderResponse {
  return {
    id: order.id,
    encounterId: order.encounterId,
    siteId: order.siteId,
    patientId: order.patientId,
    orderedById: order.orderedById,
    revision: order.revision,
    number: order.number,
    status: order.status,
    discardedAt: order.discardedAt?.toISOString() ?? null,
    category: order.category,
    priority: order.priority,
    clinicalNoteText: order.clinicalNoteText,
    patientSex: order.patientSex,
    pendingItems: order.pendingItems,
    requestedAt: order.requestedAt.toISOString(),
    items: order.items.map((item) => ({
      id: item.id,
      testCode: item.testCode,
      testDisplay: item.testDisplay,
      conceptId: item.conceptId,
      status: item.status,
      completedAt: item.completedAt?.toISOString() ?? null,
      createdAt: item.createdAt.toISOString(),
      hasResults: item.hasResults,
    })),
  };
}
