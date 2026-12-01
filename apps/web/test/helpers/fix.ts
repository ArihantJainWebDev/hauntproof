import { vi } from "vitest";
import type { FixEvent, FixRequest, FixService } from "../../src/services/types";
/** A scriptable FixService: each start is recorded, and tests push its events through `emit`. */
export function controllableFix(overrides: Partial<FixService> = {}) {
  const starts: Array<{ request: FixRequest; emit: (event: FixEvent) => void; cancel: ReturnType<typeof vi.fn> }> = [];
  const service: FixService = {
    available: true,
    isMock: false,
    start(request, onEvent) {
      const cancel = vi.fn();
      starts.push({ request, emit: onEvent, cancel });
      return { cancel };
    },
    ...overrides,
  };
  return { service, starts };
}
/** A FixService that answers every start with the same scripted events, synchronously. */
export function scriptedFix(events: (request: FixRequest) => FixEvent[]): FixService {
  return {
    available: true,
    isMock: false,
    start(request, onEvent) {
      queueMicrotask(() => events(request).forEach(onEvent));
      return { cancel() {} };
    },
  };
}
