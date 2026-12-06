/**
 * A question before something is removed, asked in our own voice instead of the browser's grey dialog.
 * It is a small card in the middle of the screen, set in the everyday type so it reads at a glance, with two
 * plain answers. The one that removes something is in the muted red; the marker is kept for steps forward.
 */
export function Confirm({
  line,
  detail,
  action,
  onYes,
  onNo,
}: {
  line: string;
  /** What will be lost, in a quieter second line. */
  detail?: string;
  action: string;
  onYes: () => void;
  onNo: () => void;
}) {
  return (
    <div className="confirm-backdrop" onClick={onNo}>
      <div className="confirm" role="alertdialog" aria-label={line} onClick={(e) => e.stopPropagation()}>
        <div>
          <p className="confirm-line">{line}</p>
          {detail && <p className="confirm-detail">{detail}</p>}
        </div>
        <div className="confirm-foot">
          <button type="button" className="quiet" onClick={onNo}>
            Keep it
          </button>
          <button type="button" className="quiet confirm-yes" onClick={onYes}>
            {action}
          </button>
        </div>
      </div>
    </div>
  );
}
