import type { PaneContent } from './content.ts';
import { FileDocument } from './file-document.ts';
import { PathPane } from './pane.ts';

export type FilePaneOptions = {
  load: (path: string) => Promise<string | PaneContent>;
  onUpdate?: () => void;
};

export class FilePane extends PathPane {
  constructor(options: FilePaneOptions) {
    super({
      load: options.load,
      onUpdate: options.onUpdate,
      createDocument: (content, viewportRows, currentPath) => new FileDocument(content, viewportRows, currentPath),
    });
  }
}
