import { Act } from "./Icon";

/** A question before something is removed, asked in our own voice instead of the browser's grey dialog. */
export function Confirm({
  line,
  action,
  onYes,
  onNo,
}: {
  line: string;
  action: string;
  onYes: () => void;
  onNo: () => void;
}) {
  return (
    <div className="sheet-backdrop" onClick={onNo}>
      <div className="sheet confirm" role="alertdialog" aria-label={line} onClick={(e) => e.stopPropagation()}>
        <p className="empty-line">{line}</p>
        <div className="confirm-foot">
          <button type="button" className="quiet" onClick={onNo}>
            Keep it
          </button>
          <Act onClick={onYes} arrow={false}>
            {action}
          </Act>
        </div>
      </div>
    </div>
  );
}
