/**
 * Stepper — the real state of a multi-step, on-chain flow. Each step shows only
 * what actually happened: idle, waiting on the user, working (a request is in
 * flight), done (with the real hash) or failed (with the real error). There is
 * no timer-driven progress anywhere in it.
 */
export type StepState = 'idle' | 'wait' | 'work' | 'done' | 'fail';

export interface StepView {
  key: string;
  title: string;
  state: StepState;
  detail?: React.ReactNode;
}

const LABEL: Record<StepState, string> = {
  idle: 'Not started',
  wait: 'Your turn',
  work: 'In progress',
  done: 'Done',
  fail: 'Failed',
};

export function Stepper({ steps, label }: { steps: StepView[]; label: string }) {
  return (
    <ol className="ag-stepper" aria-label={label}>
      {steps.map((s, i) => (
        <li key={s.key} className={`ag-step ag-step--${s.state}`} aria-current={s.state === 'wait' || s.state === 'work' ? 'step' : undefined}>
          <span className="ag-step__dot" aria-hidden="true">
            {s.state === 'done' ? '✓' : s.state === 'fail' ? '!' : i + 1}
          </span>
          <div className="ag-step__body">
            <div className="ag-step__head">
              <span className="ag-step__title">{s.title}</span>
              <span className="ag-step__state">{LABEL[s.state]}</span>
            </div>
            {s.detail && <div className="ag-step__detail">{s.detail}</div>}
          </div>
        </li>
      ))}
    </ol>
  );
}
