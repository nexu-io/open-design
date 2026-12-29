import { LazyStyle } from './LazyStyle';
import css from './confirm-dialog.css?inline';

export function ConfirmDialogStyles() {
  return <LazyStyle id="confirm-dialog" css={css} />;
}
