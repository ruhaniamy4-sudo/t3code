import type { Root, RootContent } from "hast";

// Not `table`: each row is read as its own block.
const SPEECH_BLOCK_TAGS = new Set(["p", "li", "h1", "h2", "h3", "h4", "h5", "h6", "tr", "pre"]);

/** Tags block elements with their markdown range so read aloud can find the block it reads. */
export function rehypeSpeechOffsets(node: Root | RootContent, messageStart: number) {
  if (node.type === "element") {
    const { properties, position } = node;
    if (SPEECH_BLOCK_TAGS.has(node.tagName) && position) {
      const start = position.start.offset;
      const end = position.end.offset;
      if (start !== undefined && end !== undefined) {
        properties.dataSpeechStart = messageStart + start;
        properties.dataSpeechEnd = messageStart + end;
      }
    }
    if (
      typeof properties.dataMathStart === "number" &&
      typeof properties.dataMathEnd === "number"
    ) {
      properties.dataMathStart += messageStart;
      properties.dataMathEnd += messageStart;
    }
  }
  if ("children" in node) {
    for (const child of node.children) rehypeSpeechOffsets(child, messageStart);
  }
}
