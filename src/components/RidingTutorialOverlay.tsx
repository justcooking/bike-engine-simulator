import React, { useEffect, useState } from 'react';
import type { EngineRunState } from '../physics/drivetrain';

export interface RidingTutorialOverlayProps {
  isOpen: boolean;
  onClose: () => void;
  gearIndex: number;
  rpm: number;
  speedKph: number;
  lockedThrottle: number;
  runState: EngineRunState;
  idleRpm: number;
}

interface TutorialStep {
  id: number;
  badge: string;
  title: string;
  body: string;
  keys: readonly string[];
  goalText: string;
}

const TUTORIAL_STEPS: readonly TutorialStep[] = [
  {
    id: 0,
    badge: 'STEP 1 OF 5',
    title: 'Rev the Engine in Neutral (N)',
    body: 'You start idling in Neutral. Hold W (or press-and-hold the bottom "+ Throttle" button) to open the butterfly, then release it to feel the return spring snap back to 0%.',
    keys: ['Hold W', 'Shift + W (Fast)', '↑ Arrow'],
    goalText: 'Blip throttle in Neutral above idle',
  },
  {
    id: 1,
    badge: 'STEP 2 OF 5',
    title: 'Click into 1st Gear & Launch',
    body: 'Tap D (or click "[D] Gear ↑") to shift from Neutral into 1st Gear, then hold W to accelerate off the line. Auto-Clutch is on by default to feather your 1st-gear launch smoothly.',
    keys: ['D (Upshift)', 'Hold W (Accelerate)'],
    goalText: 'Shift into 1st gear and reach 8+ km/h',
  },
  {
    id: 2,
    badge: 'STEP 3 OF 5',
    title: 'Shift Through the Gearbox',
    body: 'As RPM climbs into the green Powerband on the Dyno chart, tap D to upshift (2nd, 3rd, 4th...) and A to downshift. Watch the Sawtooth Chart and CAD sprockets track your ratio live.',
    keys: ['D (Gear ↑)', 'A (Gear ↓)', 'N (Neutral)'],
    goalText: 'Upshift to 2nd gear or higher while rolling',
  },
  {
    id: 3,
    badge: 'STEP 4 OF 5',
    title: 'Cruise Lock & Hill-Climb Lugging',
    body: 'Hold W to pick a throttle level, then tap L (or "[L] Maintain") to clamp cruise throttle hands-free—great for testing highway RPM or tall-gear lugging on a hill. Tap S (Brake) anytime to auto-cancel.',
    keys: ['L (Lock / Unlock)', 'Hold S (Brake & Cancel)'],
    goalText: 'Lock throttle with L while giving gas',
  },
  {
    id: 4,
    badge: 'STEP 5 OF 5',
    title: 'Manual Clutch, Stalling & Starter',
    body: 'Want raw clutch control? Toggle "Launch: Manual Clutch" in the bottom bar, or hit K (Kill) to stop the engine. To restart after a stall, shift to N (or hold Space Clutch) and hold E (Starter) for ~0.5s.',
    keys: ['Space (Clutch)', 'K (Kill)', 'Hold E (Starter)'],
    goalText: 'Try Kill (K) or Starter (E) — or click Finish to ride freely',
  },
];

export const RidingTutorialOverlay: React.FC<RidingTutorialOverlayProps> = ({
  isOpen,
  onClose,
  gearIndex,
  rpm,
  speedKph,
  lockedThrottle,
  runState,
  idleRpm,
}) => {
  const [stepIdx, setStepIdx] = useState<number>(0);
  const [minimized, setMinimized] = useState<boolean>(false);
  const [completed, setCompleted] = useState<Record<number, boolean>>({});

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    setCompleted((prev) => {
      let changed = false;
      const next = { ...prev };

      if (!next[0] && gearIndex === 0 && rpm > idleRpm + 450 && runState === 'RUNNING') {
        next[0] = true;
        changed = true;
      }
      if (!next[1] && gearIndex >= 1 && speedKph >= 8) {
        next[1] = true;
        changed = true;
      }
      if (!next[2] && gearIndex >= 2 && speedKph >= 15) {
        next[2] = true;
        changed = true;
      }
      if (!next[3] && lockedThrottle > 0.02) {
        next[3] = true;
        changed = true;
      }
      if (
        !next[4] &&
        (runState === 'CRANKING' || runState === 'STALLED' || runState === 'OFF')
      ) {
        next[4] = true;
        changed = true;
      }

      return changed ? next : prev;
    });
  }, [gearIndex, idleRpm, isOpen, lockedThrottle, rpm, runState, speedKph]);

  if (!isOpen) {
    return null;
  }

  const currentStep = TUTORIAL_STEPS[stepIdx] ?? TUTORIAL_STEPS[0];
  const isCurrentDone = Boolean(completed[currentStep.id]);
  const isLastStep = stepIdx === TUTORIAL_STEPS.length - 1;

  if (minimized) {
    return (
      <aside className="tutorial-pill" aria-label="Minimized Riding Tutorial">
        <span className="tutorial-pill-badge">
          Guide {stepIdx + 1}/{TUTORIAL_STEPS.length}
        </span>
        <span className="tutorial-pill-title">{currentStep.title}</span>
        <button
          type="button"
          className="tutorial-btn-ghost"
          onClick={() => setMinimized(false)}
        >
          Expand
        </button>
        <button type="button" className="tutorial-btn-ghost" onClick={onClose}>
          ✕
        </button>
      </aside>
    );
  }

  return (
    <aside
      className="tutorial-card"
      role="region"
      aria-label="Interactive Riding Tutorial"
    >
      <div className="tutorial-header">
        <div className="tutorial-step-meta">
          <span className="tutorial-badge">{currentStep.badge}</span>
          {isCurrentDone && <span className="tutorial-done-pill">✓ Completed</span>}
        </div>
        <div className="tutorial-header-actions">
          <button
            type="button"
            className="tutorial-btn-ghost"
            onClick={() => setMinimized(true)}
            title="Minimize guide"
          >
            _
          </button>
          <button
            type="button"
            className="tutorial-btn-ghost"
            onClick={onClose}
            title="Close guide"
          >
            ✕
          </button>
        </div>
      </div>

      <h3 className="tutorial-title">{currentStep.title}</h3>
      <p className="tutorial-body">{currentStep.body}</p>

      <div className="tutorial-keys">
        {currentStep.keys.map((k) => (
          <kbd key={k} className="tutorial-kbd">
            {k}
          </kbd>
        ))}
      </div>

      <div className={`tutorial-goal ${isCurrentDone ? 'done' : ''}`}>
        <span className="tutorial-goal-dot" />
        <span>
          <strong>Try it now:</strong> {currentStep.goalText}
        </span>
      </div>

      <div className="tutorial-progress" aria-label="Tutorial steps">
        {TUTORIAL_STEPS.map((s, idx) => (
          <button
            key={s.id}
            type="button"
            className={`tutorial-dot ${idx === stepIdx ? 'active' : ''} ${completed[s.id] ? 'done' : ''}`}
            onClick={() => setStepIdx(idx)}
            aria-label={`Go to step ${idx + 1}: ${s.title}`}
          />
        ))}
      </div>

      <div className="tutorial-footer">
        <button type="button" className="tutorial-btn-ghost" onClick={onClose}>
          Skip Guide
        </button>
        <div className="tutorial-nav-btns">
          <button
            type="button"
            className="tutorial-btn-secondary"
            disabled={stepIdx === 0}
            onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
          >
            ← Back
          </button>
          {isLastStep ? (
            <button type="button" className="tutorial-btn-primary" onClick={onClose}>
              Start Riding ✓
            </button>
          ) : (
            <button
              type="button"
              className="tutorial-btn-primary"
              onClick={() => setStepIdx((i) => Math.min(TUTORIAL_STEPS.length - 1, i + 1))}
            >
              Next →
            </button>
          )}
        </div>
      </div>
    </aside>
  );
};
