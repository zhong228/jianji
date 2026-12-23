import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';

export function createNoteEditor(element, options) {
  return new Editor({
    element,
    extensions: [StarterKit],
    content: options && options.content ? options.content : '<p></p>',
    onUpdate: options && options.onUpdate
  });
}
