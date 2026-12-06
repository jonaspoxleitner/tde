import { DocumentView, parseText } from './document.ts';

const EMPTY_LABEL = 'empty file';
const TRUNCATED_LABEL = '… file truncated';

export class FileDocument extends DocumentView {
  constructor(readText: () => string) {
    super(readText, parseText, { emptyLabel: EMPTY_LABEL, truncatedLabel: TRUNCATED_LABEL });
  }
}
