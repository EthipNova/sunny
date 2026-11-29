/**
 * Pure state helpers for the Waiter PIN verification modal in WaiterForm.
 * Ensures zero credential retention across close, success, or failure,
 * single request-id generation per submission attempt, and strict in-flight locks.
 */

export interface PinModalState {
  open: boolean;
  pin: string;
  error: string | null;
  submitting: boolean;
  clientRequestId: string | null;
}

export function createInitialPinModalState(): PinModalState {
  return {
    open: false,
    pin: "",
    error: null,
    submitting: false,
    clientRequestId: null,
  };
}

export function openPinModalState(
  generateId: () => string = () => crypto.randomUUID()
): PinModalState {
  return {
    open: true,
    pin: "",
    error: null,
    submitting: false,
    clientRequestId: generateId(),
  };
}

export function closePinModalState(current: PinModalState): PinModalState {
  if (current.submitting) {
    return current;
  }
  return {
    open: false,
    pin: "",
    error: null,
    submitting: false,
    clientRequestId: null,
  };
}

export function beginPinSubmitState(
  current: PinModalState,
  generateId: () => string = () => crypto.randomUUID()
): { nextState: PinModalState; pinToSend: string; requestId: string } | { validationError: string } {
  if (current.submitting) {
    return { validationError: "Submission already in progress." };
  }

  const trimmedPin = current.pin.trim();
  if (!/^[0-9]{6,12}$/.test(trimmedPin)) {
    return {
      validationError: "Please enter a valid numeric PIN (6 to 12 digits).",
    };
  }

  const requestId = current.clientRequestId || generateId();

  return {
    nextState: {
      ...current,
      pin: "", // Immediately clear sensitive input from state on submission dispatch
      error: null,
      submitting: true,
      clientRequestId: requestId,
    },
    pinToSend: trimmedPin,
    requestId,
  };
}

export function finishPinSubmitSuccess(current: PinModalState): PinModalState {
  return {
    ...current,
    open: false,
    pin: "",
    error: null,
    submitting: false,
    clientRequestId: null,
  };
}

export function finishPinSubmitFailure(
  current: PinModalState,
  errorMessage: string,
  isConflict: boolean = false,
  generateId: () => string = () => crypto.randomUUID()
): PinModalState {
  return {
    ...current,
    pin: "",
    error: errorMessage,
    submitting: false,
    clientRequestId: isConflict ? generateId() : current.clientRequestId,
  };
}
