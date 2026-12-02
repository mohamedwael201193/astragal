/**
 * "Contribute as a judge": reads the live round and the chain head, shows
 * the same commit/reveal/next-round clock as /add, and sends the visitor to
 * /add to join. It sends nothing itself, so there is no button here that
 * could pretend to act. Guests are counted as addresses, not people.
 */
import { headOf, useCadence, useHeadBlock, useLatestRound } from '../lib/head';
import { RoundClock } from './RoundClock';

export function JudgeContribute() {
  const { round } = useLatestRound();
  const head = headOf(round, useHeadBlock());
  const cadence = useCadence();
  const joinable = !!round && round.status === 'Open' && head != null && head < round.commitEnd;
  return (
    <div className="ag-card" style={{ borderColor: 'var(--ag-ochre)', borderWidth: 2 }}>
      <h2 style={{ marginTop: 0 }}>Contribute as a judge</h2>
      <p data-testid="judge-no-round" style={{ color: 'var(--ag-slate)' }}>
        {!round
          ? 'Reading the live round…'
          : joinable
            ? `Round ${round.round} is taking commits now. On the Add page: create a key in the browser (or use QoreX), register it for free, then commit; the reveal follows by itself.`
            : `Round ${round.round} is ${round.status === 'Open' ? 'past its commit window' : round.status.toLowerCase()}. ${
                cadence?.autoDrive
                  ? `The next round opens by itself after about ${cadence.driveIdleMin} idle minutes, or anyone can open one from the Add page.`
                  : 'Anyone can open the next round from the Add page.'
              } Make and register your key there now, so you are ready when it opens.`}
      </p>
      <RoundClock round={round} head={head} />
      <p>
        <a className="ag-btn ag-btn--primary" href="/add" data-testid="judge-join">
          <span>{joinable ? `Join round ${round!.round}` : 'Get ready on the Add page'}</span>
        </a>
      </p>
      <p style={{ color: 'var(--ag-slate)', fontSize: 14 }}>
        A contribution is real: your term is XORed into the round value, and /verify recomputes it. Guests are counted as
        addresses, not people, and a sponsored registration is labelled as sponsored, not as an independent user.
      </p>
    </div>
  );
}
