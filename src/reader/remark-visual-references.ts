type TextNode = { type: 'text'; value: string };
type LinkNode = { type: 'link'; url: string; title: null; children: TextNode[] };
type Node = { type: string; value?: string; children?: Node[]; url?: string; title?: string | null };
type VisualKind = 'figure' | 'table';

const referencePattern = /(图|Figure|Fig\.?|表|Table)\s*([0-9]+)/gi;

function kindOf(label: string): VisualKind {
  return /^(表|Table)/i.test(label) ? 'table' : 'figure';
}

export function remarkVisualReferences({ available }: { available: Set<string> }) {
  return (tree: Node) => {
    const transform = (parent: Node, skip = false) => {
      if (skip || !parent.children) return;
      for (let index = 0; index < parent.children.length; index++) {
        const text = parent.children[index] as TextNode;
        if (text.type !== 'text' || typeof text.value !== 'string') {
          const childType = parent.children[index].type;
          transform(parent.children[index], childType === 'link' || childType === 'heading');
          continue;
        }
        const matches = [...text.value.matchAll(referencePattern)];
        const linked = matches.filter(match => available.has(`${kindOf(match[1])}:${Number(match[2])}`));
        if (!linked.length) continue;

        const children: Array<TextNode | LinkNode> = [];
        let cursor = 0;
        for (const match of linked) {
          const start = match.index!;
          const end = start + match[0].length;
          if (start > cursor) children.push({ type: 'text', value: text.value.slice(cursor, start) });
          const kind = kindOf(match[1]);
          const number = Number(match[2]);
          children.push({ type: 'link', url: `paperdesk-visual:${kind}:${number}`, title: null, children: [{ type: 'text', value: match[0] }] });
          cursor = end;
        }
        if (cursor < text.value.length) children.push({ type: 'text', value: text.value.slice(cursor) });
        parent.children.splice(index, 1, ...children as Node[]);
        index += children.length - 1;
      }
    };
    transform(tree);
  };
}
