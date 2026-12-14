import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';

const liveHeldKeys = new Set<string>();

export function getLiveHeldKeys(): ReadonlySet<string> {
  return liveHeldKeys;
}

export interface RiderInputState {
  throttleUpHeld: boolean;
  fastTwistHeld: boolean;
  brakeHeld: boolean;
  clutchPulledHeld: boolean;
  clutchDumpHeld: boolean;
  starterHeld: boolean;
  steerLeftHeld: boolean;
  steerRightHeld: boolean;
  pointerSteerAxis: number; // -1 (left) .. +1 (right)
  lockedThrottle: number; // 0..1
}

export interface RiderControlHandlers {
  onUpshift?: () => void;
  onDownshift?: () => void;
  onNeutral?: () => void;
  onKillswitch?: () => void;
  onCycleCamera?: () => void;
  onToggleWorkspace?: () => void;
  onToggleHighBeam?: () => void;
  onToggleFullscreen?: () => void;
  onFirstInteraction?: () => void;
  getCurrentThrottle?: () => number;
}

export interface UseRiderControlsResult {
  stateRef: React.MutableRefObject<RiderInputState>;
  heldKeysRef: React.MutableRefObject<Set<string>>;
  lockedThrottleUi: number;
  clutchPulledUi: boolean;
  brakeHeldUi: boolean;
  starterHeldUi: boolean;
  throttleUpHeldUi: boolean;
  steerAxisUi: number;
  toggleLockThrottle: (currentThrottle?: number) => void;
  clearThrottleLock: () => void;
  setThrottleUpHold: (held: boolean) => void;
  setClutchPulledHold: (held: boolean) => void;
  setBrakeHold: (held: boolean) => void;
  setStarterHold: (held: boolean) => void;
  setClutchDumpHold: (held: boolean) => void;
  setSteerLeftHold: (held: boolean) => void;
  setSteerRightHold: (held: boolean) => void;
  setPointerSteerAxis: (axis: number) => void;
  triggerKillswitch: () => void;
  triggerUpshift: () => void;
  triggerDownshift: () => void;
  triggerNeutral: () => void;
  triggerCycleCamera: () => void;
  syncUiFromRef: () => void;
}

function clampAxis(val: number): number {
  return Math.max(-1, Math.min(1, val));
}

export function useRiderControls(
  handlers: RiderControlHandlers,
): UseRiderControlsResult {
  const handlersRef = useRef<RiderControlHandlers>(handlers);
  useEffect(() => {
    handlersRef.current = handlers;
  }, [handlers]);

  const heldKeysRef = useRef<Set<string>>(new Set<string>());
  const pointerHoldsRef = useRef({
    throttleUp: false,
    brake: false,
    clutch: false,
    starter: false,
    steerLeft: false,
    steerRight: false,
  });

  const stateRef = useRef<RiderInputState>({
    throttleUpHeld: false,
    fastTwistHeld: false,
    brakeHeld: false,
    clutchPulledHeld: false,
    clutchDumpHeld: false,
    starterHeld: false,
    steerLeftHeld: false,
    steerRightHeld: false,
    pointerSteerAxis: 0,
    lockedThrottle: 0,
  });

  const [lockedThrottleUi, setLockedThrottleUi] = useState<number>(0);
  const [clutchPulledUi, setClutchPulledUi] = useState<boolean>(false);
  const [brakeHeldUi, setBrakeHeldUi] = useState<boolean>(false);
  const [starterHeldUi, setStarterHeldUi] = useState<boolean>(false);
  const [throttleUpHeldUi, setThrottleUpHeldUi] = useState<boolean>(false);
  const [steerAxisUi, setSteerAxisUi] = useState<number>(0);

  const recomputeHeldState = useCallback(() => {
    const keys = heldKeysRef.current;
    const ptr = pointerHoldsRef.current;
    const s = stateRef.current;

    s.throttleUpHeld = ptr.throttleUp || keys.has('KeyW') || keys.has('ArrowUp');
    s.fastTwistHeld = keys.has('ShiftLeft') || keys.has('ShiftRight');
    s.brakeHeld = ptr.brake || keys.has('KeyS') || keys.has('ArrowDown');
    s.clutchPulledHeld = ptr.clutch || keys.has('Space') || keys.has('KeyC');
    s.clutchDumpHeld = keys.has('KeyX');
    s.starterHeld = ptr.starter || keys.has('KeyE');
    s.steerLeftHeld = ptr.steerLeft || keys.has('ArrowLeft') || keys.has('KeyQ');
    s.steerRightHeld = ptr.steerRight || keys.has('ArrowRight') || keys.has('KeyR');

    setThrottleUpHeldUi(s.throttleUpHeld);
    setBrakeHeldUi(s.brakeHeld);
    setClutchPulledUi(s.clutchPulledHeld);
    setStarterHeldUi(s.starterHeld);

    const keyAxis = (s.steerRightHeld ? 1 : 0) - (s.steerLeftHeld ? 1 : 0);
    setSteerAxisUi(keyAxis !== 0 ? keyAxis : s.pointerSteerAxis);
  }, []);

  const syncUiFromRef = useCallback(() => {
    const s = stateRef.current;
    setLockedThrottleUi(s.lockedThrottle);
    setClutchPulledUi(s.clutchPulledHeld);
    setBrakeHeldUi(s.brakeHeld);
    setStarterHeldUi(s.starterHeld);
    setThrottleUpHeldUi(s.throttleUpHeld);
    const keyAxis = (s.steerRightHeld ? 1 : 0) - (s.steerLeftHeld ? 1 : 0);
    setSteerAxisUi(keyAxis !== 0 ? keyAxis : s.pointerSteerAxis);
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
        s.lockedThrottle = 0;
        setLockedThrottleUi(0);
        return;
      }
      const clamped = Math.max(0.02, Math.min(1, liveThrottle));
      s.lockedThrottle = clamped;
      setLockedThrottleUi(clamped);
    }
  }, []);

  const setThrottleUpHold = useCallback(
    (held: boolean) => {
      if (held) {
        handlersRef.current.onFirstInteraction?.();
      }
      pointerHoldsRef.current.throttleUp = held;
      recomputeHeldState();
    },
    [recomputeHeldState],
  );

  const setClutchPulledHold = useCallback(
    (held: boolean) => {
      if (held) {
        handlersRef.current.onFirstInteraction?.();
      }
      pointerHoldsRef.current.clutch = held;
      recomputeHeldState();
    },
    [recomputeHeldState],
  );

  const setBrakeHold = useCallback(
    (held: boolean) => {
      if (held) {
        handlersRef.current.onFirstInteraction?.();
        if (stateRef.current.lockedThrottle !== 0) {
          stateRef.current.lockedThrottle = 0;
          setLockedThrottleUi(0);
        }
      }
      pointerHoldsRef.current.brake = held;
      recomputeHeldState();
    },
    [recomputeHeldState],
  );

  const setStarterHold = useCallback(
    (held: boolean) => {
      if (held) {
        handlersRef.current.onFirstInteraction?.();
      }
      pointerHoldsRef.current.starter = held;
      recomputeHeldState();
    },
    [recomputeHeldState],
  );

  const setClutchDumpHold = useCallback((held: boolean) => {
    stateRef.current.clutchDumpHeld = held;
  }, []);

  const setSteerLeftHold = useCallback(
    (held: boolean) => {
      if (held) {
        handlersRef.current.onFirstInteraction?.();
      }
      pointerHoldsRef.current.steerLeft = held;
      recomputeHeldState();
    },
    [recomputeHeldState],
  );

  const setSteerRightHold = useCallback(
    (held: boolean) => {
      if (held) {
        handlersRef.current.onFirstInteraction?.();
      }
      pointerHoldsRef.current.steerRight = held;
      recomputeHeldState();
    },
    [recomputeHeldState],
  );

  const setPointerSteerAxis = useCallback((axis: number) => {
    const clamped = clampAxis(axis);
    stateRef.current.pointerSteerAxis = clamped;
    setSteerAxisUi(clamped);
  }, []);

  const triggerKillswitch = useCallback(() => {
    handlersRef.current.onFirstInteraction?.();
    stateRef.current.lockedThrottle = 0;
    pointerHoldsRef.current.throttleUp = false;
    pointerHoldsRef.current.starter = false;
    heldKeysRef.current.delete('KeyW');
    heldKeysRef.current.delete('ArrowUp');
    heldKeysRef.current.delete('KeyE');
    liveHeldKeys.delete('KeyW');
    liveHeldKeys.delete('ArrowUp');
    liveHeldKeys.delete('KeyE');
    setLockedThrottleUi(0);
    recomputeHeldState();
    handlersRef.current.onKillswitch?.();
  }, [recomputeHeldState]);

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

  const triggerCycleCamera = useCallback(() => {
    handlersRef.current.onFirstInteraction?.();
    handlersRef.current.onCycleCamera?.();
  }, []);

  useEffect(() => {
    const isFormElement = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) {
        return false;
      }
      const tag = target.tagName.toLowerCase();
      return tag === 'input' || tag === 'select' || tag === 'textarea' || target.isContentEditable;
    };

    const releaseAll = () => {
      heldKeysRef.current.clear();
      liveHeldKeys.clear();
      pointerHoldsRef.current.throttleUp = false;
      pointerHoldsRef.current.brake = false;
      pointerHoldsRef.current.clutch = false;
      pointerHoldsRef.current.starter = false;
      pointerHoldsRef.current.steerLeft = false;
      pointerHoldsRef.current.steerRight = false;
      stateRef.current.pointerSteerAxis = 0;
      recomputeHeldState();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (isFormElement(e.target)) {
        return;
      }

      if (
        e.code === 'Space' ||
        e.code === 'ArrowUp' ||
        e.code === 'ArrowDown' ||
        e.code === 'ArrowLeft' ||
        e.code === 'ArrowRight' ||
        e.code === 'Tab'
      ) {
        e.preventDefault();
      }

      handlersRef.current.onFirstInteraction?.();
      heldKeysRef.current.add(e.code);
      liveHeldKeys.add(e.code);

      if (!e.repeat) {
        if (e.code === 'KeyS' || e.code === 'ArrowDown') {
          if (stateRef.current.lockedThrottle !== 0) {
            stateRef.current.lockedThrottle = 0;
            setLockedThrottleUi(0);
          }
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
        } else if (e.code === 'KeyV') {
          handlersRef.current.onCycleCamera?.();
        } else if (e.code === 'KeyH') {
          handlersRef.current.onToggleHighBeam?.();
        } else if (e.code === 'KeyF') {
          handlersRef.current.onToggleFullscreen?.();
        } else if (e.code === 'Tab') {
          handlersRef.current.onToggleWorkspace?.();
        }
      }

      recomputeHeldState();
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      heldKeysRef.current.delete(e.code);
      liveHeldKeys.delete(e.code);
      recomputeHeldState();
    };

    const handleGlobalPointerRelease = () => {
      const ptr = pointerHoldsRef.current;
      if (
        ptr.throttleUp ||
        ptr.brake ||
        ptr.clutch ||
        ptr.starter ||
        ptr.steerLeft ||
        ptr.steerRight
      ) {
        ptr.throttleUp = false;
        ptr.brake = false;
        ptr.clutch = false;
        ptr.starter = false;
        ptr.steerLeft = false;
        ptr.steerRight = false;
        recomputeHeldState();
      }
    };

    window.addEventListener('keydown', handleKeyDown, { passive: false });
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', releaseAll);
    window.addEventListener('pointerup', handleGlobalPointerRelease);
    window.addEventListener('pointercancel', handleGlobalPointerRelease);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', releaseAll);
      window.removeEventListener('pointerup', handleGlobalPointerRelease);
      window.removeEventListener('pointercancel', handleGlobalPointerRelease);
    };
  }, [recomputeHeldState, toggleLockThrottle, triggerKillswitch]);

  return {
    stateRef,
    heldKeysRef,
    lockedThrottleUi,
    clutchPulledUi,
    brakeHeldUi,
    starterHeldUi,
    throttleUpHeldUi,
    steerAxisUi,
    toggleLockThrottle,
    clearThrottleLock,
    setThrottleUpHold,
    setClutchPulledHold,
    setBrakeHold,
    setStarterHold,
    setClutchDumpHold,
    setSteerLeftHold,
    setSteerRightHold,
    setPointerSteerAxis,
    triggerKillswitch,
    triggerUpshift,
    triggerDownshift,
    triggerNeutral,
    triggerCycleCamera,
    syncUiFromRef,
  };
}
