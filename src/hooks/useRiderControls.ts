import { useCallback, useEffect, useRef, useState } from 'react';

export interface RiderInputState {
  throttleUpHeld: boolean;
  fastTwistHeld: boolean;
  brakeHeld: boolean;
  clutchPulledHeld: boolean;
  clutchDumpHeld: boolean;
  starterHeld: boolean;
  lockedThrottle: number; // 0..1 (0 = unlocked / return-spring active)
}

export interface RiderControlHandlers {
  onUpshift?: () => void;
  onDownshift?: () => void;
  onNeutral?: () => void;
  onKillswitch?: () => void;
  onFirstInteraction?: () => void;
  getCurrentThrottle?: () => number;
}

export interface UseRiderControlsResult {
  stateRef: React.MutableRefObject<RiderInputState>;
  lockedThrottleUi: number;
  clutchPulledUi: boolean;
  brakeHeldUi: boolean;
  starterHeldUi: boolean;
  throttleUpHeldUi: boolean;
  toggleLockThrottle: (currentThrottle?: number) => void;
  clearThrottleLock: () => void;
  setThrottleUpHold: (held: boolean) => void;
  setClutchPulledHold: (held: boolean) => void;
  setBrakeHold: (held: boolean) => void;
  setStarterHold: (held: boolean) => void;
  setClutchDumpHold: (held: boolean) => void;
  triggerKillswitch: () => void;
  triggerUpshift: () => void;
  triggerDownshift: () => void;
  triggerNeutral: () => void;
  syncUiFromRef: () => void;
}

export function useRiderControls(
  handlers: RiderControlHandlers,
): UseRiderControlsResult {
  const handlersRef = useRef<RiderControlHandlers>(handlers);
  useEffect(() => {
    handlersRef.current = handlers;
  }, [handlers]);

  const stateRef = useRef<RiderInputState>({
    throttleUpHeld: false,
    fastTwistHeld: false,
    brakeHeld: false,
    clutchPulledHeld: false,
    clutchDumpHeld: false,
    starterHeld: false,
    lockedThrottle: 0,
  });

  const [lockedThrottleUi, setLockedThrottleUi] = useState<number>(0);
  const [clutchPulledUi, setClutchPulledUi] = useState<boolean>(false);
  const [brakeHeldUi, setBrakeHeldUi] = useState<boolean>(false);
  const [starterHeldUi, setStarterHeldUi] = useState<boolean>(false);
  const [throttleUpHeldUi, setThrottleUpHeldUi] = useState<boolean>(false);

  const syncUiFromRef = useCallback(() => {
    const s = stateRef.current;
    setLockedThrottleUi(s.lockedThrottle);
    setClutchPulledUi(s.clutchPulledHeld);
    setBrakeHeldUi(s.brakeHeld);
    setStarterHeldUi(s.starterHeld);
    setThrottleUpHeldUi(s.throttleUpHeld);
  }, []);

  const clearThrottleLock = useCallback(() => {
    if (stateRef.current.lockedThrottle !== 0) {
      stateRef.current.lockedThrottle = 0;
      setLockedThrottleUi(0);
    }
  }, []);

  const toggleLockThrottle = useCallback((explicitThrottle?: number) => {
    handlersRef.current.onFirstInteraction?.();
    const s = stateRef.current;
    if (s.lockedThrottle > 0.01) {
      s.lockedThrottle = 0;
      setLockedThrottleUi(0);
    } else {
      const liveThrottle =
        explicitThrottle ?? handlersRef.current.getCurrentThrottle?.() ?? 0;
      if (liveThrottle <= 0.02) {
        // Nothing to lock when throttle is closed
        s.lockedThrottle = 0;
        setLockedThrottleUi(0);
        return;
      }
      const clamped = Math.max(0.02, Math.min(1, liveThrottle));
      s.lockedThrottle = clamped;
      setLockedThrottleUi(clamped);
    }
  }, []);

  const setThrottleUpHold = useCallback((held: boolean) => {
    if (held) {
      handlersRef.current.onFirstInteraction?.();
    }
    stateRef.current.throttleUpHeld = held;
    setThrottleUpHeldUi(held);
  }, []);

  const setClutchPulledHold = useCallback((held: boolean) => {
    if (held) {
      handlersRef.current.onFirstInteraction?.();
    }
    stateRef.current.clutchPulledHeld = held;
    setClutchPulledUi(held);
  }, []);

  const setBrakeHold = useCallback((held: boolean) => {
    if (held) {
      handlersRef.current.onFirstInteraction?.();
      if (stateRef.current.lockedThrottle !== 0) {
        stateRef.current.lockedThrottle = 0;
        setLockedThrottleUi(0);
      }
    }
    stateRef.current.brakeHeld = held;
    setBrakeHeldUi(held);
  }, []);

  const setStarterHold = useCallback((held: boolean) => {
    if (held) {
      handlersRef.current.onFirstInteraction?.();
    }
    stateRef.current.starterHeld = held;
    setStarterHeldUi(held);
  }, []);

  const setClutchDumpHold = useCallback((held: boolean) => {
    stateRef.current.clutchDumpHeld = held;
  }, []);

  const triggerKillswitch = useCallback(() => {
    handlersRef.current.onFirstInteraction?.();
    stateRef.current.lockedThrottle = 0;
    stateRef.current.throttleUpHeld = false;
    stateRef.current.starterHeld = false;
    setLockedThrottleUi(0);
    setThrottleUpHeldUi(false);
    setStarterHeldUi(false);
    handlersRef.current.onKillswitch?.();
  }, []);

  const triggerUpshift = useCallback(() => {
    handlersRef.current.onFirstInteraction?.();
    handlersRef.current.onUpshift?.();
  }, []);

  const triggerDownshift = useCallback(() => {
    handlersRef.current.onFirstInteraction?.();
    handlersRef.current.onDownshift?.();
  }, []);

  const triggerNeutral = useCallback(() => {
    handlersRef.current.onFirstInteraction?.();
    handlersRef.current.onNeutral?.();
  }, []);

  useEffect(() => {
    const isFormElement = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) {
        return false;
      }
      const tag = target.tagName.toLowerCase();
      return tag === 'input' || tag === 'select' || tag === 'textarea' || target.isContentEditable;
    };

    const releaseAllMomentary = () => {
      const s = stateRef.current;
      s.throttleUpHeld = false;
      s.fastTwistHeld = false;
      s.brakeHeld = false;
      s.clutchPulledHeld = false;
      s.clutchDumpHeld = false;
      s.starterHeld = false;
      setThrottleUpHeldUi(false);
      setBrakeHeldUi(false);
      setClutchPulledUi(false);
      setStarterHeldUi(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (isFormElement(e.target)) {
        return;
      }

      if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'ArrowDown') {
        e.preventDefault();
      }

      handlersRef.current.onFirstInteraction?.();
      const s = stateRef.current;

      if (e.key === 'Shift') {
        s.fastTwistHeld = true;
      }

      if (!e.repeat) {
        if (e.code === 'KeyW' || e.code === 'ArrowUp') {
          s.throttleUpHeld = true;
          setThrottleUpHeldUi(true);
        } else if (e.code === 'KeyS' || e.code === 'ArrowDown') {
          s.brakeHeld = true;
          if (s.lockedThrottle !== 0) {
            s.lockedThrottle = 0;
            setLockedThrottleUi(0);
          }
          setBrakeHeldUi(true);
        } else if (e.code === 'Space' || e.code === 'KeyC') {
          s.clutchPulledHeld = true;
          setClutchPulledUi(true);
        } else if (e.code === 'KeyX') {
          s.clutchDumpHeld = true;
        } else if (e.code === 'KeyE') {
          s.starterHeld = true;
          setStarterHeldUi(true);
        } else if (e.code === 'KeyL') {
          toggleLockThrottle();
        } else if (e.code === 'KeyK') {
          triggerKillswitch();
        } else if (e.code === 'KeyD') {
          handlersRef.current.onUpshift?.();
        } else if (e.code === 'KeyA') {
          handlersRef.current.onDownshift?.();
        } else if (e.code === 'KeyN') {
          handlersRef.current.onNeutral?.();
        }
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      const s = stateRef.current;
      if (e.key === 'Shift') {
        s.fastTwistHeld = false;
      } else if (e.code === 'KeyW' || e.code === 'ArrowUp') {
        s.throttleUpHeld = false;
        setThrottleUpHeldUi(false);
      } else if (e.code === 'KeyS' || e.code === 'ArrowDown') {
        s.brakeHeld = false;
        setBrakeHeldUi(false);
      } else if (e.code === 'Space' || e.code === 'KeyC') {
        s.clutchPulledHeld = false;
        setClutchPulledUi(false);
      } else if (e.code === 'KeyX') {
        s.clutchDumpHeld = false;
      } else if (e.code === 'KeyE') {
        s.starterHeld = false;
        setStarterHeldUi(false);
      }
    };

    const handleGlobalPointerRelease = () => {
      const s = stateRef.current;
      if (s.throttleUpHeld) {
        s.throttleUpHeld = false;
        setThrottleUpHeldUi(false);
      }
      if (s.brakeHeld) {
        s.brakeHeld = false;
        setBrakeHeldUi(false);
      }
      if (s.clutchPulledHeld) {
        s.clutchPulledHeld = false;
        setClutchPulledUi(false);
      }
      if (s.starterHeld) {
        s.starterHeld = false;
        setStarterHeldUi(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown, { passive: false });
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', releaseAllMomentary);
    window.addEventListener('pointerup', handleGlobalPointerRelease);
    window.addEventListener('pointercancel', handleGlobalPointerRelease);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', releaseAllMomentary);
      window.removeEventListener('pointerup', handleGlobalPointerRelease);
      window.removeEventListener('pointercancel', handleGlobalPointerRelease);
    };
  }, [toggleLockThrottle, triggerKillswitch]);

  return {
    stateRef,
    lockedThrottleUi,
    clutchPulledUi,
    brakeHeldUi,
    starterHeldUi,
    throttleUpHeldUi,
    toggleLockThrottle,
    clearThrottleLock,
    setThrottleUpHold,
    setClutchPulledHold,
    setBrakeHold,
    setStarterHold,
    setClutchDumpHold,
    triggerKillswitch,
    triggerUpshift,
    triggerDownshift,
    triggerNeutral,
    syncUiFromRef,
  };
}
